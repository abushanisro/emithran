DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    BEGIN
      CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE WARNING 'cannot create service_role with BYPASSRLS here: create it as a provider superuser, or the privileged backend client will be filtered by RLS';
      CREATE ROLE service_role NOLOGIN NOINHERIT;
    END;
  END IF;
END
$$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator NOINHERIT LOGIN; END IF;
  GRANT anon, authenticated, service_role TO authenticator;
END
$$;
SELECT set_config('search_path', '', true);
SELECT set_config('check_function_bodies', 'off', true);

CREATE SCHEMA IF NOT EXISTS auth;

CREATE SCHEMA IF NOT EXISTS extensions;

CREATE SCHEMA IF NOT EXISTS kpi;

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;

CREATE TYPE public.user_role_enum AS ENUM (
    'admin',
    'manager',
    'engineer',
    'operator',
    'viewer'
);

CREATE FUNCTION auth.jwt() RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb
    $$;

CREATE FUNCTION auth.role() RETURNS text
    LANGUAGE sql STABLE
    AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text
    $$;

CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
    $$;

CREATE FUNCTION public.add_organization_owner_membership(p_organization_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    BEGIN
      IF auth.uid() IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id AND o.owner_id = auth.uid()) THEN
        RAISE EXCEPTION 'not the owner of this organization' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.organization_members (organization_id, user_id, role, status)
      VALUES (p_organization_id, auth.uid(), 'owner', 'active')
      ON CONFLICT (organization_id, user_id) DO NOTHING;
    END
    $$;

CREATE FUNCTION public.admin_link_identity(p_user_id uuid, p_provider text, p_sub text, p_actor text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  owner_id uuid;
BEGIN
  IF coalesce(p_provider, '') = '' OR coalesce(p_sub, '') = '' THEN RAISE EXCEPTION 'provider and sub are required'; END IF;
  IF coalesce(btrim(p_actor), '') = '' THEN RAISE EXCEPTION 'actor is required (who is making this link)'; END IF;
  PERFORM 1 FROM auth.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such user'; END IF;

  SELECT user_id INTO owner_id FROM auth.external_identities WHERE provider = p_provider AND provider_id = p_sub;
  IF owner_id = p_user_id THEN RETURN p_user_id; END IF;
  IF owner_id IS NOT NULL THEN RAISE EXCEPTION 'this login already belongs to another user'; END IF;

  INSERT INTO auth.external_identities (provider, provider_id, user_id) VALUES (p_provider, p_sub, p_user_id);
  INSERT INTO auth.link_events (provider, provider_id, user_id, outcome, reason, actor)
  VALUES (p_provider, p_sub, p_user_id, 'allowed', 'admin_link', btrim(p_actor));
  RETURN p_user_id;
END;
$$;

CREATE FUNCTION public.ai_budget_state(p_organization_id uuid, p_since timestamp with time zone) RETURNS TABLE(user_tokens bigint, organization_tokens bigint, global_tokens bigint, month_cost_usd numeric, cost_since_usd numeric)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_today record;
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc';
BEGIN
  SELECT * INTO v_today FROM public.ai_usage_today(p_organization_id);
  RETURN QUERY
    SELECT v_today.user_tokens, v_today.organization_tokens, v_today.global_tokens,
           coalesce(sum(c.cost_usd) FILTER (WHERE c.called_at >= v_month), 0)::numeric,
           CASE WHEN p_since IS NULL THEN NULL ELSE coalesce(sum(c.cost_usd) FILTER (WHERE c.called_at >= p_since), 0)::numeric END
      FROM public.ai_usage_calls c
     WHERE c.called_at >= v_month;
END
$$;

CREATE FUNCTION public.ai_usage_bom_steps(p_organization_id uuid, p_bom_id uuid) RETURNS TABLE(use_case text, run_kind text, model text, calls bigint, uncached_input_tokens bigint, cache_read_tokens bigint, cache_write_tokens bigint, output_tokens bigint, web_searches bigint, cost_usd numeric)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_organization_id IS NULL OR p_organization_id NOT IN (SELECT public.current_user_org_ids()) THEN
    RAISE EXCEPTION 'not a member of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.boms b JOIN public.projects p ON p.id = b.project_id
     WHERE b.id = p_bom_id AND p.organization_id = p_organization_id
  ) THEN
    RAISE EXCEPTION 'BOM % is not in organization %', p_bom_id, p_organization_id USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY
    SELECT c.use_case, c.run_kind, c.model, count(*)::bigint,
           sum(c.uncached_input_tokens)::bigint, sum(c.cache_read_tokens)::bigint, sum(c.cache_write_tokens)::bigint,
           sum(c.output_tokens)::bigint, sum(c.web_searches)::bigint, sum(c.cost_usd)::numeric
      FROM public.ai_usage_calls c
     WHERE c.bom_id = p_bom_id AND c.organization_id = p_organization_id
     GROUP BY c.use_case, c.run_kind, c.model
     ORDER BY c.run_kind, c.use_case, c.model;
END
$$;

CREATE FUNCTION public.ai_usage_calls_since() RETURNS timestamp with time zone
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT min(c.called_at) FROM public.ai_usage_calls c;
$$;

CREATE FUNCTION public.ai_usage_link_chat(p_organization_id uuid, p_chat_id uuid, p_bom_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_subject record;
  v_linked integer;
BEGIN
  IF v_uid IS NULL OR p_organization_id IS NULL OR p_organization_id NOT IN (SELECT public.current_user_org_ids()) THEN
    RAISE EXCEPTION 'not a member of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  IF p_chat_id IS NULL OR p_bom_id IS NULL THEN
    RAISE EXCEPTION 'the chat and the BOM must be named' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_subject FROM public.ai_usage_subject(p_organization_id, NULL, p_bom_id, NULL);
  IF v_subject.bom_id IS NULL THEN
    RAISE EXCEPTION 'BOM % is not in organization %', p_bom_id, p_organization_id USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.ai_usage_calls c
     SET project_id = v_subject.project_id, bom_id = v_subject.bom_id
   WHERE c.chat_id = p_chat_id AND c.user_id = v_uid AND c.organization_id = p_organization_id AND c.project_id IS NULL;
  GET DIAGNOSTICS v_linked = ROW_COUNT;
  RETURN v_linked;
END
$$;

CREATE FUNCTION public.ai_usage_project(p_organization_id uuid, p_project_id uuid) RETURNS TABLE(bom_id uuid, calls bigint, uncached_input_tokens bigint, cache_read_tokens bigint, cache_write_tokens bigint, output_tokens bigint, cost_usd numeric)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_organization_id IS NULL OR p_organization_id NOT IN (SELECT public.current_user_org_ids()) THEN
    RAISE EXCEPTION 'not a member of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id AND p.organization_id = p_organization_id) THEN
    RAISE EXCEPTION 'project % is not in organization %', p_project_id, p_organization_id USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY
    SELECT c.bom_id, count(*)::bigint,
           sum(c.uncached_input_tokens)::bigint, sum(c.cache_read_tokens)::bigint, sum(c.cache_write_tokens)::bigint,
           sum(c.output_tokens)::bigint, sum(c.cost_usd)::numeric
      FROM public.ai_usage_calls c
     WHERE c.project_id = p_project_id AND c.organization_id = p_organization_id
     GROUP BY c.bom_id;
END
$$;

CREATE FUNCTION public.ai_usage_record(p_organization_id uuid, p_input_tokens bigint, p_output_tokens bigint) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM public.ai_usage_record(p_organization_id, p_input_tokens, p_output_tokens, 'other');
END
$$;

CREATE FUNCTION public.ai_usage_record(p_organization_id uuid, p_input_tokens bigint, p_output_tokens bigint, p_feature text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_organization_id IS NULL OR p_organization_id NOT IN (SELECT public.current_user_org_ids()) THEN
    RAISE EXCEPTION 'not a member of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  IF p_input_tokens IS NULL OR p_output_tokens IS NULL OR p_input_tokens < 0 OR p_output_tokens < 0 THEN
    RAISE EXCEPTION 'token counts must be non-negative' USING ERRCODE = '22023';
  END IF;
  IF p_feature IS NULL OR p_feature !~ '^[a-z][a-z_]{0,39}$' THEN
    RAISE EXCEPTION 'feature must be a short lower-case name' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.ai_usage_daily AS u (usage_date, user_id, organization_id, feature, input_tokens, output_tokens, calls)
  VALUES ((now() AT TIME ZONE 'utc')::date, v_uid, p_organization_id, p_feature, p_input_tokens, p_output_tokens, 1)
  ON CONFLICT (usage_date, user_id, organization_id, feature) DO UPDATE
    SET input_tokens  = u.input_tokens + excluded.input_tokens,
        output_tokens = u.output_tokens + excluded.output_tokens,
        calls         = u.calls + 1,
        updated_at    = now();
END
$_$;

CREATE FUNCTION public.ai_usage_record(p_organization_id uuid, p_feature text, p_use_case text, p_model text, p_uncached_input_tokens bigint, p_cache_read_tokens bigint, p_cache_write_tokens bigint, p_output_tokens bigint, p_web_searches integer, p_cost_usd numeric, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid, p_chat_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT public.ai_usage_record(
    p_organization_id, p_feature, p_use_case, p_model,
    p_uncached_input_tokens, p_cache_read_tokens, p_cache_write_tokens, p_output_tokens,
    p_web_searches, p_cost_usd, p_project_id, p_bom_id, p_bom_item_id, p_chat_id, 'production');
$$;

CREATE FUNCTION public.ai_usage_record(p_organization_id uuid, p_feature text, p_use_case text, p_model text, p_uncached_input_tokens bigint, p_cache_read_tokens bigint, p_cache_write_tokens bigint, p_output_tokens bigint, p_web_searches integer, p_cost_usd numeric, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid, p_chat_id uuid, p_run_kind text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_uid uuid := auth.uid();
  v_subject record;
BEGIN
  IF p_uncached_input_tokens IS NULL OR p_cache_read_tokens IS NULL OR p_cache_write_tokens IS NULL OR p_output_tokens IS NULL
     OR p_uncached_input_tokens < 0 OR p_cache_read_tokens < 0 OR p_cache_write_tokens < 0 OR p_output_tokens < 0 THEN
    RAISE EXCEPTION 'token counts must be non-negative' USING ERRCODE = '22023';
  END IF;
  IF p_cost_usd IS NULL OR p_cost_usd < 0 OR coalesce(p_web_searches, 0) < 0 THEN
    RAISE EXCEPTION 'the price and the searches must be non-negative' USING ERRCODE = '22023';
  END IF;
  IF p_use_case IS NULL OR p_use_case !~ '^[a-z][a-z_]{0,39}$' OR p_model IS NULL OR char_length(p_model) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'the use and the model must be named' USING ERRCODE = '22023';
  END IF;
  IF p_run_kind IS NULL OR p_run_kind NOT IN ('production', 'test') THEN
    RAISE EXCEPTION 'the run kind is production or test' USING ERRCODE = '22023';
  END IF;
  PERFORM public.ai_usage_record(
    p_organization_id, p_uncached_input_tokens + p_cache_read_tokens + p_cache_write_tokens, p_output_tokens, p_feature);

  SELECT * INTO v_subject FROM public.ai_usage_subject(p_organization_id, p_project_id, p_bom_id, p_bom_item_id);
  INSERT INTO public.ai_usage_calls (
    user_id, organization_id, feature, use_case, model,
    uncached_input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, web_searches, cost_usd,
    project_id, bom_id, bom_item_id, chat_id, run_kind)
  VALUES (
    v_uid, p_organization_id, p_feature, p_use_case, p_model,
    p_uncached_input_tokens, p_cache_read_tokens, p_cache_write_tokens, p_output_tokens, coalesce(p_web_searches, 0), p_cost_usd,
    v_subject.project_id, v_subject.bom_id, v_subject.bom_item_id, p_chat_id, p_run_kind);

  IF p_chat_id IS NOT NULL AND v_subject.bom_id IS NOT NULL THEN
    UPDATE public.ai_usage_calls c
       SET project_id = v_subject.project_id, bom_id = v_subject.bom_id
     WHERE c.chat_id = p_chat_id AND c.user_id = v_uid AND c.organization_id = p_organization_id AND c.project_id IS NULL;
  END IF;
END
$_$;

CREATE FUNCTION public.ai_usage_subject(p_organization_id uuid, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid) RETURNS TABLE(project_id uuid, bom_id uuid, bom_item_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_project uuid;
  v_bom uuid;
  v_item uuid;
BEGIN
  IF p_bom_item_id IS NOT NULL THEN
    SELECT i.id, i.bom_id INTO v_item, v_bom FROM public.bom_items i
     WHERE i.id = p_bom_item_id AND i.organization_id = p_organization_id;
  END IF;
  v_bom := coalesce(v_bom, p_bom_id);
  IF v_bom IS NOT NULL THEN
    SELECT b.id, b.project_id INTO v_bom, v_project FROM public.boms b
     WHERE b.id = v_bom AND b.organization_id = p_organization_id;
    IF v_bom IS NULL THEN v_item := NULL; END IF;
  END IF;
  v_project := coalesce(v_project, p_project_id);
  IF v_project IS NOT NULL THEN
    SELECT p.id INTO v_project FROM public.projects p WHERE p.id = v_project AND p.organization_id = p_organization_id;
    IF v_project IS NULL THEN v_bom := NULL; v_item := NULL; END IF;
  END IF;
  RETURN QUERY SELECT v_project, v_bom, v_item;
END
$$;

CREATE FUNCTION public.ai_usage_summary(p_organization_id uuid, p_days integer) RETURNS TABLE(usage_date date, feature text, organization_input_tokens bigint, organization_output_tokens bigint, organization_calls bigint, user_input_tokens bigint, user_output_tokens bigint, user_calls bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_day date := (now() AT TIME ZONE 'utc')::date;
BEGIN
  IF v_uid IS NULL OR p_organization_id IS NULL OR p_organization_id NOT IN (SELECT public.current_user_org_ids()) THEN
    RAISE EXCEPTION 'not a member of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 366 THEN
    RAISE EXCEPTION 'days must be between 1 and 366' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT u.usage_date, u.feature,
           sum(u.input_tokens)::bigint, sum(u.output_tokens)::bigint, sum(u.calls)::bigint,
           coalesce(sum(u.input_tokens) FILTER (WHERE u.user_id = v_uid), 0)::bigint,
           coalesce(sum(u.output_tokens) FILTER (WHERE u.user_id = v_uid), 0)::bigint,
           coalesce(sum(u.calls) FILTER (WHERE u.user_id = v_uid), 0)::bigint
      FROM public.ai_usage_daily u
     WHERE u.organization_id = p_organization_id AND u.usage_date > v_day - p_days AND u.usage_date <= v_day
     GROUP BY u.usage_date, u.feature
     ORDER BY 1, 2;
END
$$;

CREATE FUNCTION public.ai_usage_today(p_organization_id uuid) RETURNS TABLE(user_tokens bigint, organization_tokens bigint, global_tokens bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_day date := (now() AT TIME ZONE 'utc')::date;
BEGIN
  IF v_uid IS NULL OR p_organization_id IS NULL OR p_organization_id NOT IN (SELECT public.current_user_org_ids()) THEN
    RAISE EXCEPTION 'not a member of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT coalesce(sum(u.input_tokens + u.output_tokens) FILTER (WHERE u.user_id = v_uid), 0)::bigint,
           coalesce(sum(u.input_tokens + u.output_tokens) FILTER (WHERE u.organization_id = p_organization_id), 0)::bigint,
           coalesce(sum(u.input_tokens + u.output_tokens), 0)::bigint
      FROM public.ai_usage_daily u
     WHERE u.usage_date = v_day;
END
$$;

CREATE FUNCTION public.analyze_production_performance() RETURNS TABLE(metric_name character varying, metric_value text, status character varying, recommendation text)
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
    RETURN QUERY
    SELECT
        'Slow Queries (>1s)'::VARCHAR(100),
        COUNT(*)::TEXT,
        CASE WHEN COUNT(*) > 10 THEN 'WARNING' ELSE 'OK' END::VARCHAR(20),
        CASE WHEN COUNT(*) > 10
             THEN 'Review and optimize slow queries'
             ELSE 'Query performance is acceptable'
        END::TEXT
    FROM pg_stat_statements
    WHERE mean_exec_time > 1000;
    RETURN QUERY
    SELECT
        'Active Connections'::VARCHAR(100),
        COUNT(*)::TEXT,
        CASE WHEN COUNT(*) > 80 THEN 'WARNING'
             WHEN COUNT(*) > 50 THEN 'CAUTION'
             ELSE 'OK' END::VARCHAR(20),
        CASE WHEN COUNT(*) > 80
             THEN 'Consider connection pooling'
             ELSE 'Connection count is healthy'
        END::TEXT
    FROM pg_stat_activity
    WHERE state != 'idle';
    RETURN QUERY
    SELECT
        'Database Size'::VARCHAR(100),
        pg_size_pretty(pg_database_size(current_database()))::TEXT,
        CASE WHEN pg_database_size(current_database()) > 10*1024*1024*1024
             THEN 'WARNING' ELSE 'OK' END::VARCHAR(20),
        'Monitor growth and plan archiving if needed'::TEXT;
    RETURN QUERY
    SELECT
        'Unused Indexes'::VARCHAR(100),
        COUNT(*)::TEXT,
        CASE WHEN COUNT(*) > 5 THEN 'WARNING' ELSE 'OK' END::VARCHAR(20),
        'Review and drop unused indexes to improve write performance'::TEXT
    FROM pg_stat_user_indexes
    WHERE idx_scan = 0
      AND schemaname = 'public';
END;
$$;

CREATE FUNCTION public.apply_material_index_prices() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  changed integer;
BEGIN
  WITH latest AS (
    SELECT DISTINCT ON (o.index_code) o.index_code, o.period, o.value
      FROM price_index_observations o
     ORDER BY o.index_code, o.period DESC
  ), moved AS (
    SELECT l.family, l.location, l.weight, i.name, lt.period,
           lt.value / coalesce(b.value, l.base_value) AS move,
           CASE WHEN lt.period + i.max_age_days < current_date THEN lt.period + i.max_age_days END AS stale_on
      FROM material_price_family_indices l
      JOIN price_indices i ON i.code = l.index_code
      JOIN latest lt ON lt.index_code = l.index_code
      LEFT JOIN price_index_observations b ON b.index_code = l.index_code AND b.period = l.base_period
  ), priced AS MATERIALIZED (
    SELECT f.family, f.location, f.basis,
           round(f.base_usd_per_kg * (1 + coalesce(sum(m.weight * (m.move - 1)), 0)), 4) AS usd_per_kg,
           coalesce(min(m.period), f.base_date) AS as_of,
           CASE WHEN count(m.family) = 0
                THEN 'Researched ' || to_char(f.base_date, 'FMDD Mon YYYY') || '; no public index follows this material, so the price is refreshed by hand'
                ELSE 'Researched ' || to_char(f.base_date, 'FMDD Mon YYYY') || ', moved by '
                     || string_agg(m.name || ' to ' || to_char(m.period, 'Mon YYYY'), '; ' ORDER BY m.weight DESC, m.name)
           END AS source,
           CASE WHEN count(m.family) = 0
                THEN CASE WHEN f.base_date + 365 < current_date THEN f.base_date + 365 END
                ELSE min(m.stale_on)
           END AS stale_since
      FROM material_price_families f
      LEFT JOIN moved m ON m.family = f.family AND m.location = f.location
     WHERE f.location = 'India'
     GROUP BY f.family, f.location, f.basis, f.base_usd_per_kg, f.base_date
  ), kept AS (
    INSERT INTO material_family_price_history (family, location, as_of, usd_per_kg, source)
    SELECT p.family, p.location, p.as_of, p.usd_per_kg, p.source FROM priced p
    ON CONFLICT (family, location, as_of) DO UPDATE
       SET usd_per_kg = EXCLUDED.usd_per_kg, source = EXCLUDED.source, computed_at = now()
     WHERE material_family_price_history.usd_per_kg IS DISTINCT FROM EXCLUDED.usd_per_kg
    RETURNING 1
  ), materials AS (
    UPDATE raw_materials r
       SET cost_india = p.usd_per_kg,
           cost_india_kind = 'estimated_regional',
           cost_india_confidence = p.basis,
           cost_india_as_of = p.as_of,
           cost_india_source = p.source,
           cost_india_stale_since = p.stale_since
      FROM priced p
     WHERE r.price_family = p.family
       AND r.organization_id IS NULL
       AND (r.cost_india, r.cost_india_kind, r.cost_india_confidence, r.cost_india_as_of, r.cost_india_source, r.cost_india_stale_since)
           IS DISTINCT FROM (p.usd_per_kg, 'estimated_regional', p.basis, p.as_of, p.source, p.stale_since)
    RETURNING 1
  ), stock AS (
    UPDATE material_stock_prices s
       SET price_per_kg = round(p.usd_per_kg * s.family_factor, 3),
           currency_code = 'USD',
           price_as_of = p.as_of,
           source = p.source,
           stale_since = p.stale_since,
           updated_at = now()
      FROM priced p
     WHERE s.price_family = p.family
       AND s.location = p.location
       AND s.family_factor IS NOT NULL
       AND (s.price_per_kg, s.currency_code, s.price_as_of, s.source, s.stale_since)
           IS DISTINCT FROM (round(p.usd_per_kg * s.family_factor, 3), 'USD', p.as_of, p.source, p.stale_since)
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM materials) + (SELECT count(*) FROM stock) INTO changed;
  RETURN changed;
END;
$$;

CREATE FUNCTION public.apply_region_machine_rates(p_location text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  par      location_cost_parameters;
  v_fx     numeric;
  v_region text;
  changed  integer;
BEGIN
  SELECT * INTO par FROM location_cost_parameters WHERE location = p_location;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  SELECT region INTO v_region FROM cost_regions WHERE location = p_location AND is_default;

  v_fx := par.base_fx;
  IF to_regclass('public.exchange_rates') IS NOT NULL THEN
    EXECUTE 'SELECT rate FROM public.exchange_rates WHERE from_currency = ''USD'' AND to_currency = $1 AND is_active AND rate_type = ''budget''
              ORDER BY effective_date DESC LIMIT 1' INTO v_fx USING par.currency::text;
    v_fx := coalesce(nullif(v_fx, 0), par.base_fx);
  END IF;
  WITH class_prices AS (
    SELECT coalesce(nullif(m.process_group, ''), nullif(m.commodity_code, '')) AS grp, m.machine_class,
           min(m.machine_price_usd) FILTER (WHERE m.machine_price_usd > 0) AS ref_low,
           (percentile_cont(0.5) WITHIN GROUP (ORDER BY m.machine_price_usd) FILTER (WHERE m.machine_price_usd > 0))::numeric AS ref_mid,
           max(m.machine_price_usd) FILTER (WHERE m.machine_price_usd > 0) AS ref_high
      FROM mhr_records m
     WHERE m.location = p_location AND m.organization_id IS NULL
     GROUP BY 1, 2
  ), machines AS (
    SELECT m.id, m.machine_price_usd, m.machine_power_kw, m.machine_length_mm, m.machine_width_mm, m.footprint_allowance_factor,
           coalesce(nullif(m.machine_life_yr, 0), 10) AS life,
           coalesce(e.labour_grade, nullif(substring(m.wage_grade from '^\d+'), '')::smallint) AS grade,
           e.price_basis, e.price_low, e.price_typical, e.price_high, e.load_factor, e.consumables_per_hour, e.consumables_low, e.consumables_high,
           e.running_kw_low, e.running_kw_typical, e.running_kw_high, e.energy_in_rate, e.footprint_m2, e.placement,
           coalesce(e.productive_hours, par.productive_hours) AS hours,
           CASE
             WHEN e.placement = 'price' THEN
               CASE
                 WHEN coalesce(m.machine_price_usd, 0) <= 0 OR s.ref_high IS NOT DISTINCT FROM s.ref_low THEN NULL
                 WHEN m.machine_price_usd <= s.ref_mid THEN coalesce(0.5 * ln(m.machine_price_usd / s.ref_low) / nullif(ln(s.ref_mid / s.ref_low), 0), 0.5)
                 ELSE 0.5 + coalesce(0.5 * ln(m.machine_price_usd / s.ref_mid) / nullif(ln(s.ref_high / s.ref_mid), 0), 0)
               END
             ELSE (percent_rank() OVER (PARTITION BY coalesce(nullif(m.process_group, ''), nullif(m.commodity_code, '')), m.machine_class ORDER BY m.machine_price_usd))::numeric
           END AS place,
           min(m.machine_price_usd) OVER (PARTITION BY coalesce(nullif(m.process_group, ''), nullif(m.commodity_code, '')), m.machine_class) AS class_low,
           max(m.machine_price_usd) OVER (PARTITION BY coalesce(nullif(m.process_group, ''), nullif(m.commodity_code, '')), m.machine_class) AS class_high
      FROM mhr_records m
      JOIN location_machine_class_economics e ON e.location = m.location AND e.machine_class = m.machine_class
      LEFT JOIN class_prices s ON s.grp = coalesce(nullif(m.process_group, ''), nullif(m.commodity_code, '')) AND s.machine_class = m.machine_class
     WHERE m.location = p_location
       AND m.organization_id IS NULL
       AND coalesce(nullif(m.process_group, ''), nullif(m.commodity_code, '')) = ANY (par.rated_process_groups)
  ), priced AS (
    SELECT x.*,
           CASE
             WHEN x.price_basis = 'imported' THEN nullif(x.machine_price_usd, 0) * par.base_fx * (1 + par.import_landed_pct / 100)
             WHEN x.machine_price_usd IS NULL OR x.class_high IS NOT DISTINCT FROM x.class_low OR x.place IS NULL THEN x.price_typical
             WHEN x.placement = 'price' AND x.place <= 0.5 THEN x.price_low * power(x.price_typical / x.price_low, x.place / 0.5)
             WHEN x.placement = 'price' THEN x.price_typical * power(x.price_high / x.price_typical, (x.place - 0.5) / 0.5)
             WHEN x.place <= 0.5 THEN x.price_low + (x.price_typical - x.price_low) * x.place / 0.5
             ELSE x.price_typical + (x.price_high - x.price_typical) * (x.place - 0.5) / 0.5
           END AS price,
           CASE
             WHEN x.running_kw_typical IS NULL THEN coalesce(x.machine_power_kw, 0) * x.load_factor
             WHEN x.machine_price_usd IS NULL OR x.class_high IS NOT DISTINCT FROM x.class_low OR x.place IS NULL THEN x.running_kw_typical
             WHEN x.placement = 'price' AND x.place <= 0.5 THEN x.running_kw_low * power(x.running_kw_typical / x.running_kw_low, x.place / 0.5)
             WHEN x.placement = 'price' THEN x.running_kw_typical * power(x.running_kw_high / x.running_kw_typical, (x.place - 0.5) / 0.5)
             WHEN x.place <= 0.5 THEN x.running_kw_low + (x.running_kw_typical - x.running_kw_low) * x.place / 0.5
             ELSE x.running_kw_typical + (x.running_kw_high - x.running_kw_typical) * (x.place - 0.5) / 0.5
           END AS running_kw,
           CASE
             WHEN x.consumables_low IS NULL OR x.consumables_high IS NULL THEN x.consumables_per_hour
             WHEN x.machine_price_usd IS NULL OR x.class_high IS NOT DISTINCT FROM x.class_low OR x.place IS NULL THEN x.consumables_per_hour
             WHEN x.placement = 'price' AND x.place <= 0.5 THEN x.consumables_low * power(x.consumables_per_hour / x.consumables_low, x.place / 0.5)
             WHEN x.placement = 'price' THEN x.consumables_per_hour * power(x.consumables_high / x.consumables_per_hour, (x.place - 0.5) / 0.5)
             WHEN x.place <= 0.5 THEN x.consumables_low + (x.consumables_per_hour - x.consumables_low) * x.place / 0.5
             ELSE x.consumables_per_hour + (x.consumables_high - x.consumables_per_hour) * (x.place - 0.5) / 0.5
           END AS consumables
      FROM machines x
  ), parts AS (
    SELECT p.id, r.region, p.price, p.grade,
           p.price * (1 + par.installation_pct / 100) * (1 - par.salvage_pct / 100) / p.life / p.hours AS depreciation,
           p.price * (1 + par.installation_pct / 100) * (1 + par.salvage_pct / 100) / 2 * par.capital_rate_pct / 100 / p.hours AS interest,
           p.price * par.maintenance_pct / 100 / p.hours AS maintenance,
           p.price * par.insurance_pct / 100 / p.hours AS insurance,
           coalesce(nullif(p.machine_length_mm * p.machine_width_mm / 1000000.0, 0), p.footprint_m2, 0) * least(coalesce(nullif(p.footprint_allowance_factor, 0), par.space_allowance), par.space_allowance)
             * c.rent_per_m2_month * 12 / p.hours AS space,
           CASE WHEN p.energy_in_rate THEN p.running_kw * c.electricity_per_kwh ELSE 0 END AS energy,
           p.consumables AS consumables
      FROM priced p
      JOIN cost_regions r ON r.location = p_location
      JOIN region_cost_inputs c ON c.location = r.location AND c.region = r.region
     WHERE p.price IS NOT NULL
  ), rated AS (
    SELECT q.id, q.region, q.price, q.grade,
           round(q.depreciation + q.interest + q.maintenance + q.insurance + q.space + q.energy + q.consumables, 2) AS direct,
           jsonb_build_object('depreciation', round(q.depreciation, 2), 'interest', round(q.interest, 2), 'maintenance', round(q.maintenance, 2),
                              'insurance', round(q.insurance, 2), 'space', round(q.space, 2), 'energy', round(q.energy, 2),
                              'consumables', round(q.consumables, 2)) AS components
      FROM parts q
  )
  INSERT INTO machine_region_rates (machine_id, region, currency, machine_price, direct_rate, indirect_rate, labour_rate, components)
  SELECT t.id, t.region, par.currency, round(t.price, 2), t.direct, round(t.direct * par.shop_overhead_pct / 100, 2), l.rate_per_hour, t.components
    FROM rated t
    LEFT JOIN region_labour_rates l ON l.location = p_location AND l.region = t.region AND l.wage_grade = t.grade
  ON CONFLICT (machine_id, region) DO UPDATE
     SET currency = EXCLUDED.currency, machine_price = EXCLUDED.machine_price, direct_rate = EXCLUDED.direct_rate,
         indirect_rate = EXCLUDED.indirect_rate, labour_rate = EXCLUDED.labour_rate, components = EXCLUDED.components, computed_at = now()
   WHERE (machine_region_rates.machine_price, machine_region_rates.direct_rate, machine_region_rates.indirect_rate,
          machine_region_rates.labour_rate, machine_region_rates.components)
         IS DISTINCT FROM (EXCLUDED.machine_price, EXCLUDED.direct_rate, EXCLUDED.indirect_rate, EXCLUDED.labour_rate, EXCLUDED.components);
  WITH usd AS (
    SELECT g.machine_id,
           round(g.direct_rate / v_fx, 4) AS direct,
           round(g.indirect_rate / v_fx, 4) AS indirect,
           round(g.labour_rate / v_fx, 4) AS labour,
           g.machine_price, g.machine_rate, g.labour_rate
      FROM machine_region_rates g
     WHERE g.region = v_region
       AND EXISTS (SELECT 1 FROM mhr_records m WHERE m.id = g.machine_id AND m.location = p_location AND m.organization_id IS NULL)
  )
  UPDATE mhr_records m
     SET direct_overhead_rate                    = u.direct,
         indirect_overhead_rate                  = u.indirect,
         benchmark_direct_overhead_rate_usd_hr   = u.direct,
         benchmark_indirect_overhead_rate_usd_hr = u.indirect,
         total_machine_hour_rate                 = u.direct + u.indirect,
         mhr_usd_per_hour                        = u.direct + u.indirect,
         manual_mhr_value                        = CASE WHEN m.manual_mhr_value IS NULL THEN NULL ELSE u.direct + u.indirect END,
         fully_burdened_local_per_hr             = CASE WHEN m.fully_burdened_local_per_hr IS NULL THEN NULL ELSE u.direct + u.indirect END,
         usd_lhr_total                           = coalesce(u.labour, m.usd_lhr_total),
         usd_labor_rate_per_hr                   = coalesce(u.labour, m.usd_labor_rate_per_hr),
         benchmark_labor_rate_usd_hr             = coalesce(u.labour, m.benchmark_labor_rate_usd_hr),
         mhr_source                              = 'calculated',
         specs                                   = coalesce(m.specs, '{}'::jsonb) || jsonb_build_object(
           'rate_basis', 'Calculated from Indian inputs for ' || v_region || ': depreciation, interest, maintenance, insurance, space, energy, consumables and shop overhead',
           'rate_region', v_region,
           'machine_price_local', u.machine_price,
           'machine_rate_local', u.machine_rate,
           'labour_rate_local', u.labour_rate,
           'rate_currency', par.currency::text,
           'rate_fx', v_fx),
         updated_at                              = now()
    FROM usd u
   WHERE m.id = u.machine_id
     AND (m.specs ->> 'rate_region', (m.specs ->> 'machine_price_local')::numeric, (m.specs ->> 'machine_rate_local')::numeric,
          (m.specs ->> 'labour_rate_local')::numeric, (m.specs ->> 'rate_fx')::numeric)
         IS DISTINCT FROM (v_region, u.machine_price, u.machine_rate, u.labour_rate, v_fx);
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$_$;

CREATE FUNCTION public.audit_events_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF current_setting('app.audit_prune', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE FUNCTION public.auto_authorize_org_member() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    v_email TEXT;
BEGIN
    IF NEW.status = 'active' AND NEW.user_id IS NOT NULL THEN
        SELECT email INTO v_email FROM auth.users WHERE id = NEW.user_id;
        IF v_email IS NOT NULL THEN
            INSERT INTO authorized_users (email, full_name, role, is_active)
            VALUES (v_email, v_email, 'user', true)
            ON CONFLICT (email) DO UPDATE SET is_active = true;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.batch_update_capability_scores(p_nomination_evaluation_id uuid, p_updates json) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
  update_record JSON;
BEGIN
  FOR update_record IN SELECT * FROM json_array_elements(p_updates)
  LOOP
    PERFORM update_capability_score(
      (update_record->>'criteriaId')::UUID,
      (update_record->>'vendorId')::UUID,
      (update_record->>'score')::DECIMAL
    );
  END LOOP;
END;
$$;

CREATE FUNCTION public.begin_scenario_application(p_id uuid, p_expected_revision integer DEFAULT NULL::integer, p_stale_after_seconds integer DEFAULT 900) RETURNS integer
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_state   jsonb;
  v_rev     integer;
  v_started timestamptz;
BEGIN
  SELECT scenario_overrides -> 'appliedScenario' INTO v_state FROM public.bom_items WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOM item % not found', p_id;
  END IF;

  v_rev := COALESCE((v_state ->> 'revision')::integer, 0);
  IF p_expected_revision IS NOT NULL AND p_expected_revision <> v_rev THEN
    RAISE EXCEPTION 'scenario_revision_conflict: the scenario is at revision %, not %', v_rev, p_expected_revision;
  END IF;

  v_started := NULLIF(v_state ->> 'startedAt', '')::timestamptz;
  IF v_state ->> 'status' = 'applying' AND v_started IS NOT NULL AND v_started > now() - make_interval(secs => p_stale_after_seconds) THEN
    RAISE EXCEPTION 'scenario_apply_in_progress: another apply of this scenario started at %', v_started;
  END IF;

  UPDATE public.bom_items
  SET scenario_overrides = COALESCE(scenario_overrides, '{}'::jsonb)
        || jsonb_build_object('appliedScenario', jsonb_build_object('revision', v_rev, 'status', 'applying', 'startedAt', now())),
      updated_at = now()
  WHERE id = p_id;

  RETURN v_rev;
END;
$$;

CREATE FUNCTION public.bom_item_machining_allowances_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.superseded_at IS NOT NULL OR NEW.superseded_at IS NULL
     OR (to_jsonb(NEW) - 'superseded_at') <> (to_jsonb(OLD) - 'superseded_at') THEN
    RAISE EXCEPTION 'a machining allowance decision is never edited: make a new one' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION public.calculate_packaging_logistics_total() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.total_cost = NEW.unit_cost * NEW.quantity;
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.calculate_part_wise_rankings(p_nomination_id uuid, p_bom_item_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_cost_weight    NUMERIC;
  v_dev_weight     NUMERIC;
  v_lead_weight    NUMERIC;
BEGIN
  SELECT
    COALESCE(cost_factor_weight, 33.33),
    COALESCE(development_cost_factor_weight, 33.33),
    COALESCE(lead_time_factor_weight, 33.34)
  INTO v_cost_weight, v_dev_weight, v_lead_weight
  FROM part_wise_cost_base_data
  WHERE nomination_id = p_nomination_id
    AND bom_item_id   = p_bom_item_id;
  IF NOT FOUND THEN
    v_cost_weight := 33.33;
    v_dev_weight  := 33.33;
    v_lead_weight := 33.34;
  END IF;
  WITH ranked AS (
    SELECT
      id,
      RANK() OVER (
        PARTITION BY nomination_id, bom_item_id
        ORDER BY COALESCE(net_price_unit, 0) ASC
      ) AS r_cost,
      RANK() OVER (
        PARTITION BY nomination_id, bom_item_id
        ORDER BY COALESCE(development_cost, 0) ASC
      ) AS r_dev,
      RANK() OVER (
        PARTITION BY nomination_id, bom_item_id
        ORDER BY COALESCE(lead_time_days, 0) ASC
      ) AS r_lead
    FROM part_wise_cost_analysis
    WHERE nomination_id = p_nomination_id
      AND bom_item_id   = p_bom_item_id
  ),
  scored AS (
    SELECT
      id,
      r_cost,
      r_dev,
      r_lead,
      (r_cost * v_cost_weight / 100.0)
        + (r_dev  * v_dev_weight  / 100.0)
        + (r_lead * v_lead_weight / 100.0) AS total_score
    FROM ranked
  ),
  overall AS (
    SELECT
      id,
      r_cost,
      r_dev,
      r_lead,
      total_score,
      RANK() OVER (ORDER BY total_score ASC) AS overall_rank
    FROM scored
  )
  UPDATE part_wise_cost_analysis pca
  SET
    rank_cost             = o.r_cost,
    rank_development_cost = o.r_dev,
    rank_lead_time        = o.r_lead,
    total_score           = o.total_score,
    overall_rank          = o.overall_rank,
    updated_at            = NOW()
  FROM overall o
  WHERE pca.id = o.id;
END;
$$;

CREATE FUNCTION public.calculate_procured_parts_total() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.base_cost = NEW.unit_cost * NEW.quantity;
    NEW.scrap_adjustment = NEW.base_cost * (NEW.scrap_percentage / 100);
    NEW.defect_adjustment = NEW.base_cost * (NEW.defect_rate_percentage / 100);
    NEW.overhead_cost = NEW.base_cost * (NEW.overhead_percentage / 100);
    NEW.total_cost = NEW.base_cost
                   + NEW.scrap_adjustment
                   + NEW.defect_adjustment
                   + NEW.overhead_cost
                   + COALESCE(NEW.freight_cost, 0)
                   + COALESCE(NEW.duty_cost, 0);

    RETURN NEW;
END;
$$;

CREATE FUNCTION public.calculate_supplier_rankings(p_nomination_evaluation_id uuid) RETURNS json
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_vendors UUID[];
  v_weights RECORD;
  v_result JSON;
BEGIN
  SELECT ARRAY_AGG(vendor_id) INTO v_vendors
  FROM vendor_nomination_evaluations
  WHERE nomination_evaluation_id = p_nomination_evaluation_id;

  IF v_vendors IS NULL OR array_length(v_vendors, 1) = 0 THEN
    RETURN '[]'::JSON;
  END IF;
  SELECT cost_factor, development_cost_factor, lead_time_factor
  INTO v_weights
  FROM nomination_factor_weights
  WHERE nomination_evaluation_id = p_nomination_evaluation_id;

  IF NOT FOUND THEN
    v_weights.cost_factor := 33.33;
    v_weights.development_cost_factor := 33.33;
    v_weights.lead_time_factor := 33.34;
  END IF;
  WITH vendor_data AS (
    SELECT
      vne.vendor_id,
      COALESCE((
        SELECT cvv.numeric_value FROM cost_competency_analysis cca
        JOIN cost_competency_vendor_values cvv ON cvv.cost_analysis_id = cca.id
        WHERE cca.nomination_evaluation_id = p_nomination_evaluation_id
        AND cca.cost_component = 'Net Price/unit'
        AND cvv.vendor_id = vne.vendor_id
      ), 0) AS net_price,
      COALESCE((
        SELECT cvv.numeric_value FROM cost_competency_analysis cca
        JOIN cost_competency_vendor_values cvv ON cvv.cost_analysis_id = cca.id
        WHERE cca.nomination_evaluation_id = p_nomination_evaluation_id
        AND cca.cost_component = 'Development cost'
        AND cvv.vendor_id = vne.vendor_id
      ), 0) AS dev_cost,
      COALESCE((
        SELECT cvv.numeric_value FROM cost_competency_analysis cca
        JOIN cost_competency_vendor_values cvv ON cvv.cost_analysis_id = cca.id
        WHERE cca.nomination_evaluation_id = p_nomination_evaluation_id
        AND cca.cost_component = 'Lead Time Days'
        AND cvv.vendor_id = vne.vendor_id
      ), 0) AS lead_time
    FROM vendor_nomination_evaluations vne
    WHERE vne.nomination_evaluation_id = p_nomination_evaluation_id
  ),
  ranked AS (
    SELECT
      vendor_id,
      net_price, dev_cost, lead_time,
      RANK() OVER (ORDER BY CASE WHEN net_price = 0 THEN 999999 ELSE net_price END ASC) AS cost_rank,
      RANK() OVER (ORDER BY CASE WHEN dev_cost = 0 THEN 999999 ELSE dev_cost END ASC) AS dev_cost_rank,
      RANK() OVER (ORDER BY CASE WHEN lead_time = 0 THEN 999999 ELSE lead_time END ASC) AS lead_time_rank
    FROM vendor_data
  ),
  scored AS (
    SELECT
      vendor_id,
      net_price, dev_cost, lead_time,
      cost_rank, dev_cost_rank, lead_time_rank,
      (cost_rank * v_weights.cost_factor +
       dev_cost_rank * v_weights.development_cost_factor +
       lead_time_rank * v_weights.lead_time_factor) / 100.0 AS total_score
    FROM ranked, (SELECT v_weights.cost_factor, v_weights.development_cost_factor, v_weights.lead_time_factor) w
  )
  SELECT json_agg(json_build_object(
    'vendorId', vendor_id,
    'netPriceUnit', net_price,
    'developmentCost', dev_cost,
    'leadTimeDays', lead_time,
    'costRank', cost_rank,
    'developmentCostRank', dev_cost_rank,
    'leadTimeRank', lead_time_rank,
    'totalScore', total_score,
    'overallRank', RANK() OVER (ORDER BY total_score ASC)
  ) ORDER BY total_score ASC)
  INTO v_result
  FROM scored;

  RETURN COALESCE(v_result, '[]'::JSON);
END;
$$;

CREATE FUNCTION public.calculate_vendor_rating_overall_scores(p_nomination_evaluation_id uuid, p_vendor_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  NULL;
END;
$$;

CREATE FUNCTION public.claim_material_price_refresh() RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE material_price_refresh
     SET claimed_at = now(), next_run_at = now() + interval '6 hours'
   WHERE only_row AND next_run_at <= now();
  RETURN FOUND;
END;
$$;

CREATE TABLE public.cad_uploads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    created_by uuid NOT NULL,
    bom_id uuid,
    project_id uuid,
    file_name text NOT NULL,
    sha256 text NOT NULL,
    size_bytes bigint NOT NULL,
    storage_path text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    error_code text,
    error_detail text,
    result jsonb,
    created_item_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    source_deleted_at timestamp with time zone,
    materialize_attempts integer DEFAULT 0 NOT NULL,
    held boolean DEFAULT false NOT NULL,
    approved_at timestamp with time zone,
    CONSTRAINT cad_uploads_bom_unless_held CHECK (((bom_id IS NOT NULL) OR (held AND (approved_at IS NULL)))),
    CONSTRAINT cad_uploads_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'analysed'::text, 'materializing'::text, 'done'::text, 'failed'::text])))
);

CREATE FUNCTION public.claim_next_analysed_upload(p_stale_seconds integer DEFAULT 900, p_max_attempts integer DEFAULT 3) RETURNS SETOF public.cad_uploads
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  claimed public.cad_uploads;
BEGIN
  UPDATE public.cad_uploads
     SET status = 'failed', error_code = 'materialize_crashed', finished_at = now()
   WHERE status = 'materializing'
     AND started_at < now() - make_interval(secs => p_stale_seconds)
     AND materialize_attempts >= p_max_attempts;

  SELECT * INTO claimed
    FROM public.cad_uploads
   WHERE (status = 'analysed' AND (NOT held OR approved_at IS NOT NULL))
      OR (status = 'materializing' AND started_at < now() - make_interval(secs => p_stale_seconds))
   ORDER BY created_at
   LIMIT 1
   FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.cad_uploads
     SET status = 'materializing', materialize_attempts = materialize_attempts + 1, started_at = now(), error_code = NULL, error_detail = NULL
   WHERE id = claimed.id
  RETURNING * INTO claimed;
  RETURN NEXT claimed;
END;
$$;

CREATE FUNCTION public.claim_next_cad_upload(p_stale_seconds integer DEFAULT 900, p_max_attempts integer DEFAULT 3) RETURNS SETOF public.cad_uploads
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  claimed public.cad_uploads;
BEGIN
  UPDATE public.cad_uploads
     SET status = 'failed', error_code = 'worker_crashed', finished_at = now()
   WHERE status = 'running'
     AND started_at < now() - make_interval(secs => p_stale_seconds)
     AND attempts >= p_max_attempts;

  SELECT * INTO claimed
    FROM public.cad_uploads
   WHERE status = 'queued'
      OR (status = 'running' AND started_at < now() - make_interval(secs => p_stale_seconds))
   ORDER BY created_at
   LIMIT 1
   FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.cad_uploads
     SET status = 'running', attempts = attempts + 1, started_at = now(), error_code = NULL, error_detail = NULL
   WHERE id = claimed.id
  RETURNING * INTO claimed;
  RETURN NEXT claimed;
END;
$$;

CREATE TABLE public.model_previews (
    source_path text NOT NULL,
    organization_id uuid,
    kind text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    run_after timestamp with time zone DEFAULT now() NOT NULL,
    requested_at timestamp with time zone,
    mesh_path text,
    poster_path text,
    thumbnail text,
    triangles integer,
    error_code text,
    error_detail text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    CONSTRAINT model_previews_error_code_check CHECK (((error_code IS NULL) OR ((char_length(error_code) >= 1) AND (char_length(error_code) <= 60)))),
    CONSTRAINT model_previews_error_detail_check CHECK (((error_detail IS NULL) OR (char_length(error_detail) <= 500))),
    CONSTRAINT model_previews_kind_check CHECK ((kind = ANY (ARRAY['cad'::text, 'mesh'::text]))),
    CONSTRAINT model_previews_mesh_path_check CHECK (((mesh_path IS NULL) OR ((char_length(mesh_path) >= 1) AND (char_length(mesh_path) <= 1000)))),
    CONSTRAINT model_previews_poster_path_check CHECK (((poster_path IS NULL) OR ((char_length(poster_path) >= 1) AND (char_length(poster_path) <= 1000)))),
    CONSTRAINT model_previews_ready_has_mesh CHECK (((status <> 'ready'::text) OR (mesh_path IS NOT NULL))),
    CONSTRAINT model_previews_source_path_check CHECK (((char_length(source_path) >= 1) AND (char_length(source_path) <= 1000))),
    CONSTRAINT model_previews_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'ready'::text, 'failed'::text]))),
    CONSTRAINT model_previews_thumbnail_check CHECK (((thumbnail IS NULL) OR (thumbnail ~~ 'data:image/png;base64,%'::text))),
    CONSTRAINT model_previews_triangles_check CHECK (((triangles IS NULL) OR (triangles >= 0)))
);

CREATE FUNCTION public.claim_next_model_preview(p_stale_seconds integer DEFAULT 900, p_max_attempts integer DEFAULT 3) RETURNS SETOF public.model_previews
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  claimed public.model_previews;
BEGIN
  UPDATE model_previews
     SET status = 'failed', error_code = 'worker_crashed', finished_at = now(),
         error_detail = 'Preparing this model stopped before it finished, more than once.'
   WHERE status = 'running'
     AND started_at < now() - make_interval(secs => p_stale_seconds)
     AND attempts >= p_max_attempts;

  SELECT q.* INTO claimed
    FROM model_previews q
   WHERE (q.status = 'queued' AND q.run_after <= now())
      OR (q.status = 'running' AND q.started_at < now() - make_interval(secs => p_stale_seconds))
   ORDER BY q.requested_at DESC NULLS LAST,
            (SELECT max(served.started_at) FROM model_previews served WHERE served.organization_id IS NOT DISTINCT FROM q.organization_id) ASC NULLS FIRST,
            q.created_at
   LIMIT 1
   FOR UPDATE OF q SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE model_previews
     SET status = 'running', attempts = attempts + 1, started_at = now(), error_code = NULL, error_detail = NULL
   WHERE source_path = claimed.source_path
  RETURNING * INTO claimed;
  RETURN NEXT claimed;
END;
$$;

CREATE FUNCTION public.clear_factory_quote_rates(p_organization_id uuid, p_location text) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  retired integer;
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL
     OR p_organization_id NOT IN (SELECT public.current_user_admin_org_ids()) THEN
    RAISE EXCEPTION 'not an admin of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  UPDATE public.factory_quote_rates SET is_active = false, updated_at = now()
   WHERE organization_id = p_organization_id AND location = btrim(coalesce(p_location, '')) AND is_active;
  GET DIAGNOSTICS retired = ROW_COUNT;
  RETURN retired;
END
$$;

CREATE FUNCTION public.close_rfq(p_rfq_id uuid, p_user_id uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM public.rfq_records rr
           WHERE rr.id = p_rfq_id
             AND (rr.organization_id IN (SELECT public.current_user_org_ids()) OR coalesce(auth.role(), '') = 'service_role')
        ) THEN
          RAISE EXCEPTION 'RFQ not found or unauthorized' USING ERRCODE = '42501';
        END IF;
        UPDATE public.rfq_records SET status = 'closed', closed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = p_rfq_id;
      END
      $$;

CREATE FUNCTION public.create_evaluation_snapshot(p_evaluation_id uuid, p_user_id uuid, p_reason character varying DEFAULT 'auto_save'::character varying) RETURNS uuid
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_snapshot_id UUID;
  v_next_version INTEGER;
  v_evaluation JSONB;
  v_hash TEXT;
BEGIN
  SELECT COALESCE(MAX(version), 0) + 1
  INTO v_next_version
  FROM supplier_evaluation_snapshots
  WHERE evaluation_id = p_evaluation_id;
  SELECT to_jsonb(ser)
  INTO v_evaluation
  FROM supplier_evaluation_records ser
  WHERE id = p_evaluation_id;
  v_hash := encode(digest(v_evaluation::text, 'sha256'), 'hex');
  INSERT INTO supplier_evaluation_snapshots (
    evaluation_id,
    version,
    snapshot_payload,
    snapshot_hash,
    snapshot_reason,
    created_by
  ) VALUES (
    p_evaluation_id,
    v_next_version,
    v_evaluation,
    v_hash,
    p_reason,
    p_user_id
  ) RETURNING id INTO v_snapshot_id;

  RETURN v_snapshot_id;
END;
$$;

CREATE FUNCTION public.current_user_admin_org_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT organization_id FROM public.organization_members
  WHERE user_id = auth.uid() AND status = 'active' AND role IN ('owner', 'admin')
$$;

CREATE FUNCTION public.current_user_managed_team_project_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT t.project_id
    FROM public.project_team_members t
    JOIN public.projects p ON p.id = t.project_id
   WHERE t.user_id::uuid = auth.uid()
     AND t.role IN ('owner', 'admin', 'project_manager')
     AND p.organization_id IN (SELECT public.current_user_org_ids());
$$;

CREATE FUNCTION public.current_user_org_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT organization_id
  FROM organization_members
  WHERE user_id = auth.uid() AND status = 'active';
$$;

CREATE FUNCTION public.current_user_team_project_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT t.project_id
    FROM public.project_team_members t
    JOIN public.projects p ON p.id = t.project_id
   WHERE t.user_id::uuid = auth.uid()
     AND p.organization_id IN (SELECT public.current_user_org_ids());
$$;

CREATE FUNCTION public.delete_bom_item_cascade(p_item_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  v_name text;
  v_lot_materials integer;
  v_lots integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;

  SELECT i.organization_id, i.name INTO v_org, v_name FROM public.bom_items i WHERE i.id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOM item % not found', p_item_id USING ERRCODE = 'P0002';
  END IF;
  IF v_org IS NULL OR v_org NOT IN (SELECT public.current_user_admin_org_ids()) THEN
    RAISE EXCEPTION 'not an admin of the organization of BOM item %', p_item_id USING ERRCODE = '42501';
  END IF;

  SELECT count(*), count(DISTINCT m.production_lot_id) INTO v_lot_materials, v_lots
    FROM public.production_lot_materials m WHERE m.bom_item_id = p_item_id;
  DELETE FROM public.production_lot_materials WHERE bom_item_id = p_item_id;
  UPDATE public.bom_items SET parent_item_id = NULL WHERE parent_item_id = p_item_id;
  DELETE FROM public.bom_items WHERE id = p_item_id;

  PERFORM public.record_audit_event(
    v_org, v_uid, 'user', 'bom_item.force_deleted', 'bom_item', p_item_id::text, 'ok', NULL, NULL,
    jsonb_strip_nulls(jsonb_build_object('name', left(v_name, 120), 'lotMaterials', v_lot_materials, 'lots', v_lots))
  );
  RETURN jsonb_build_object('lotMaterials', v_lot_materials, 'lots', v_lots);
END
$$;

CREATE FUNCTION public.directory_find_by_email(p_email text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT u.id FROM auth.users u WHERE lower(u.email) = lower(p_email) ORDER BY u.created_at LIMIT 1;
$$;

CREATE FUNCTION public.directory_set_full_name(p_user_id uuid, p_full_name text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  UPDATE auth.users
  SET raw_user_meta_data = jsonb_set(coalesce(raw_user_meta_data, '{}'::jsonb), '{full_name}', to_jsonb(p_full_name)), updated_at = now()
  WHERE id = p_user_id;
$$;

CREATE FUNCTION public.directory_users(p_ids uuid[]) RETURNS TABLE(id uuid, email text, full_name text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT u.id, u.email, u.raw_user_meta_data ->> 'full_name'
  FROM auth.users u
  WHERE u.id = ANY (coalesce(p_ids, '{}'::uuid[]));
$$;

CREATE FUNCTION public.each_entry_once(p_entries text[]) RETURNS text[]
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE WHEN p_entries IS NULL THEN NULL ELSE coalesce((
    SELECT array_agg(entry ORDER BY position)
    FROM (
      SELECT DISTINCT ON (lower(btrim(e))) btrim(e) AS entry, position
      FROM unnest(p_entries) WITH ORDINALITY AS u(e, position)
      WHERE e IS NOT NULL AND btrim(e) <> ''
      ORDER BY lower(btrim(e)), position
    ) kept
  ), '{}'::text[]) END
$$;

CREATE FUNCTION public.fail_model_preview(p_source_path text, p_code text, p_detail text, p_retry_in_seconds integer DEFAULT NULL::integer) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  UPDATE model_previews
     SET status = CASE WHEN p_retry_in_seconds IS NULL THEN 'failed' ELSE 'queued' END,
         run_after = CASE WHEN p_retry_in_seconds IS NULL THEN run_after ELSE now() + make_interval(secs => p_retry_in_seconds) END,
         finished_at = CASE WHEN p_retry_in_seconds IS NULL THEN now() END,
         error_code = left(p_code, 60),
         error_detail = left(p_detail, 500)
   WHERE source_path = p_source_path AND status = 'running';
$$;

CREATE FUNCTION public.file_paths_in_use(p_paths text[]) RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
DECLARE
  col text;
  found text[];
  in_use text[] := '{}';
BEGIN
  FOR col IN
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'bom_items' AND column_name ~ '^file_.*_path$'
  LOOP
    EXECUTE format('SELECT coalesce(array_agg(DISTINCT %I), ''{}'') FROM public.bom_items WHERE %I = ANY($1)', col, col)
      INTO found USING p_paths;
    in_use := in_use || found;
  END LOOP;
  SELECT coalesce(array_agg(DISTINCT storage_path), '{}') INTO found
  FROM public.cad_uploads WHERE storage_path = ANY(p_paths) AND source_deleted_at IS NULL;
  in_use := in_use || found;

  RETURN in_use;
END;
$_$;

CREATE FUNCTION public.finish_material_price_refresh(p_ok boolean, p_outcome text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE material_price_refresh
     SET finished_at = now(), outcome = left(p_outcome, 2000),
         next_run_at = now() + CASE WHEN p_ok THEN interval '24 hours' ELSE interval '3 hours' END
   WHERE only_row;
END;
$$;

CREATE FUNCTION public.finish_model_preview(p_source_path text, p_mesh_path text, p_poster_path text DEFAULT NULL::text, p_thumbnail text DEFAULT NULL::text, p_triangles integer DEFAULT NULL::integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE model_previews
     SET status = 'ready', mesh_path = p_mesh_path, poster_path = p_poster_path, thumbnail = p_thumbnail, triangles = p_triangles,
         finished_at = now(), error_code = NULL, error_detail = NULL
   WHERE source_path = p_source_path AND status = 'running';
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM sync_model_previews();
  RETURN true;
END;
$$;

CREATE FUNCTION public.freeze_evaluation(p_evaluation_id uuid, p_user_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
      DECLARE
        v_snapshot_id uuid;
        v_next_version integer;
        v_evaluation jsonb;
        v_hash text;
      BEGIN
        IF coalesce(auth.role(), '') <> 'service_role' AND (
             auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid()
             OR NOT EXISTS (SELECT 1 FROM public.supplier_evaluation_records WHERE id = p_evaluation_id AND user_id = auth.uid())
           ) THEN
          RAISE EXCEPTION 'Evaluation not found or unauthorized' USING ERRCODE = '42501';
        END IF;

        IF EXISTS (SELECT 1 FROM public.supplier_evaluation_records WHERE id = p_evaluation_id AND is_frozen = true) THEN
          RAISE EXCEPTION 'Evaluation already frozen';
        END IF;

        SELECT COALESCE(MAX(version), 0) + 1 INTO v_next_version
          FROM public.supplier_evaluation_snapshots WHERE evaluation_id = p_evaluation_id;
        SELECT to_jsonb(ser) INTO v_evaluation FROM public.supplier_evaluation_records ser WHERE id = p_evaluation_id;
        v_hash := encode(digest(v_evaluation::text, 'sha256'), 'hex');

        INSERT INTO public.supplier_evaluation_snapshots (evaluation_id, version, snapshot_payload, snapshot_hash, snapshot_reason, created_by)
        VALUES (p_evaluation_id, v_next_version, v_evaluation, v_hash, 'approval', p_user_id)
        RETURNING id INTO v_snapshot_id;

        UPDATE public.supplier_evaluation_records
           SET is_frozen = true, status = 'approved', approved_at = CURRENT_TIMESTAMP, approved_by = p_user_id, updated_at = CURRENT_TIMESTAMP
         WHERE id = p_evaluation_id;

        RETURN v_snapshot_id;
      END
      $$;

CREATE FUNCTION public.get_capability_data(p_nomination_evaluation_id uuid) RETURNS TABLE(criteria_id uuid, criteria_name character varying, max_score integer, sort_order integer, vendor_scores jsonb)
    LANGUAGE plpgsql
    AS $$
BEGIN
    RETURN QUERY
    SELECT
        cc.id,
        cc.criteria_name,
        cc.max_score,
        cc.sort_order,
        COALESCE(
            jsonb_object_agg(
                cvs.vendor_id,
                cvs.score
            ) FILTER (WHERE cvs.vendor_id IS NOT NULL),
            '{}'::jsonb
        ) AS vendor_scores
    FROM capability_criteria cc
    LEFT JOIN capability_vendor_scores cvs ON cc.id = cvs.criteria_id
    WHERE cc.nomination_evaluation_id = p_nomination_evaluation_id
    GROUP BY cc.id, cc.criteria_name, cc.max_score, cc.sort_order
    ORDER BY cc.sort_order;
END;
$$;

CREATE FUNCTION public.get_factor_weights(p_nomination_evaluation_id uuid) RETURNS json
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_weights RECORD;
BEGIN
  SELECT cost_factor, development_cost_factor, lead_time_factor
  INTO v_weights
  FROM nomination_factor_weights
  WHERE nomination_evaluation_id = p_nomination_evaluation_id;

  IF NOT FOUND THEN
    RETURN json_build_object(
      'costFactor', 33.33,
      'developmentCostFactor', 33.33,
      'leadTimeFactor', 33.34
    );
  END IF;

  RETURN json_build_object(
    'costFactor', v_weights.cost_factor,
    'developmentCostFactor', v_weights.development_cost_factor,
    'leadTimeFactor', v_weights.lead_time_factor
  );
END;
$$;

CREATE TABLE public.organization_exchange_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    currency character varying(3) NOT NULL,
    rate numeric(12,6) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    set_by uuid,
    reason text NOT NULL,
    effective_date date DEFAULT CURRENT_DATE NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT organization_exchange_rates_currency_check CHECK ((((currency)::text ~ '^[A-Z]{3}$'::text) AND ((currency)::text <> 'USD'::text))),
    CONSTRAINT organization_exchange_rates_rate_check CHECK ((rate > (0)::numeric)),
    CONSTRAINT organization_exchange_rates_reason_check CHECK ((btrim(reason) <> ''::text))
);

CREATE FUNCTION public.get_organization_exchange_rates(p_organization_id uuid) RETURNS SETOF public.organization_exchange_rates
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_organization_id IS NULL OR p_organization_id NOT IN (SELECT public.current_user_org_ids()) THEN
    RAISE EXCEPTION 'not a member of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.organization_exchange_rates
                WHERE organization_id = p_organization_id AND is_active ORDER BY currency;
END
$$;

CREATE FUNCTION public.get_processes_by_vendor(p_vendor_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS TABLE(process_id uuid, process_name character varying, process_category character varying, lead_time_days integer, capacity_per_month numeric)
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    p.id AS process_id,
    p.process_name,
    p.process_category,
    vpc.lead_time_days,
    vpc.capacity_per_month
  FROM processes p
  INNER JOIN vendor_process_capabilities vpc ON p.id = vpc.process_id
  WHERE
    vpc.vendor_id = p_vendor_id
    AND vpc.is_active = true
    AND EXISTS (
      SELECT 1 FROM vendors v
      WHERE v.id = p_vendor_id AND v.user_id = p_user_id
    )
  ORDER BY p.process_name;
END;
$$;

CREATE FUNCTION public.get_project_cost_analysis(project_id_input uuid) RETURNS TABLE(total_boms bigint, total_items bigint, estimated_cost numeric)
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    COUNT(DISTINCT b.id)::BIGINT as total_boms,
    COUNT(bi.id)::BIGINT as total_items,
    0::NUMERIC as estimated_cost
  FROM boms b
  LEFT JOIN bom_items bi ON bi.bom_id = b.id
  WHERE b.project_id = project_id_input;
END;
$$;

CREATE FUNCTION public.get_supplier_evaluation_group(p_group_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS TABLE(id uuid, project_id uuid, name character varying, description text, notes text, status character varying, created_at timestamp without time zone, updated_at timestamp without time zone, bom_items jsonb, processes jsonb)
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog'
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    seg.id, seg.project_id, seg.name, seg.description, seg.notes, seg.status,
    seg.created_at, seg.updated_at,
    COALESCE(
      jsonb_agg(DISTINCT jsonb_build_object(
        'id', segbi.bom_item_id, 'name', segbi.bom_item_name, 'partNumber', segbi.part_number,
        'material', segbi.material, 'quantity', segbi.quantity
      )) FILTER (WHERE segbi.id IS NOT NULL),
      '[]'::jsonb
    ) as bom_items,
    COALESCE(
      jsonb_agg(DISTINCT jsonb_build_object(
        'id', segp.process_id, 'name', segp.process_name, 'processGroup', segp.process_group,
        'type', segp.process_type, 'isPredefined', segp.is_predefined
      )) FILTER (WHERE segp.id IS NOT NULL),
      '[]'::jsonb
    ) as processes
  FROM supplier_evaluation_groups seg
  LEFT JOIN supplier_evaluation_group_bom_items segbi ON seg.id = segbi.evaluation_group_id
  LEFT JOIN supplier_evaluation_group_processes segp ON seg.id = segp.evaluation_group_id
  WHERE
    seg.id = p_group_id
    AND EXISTS (
      SELECT 1 FROM organization_members om
      WHERE om.organization_id = seg.organization_id AND om.user_id = p_user_id AND om.status = 'active'
    )
  GROUP BY seg.id, seg.project_id, seg.name, seg.description, seg.notes, seg.status, seg.created_at, seg.updated_at;
END;
$$;

CREATE FUNCTION public.get_supplier_evaluation_group_detailed(p_group_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS TABLE(id uuid, project_id uuid, name character varying, description text, notes text, status character varying, vendor_selection_status character varying, rfq_status character varying, rfq_sent_at timestamp without time zone, rfq_deadline timestamp without time zone, selected_vendors_count integer, total_vendors_invited integer, evaluation_deadline timestamp without time zone, priority character varying, evaluation_type character varying, created_at timestamp without time zone, updated_at timestamp without time zone, bom_items jsonb, processes jsonb, vendors jsonb, activities jsonb)
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog'
    AS $$
BEGIN
    RETURN QUERY
    SELECT
        seg.id, seg.project_id, seg.name, seg.description, seg.notes, seg.status,
        seg.vendor_selection_status, seg.rfq_status, seg.rfq_sent_at, seg.rfq_deadline,
        seg.selected_vendors_count, seg.total_vendors_invited, seg.evaluation_deadline,
        seg.priority, seg.evaluation_type, seg.created_at, seg.updated_at,
        COALESCE(
            jsonb_agg(DISTINCT jsonb_build_object(
                'id', segbi.bom_item_id, 'name', segbi.bom_item_name, 'partNumber', segbi.part_number,
                'material', segbi.material, 'quantity', segbi.quantity
            )) FILTER (WHERE segbi.id IS NOT NULL),
            '[]'::jsonb
        ) as bom_items,
        COALESCE(
            jsonb_agg(DISTINCT jsonb_build_object(
                'id', segp.process_id, 'name', segp.process_name, 'processGroup', segp.process_group,
                'type', segp.process_type, 'isPredefined', segp.is_predefined
            )) FILTER (WHERE segp.id IS NOT NULL),
            '[]'::jsonb
        ) as processes,
        COALESCE(
            jsonb_agg(DISTINCT jsonb_build_object(
                'id', sevs.id, 'vendorId', sevs.vendor_id, 'vendorName', sevs.vendor_name,
                'selectionStatus', sevs.selection_status, 'rfqResponseStatus', sevs.rfq_response_status,
                'overallScore', sevs.overall_score, 'finalStatus', sevs.final_status,
                'invitedAt', sevs.invited_at, 'responseReceivedAt', sevs.response_received_at
            )) FILTER (WHERE sevs.id IS NOT NULL),
            '[]'::jsonb
        ) as vendors,
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', sea.id, 'activityType', sea.activity_type,
                        'description', sea.activity_description, 'createdAt', sea.created_at
                    ) ORDER BY sea.created_at DESC
                )
                FROM supplier_evaluation_activities sea
                WHERE sea.evaluation_group_id = seg.id
                LIMIT 10
            ),
            '[]'::jsonb
        ) as activities
    FROM supplier_evaluation_groups seg
    LEFT JOIN supplier_evaluation_group_bom_items segbi ON seg.id = segbi.evaluation_group_id
    LEFT JOIN supplier_evaluation_group_processes segp ON seg.id = segp.evaluation_group_id
    LEFT JOIN supplier_evaluation_vendor_selections sevs ON seg.id = sevs.evaluation_group_id
    WHERE
        seg.id = p_group_id
        AND EXISTS (
          SELECT 1 FROM organization_members om
          WHERE om.organization_id = seg.organization_id AND om.user_id = p_user_id AND om.status = 'active'
        )
    GROUP BY seg.id, seg.project_id, seg.name, seg.description, seg.notes, seg.status,
             seg.vendor_selection_status, seg.rfq_status, seg.rfq_sent_at, seg.rfq_deadline,
             seg.selected_vendors_count, seg.total_vendors_invited, seg.evaluation_deadline,
             seg.priority, seg.evaluation_type, seg.created_at, seg.updated_at;
END;
$$;

CREATE FUNCTION public.get_supplier_evaluation_groups_by_project(p_project_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS TABLE(id uuid, project_id uuid, name character varying, description text, notes text, status character varying, created_at timestamp without time zone, updated_at timestamp without time zone, bom_items_count bigint, processes_count bigint)
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog'
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    seg.id, seg.project_id, seg.name, seg.description, seg.notes, seg.status,
    seg.created_at, seg.updated_at,
    COUNT(DISTINCT segbi.id) as bom_items_count,
    COUNT(DISTINCT segp.id) as processes_count
  FROM supplier_evaluation_groups seg
  LEFT JOIN supplier_evaluation_group_bom_items segbi ON seg.id = segbi.evaluation_group_id
  LEFT JOIN supplier_evaluation_group_processes segp ON seg.id = segp.evaluation_group_id
  WHERE
    seg.project_id = p_project_id
    AND EXISTS (
      SELECT 1 FROM organization_members om
      WHERE om.organization_id = seg.organization_id AND om.user_id = p_user_id AND om.status = 'active'
    )
  GROUP BY seg.id, seg.project_id, seg.name, seg.description, seg.notes, seg.status, seg.created_at, seg.updated_at
  ORDER BY seg.created_at DESC;
END;
$$;

CREATE FUNCTION public.get_supplier_evaluation_metrics(p_project_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS TABLE(total_evaluations bigint, active_evaluations bigint, pending_rfqs bigint, completed_evaluations bigint, total_vendors_engaged bigint, avg_response_time_days numeric, total_quoted_value numeric, evaluations_by_status jsonb, recent_activities jsonb)
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog'
    AS $$
BEGIN
    RETURN QUERY
    SELECT
        COUNT(seg.id) as total_evaluations,
        COUNT(seg.id) FILTER (WHERE seg.status = 'active') as active_evaluations,
        COUNT(seg.id) FILTER (WHERE seg.rfq_status IN ('sent', 'responses_received')) as pending_rfqs,
        COUNT(seg.id) FILTER (WHERE seg.status = 'completed') as completed_evaluations,
        COALESCE(SUM(seg.total_vendors_invited), 0) as total_vendors_engaged,
        AVG(EXTRACT(DAYS FROM (sevs.response_received_at - sevs.invited_at))) FILTER (WHERE sevs.response_received_at IS NOT NULL) as avg_response_time_days,
        COALESCE(SUM(serr.total_quoted_value), 0) as total_quoted_value,
        jsonb_build_object(
            'draft', COUNT(seg.id) FILTER (WHERE seg.status = 'draft'),
            'active', COUNT(seg.id) FILTER (WHERE seg.status = 'active'),
            'completed', COUNT(seg.id) FILTER (WHERE seg.status = 'completed'),
            'archived', COUNT(seg.id) FILTER (WHERE seg.status = 'archived')
        ) as evaluations_by_status,
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', sea.id, 'evaluationName', seg_act.name, 'activityType', sea.activity_type,
                        'description', sea.activity_description, 'createdAt', sea.created_at
                    ) ORDER BY sea.created_at DESC
                )
                FROM supplier_evaluation_activities sea
                JOIN supplier_evaluation_groups seg_act ON sea.evaluation_group_id = seg_act.id
                WHERE seg_act.project_id = p_project_id
                AND EXISTS (
                  SELECT 1 FROM organization_members om
                  WHERE om.organization_id = seg_act.organization_id AND om.user_id = p_user_id AND om.status = 'active'
                )
                LIMIT 20
            ),
            '[]'::jsonb
        ) as recent_activities
    FROM supplier_evaluation_groups seg
    LEFT JOIN supplier_evaluation_vendor_selections sevs ON seg.id = sevs.evaluation_group_id
    LEFT JOIN supplier_evaluation_rfq_responses serr ON seg.id = serr.evaluation_group_id
    WHERE seg.project_id = p_project_id
      AND EXISTS (
        SELECT 1 FROM organization_members om
        WHERE om.organization_id = seg.organization_id AND om.user_id = p_user_id AND om.status = 'active'
      );
END;
$$;

CREATE FUNCTION public.get_vendor_rating_overall_scores(p_nomination_evaluation_id uuid, p_vendor_id uuid) RETURNS TABLE(sectionwisecapability numeric, riskmitigation numeric, totalminornc integer, totalmajornc integer, totalrecords integer)
    LANGUAGE plpgsql
    AS $$
BEGIN
    RETURN QUERY
    SELECT
        ROUND(COALESCE(AVG(section_wise_capability_percent), 0), 2) as section_wise_capability,
        ROUND(COALESCE(AVG(risk_mitigation_percent), 0), 2) as risk_mitigation,
        COALESCE(SUM(minor_nc), 0)::INTEGER as total_minor_nc,
        COALESCE(SUM(major_nc), 0)::INTEGER as total_major_nc,
        COUNT(*)::INTEGER as total_records
    FROM vendor_rating_matrix
    WHERE nomination_evaluation_id = p_nomination_evaluation_id
    AND vendor_id = p_vendor_id
    AND section_wise_capability_percent IS NOT NULL;
END;
$$;

CREATE FUNCTION public.get_vendors_by_process(p_process_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS TABLE(vendor_id uuid, vendor_name text, vendor_code text, equipment_available text[], capacity_per_month numeric, lead_time_days integer, certifications text[])
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    v.id,
    v.name::TEXT,
    COALESCE(v.supplier_code, '')::TEXT,
    COALESCE(vpc.equipment_available, ARRAY[]::TEXT[]),
    COALESCE(vpc.capacity_per_month, 0)::NUMERIC(15,2),
    COALESCE(vpc.lead_time_days, 30)::INTEGER,
    COALESCE(vpc.certifications, ARRAY[]::TEXT[])
  FROM vendors v
  INNER JOIN vendor_process_capabilities vpc ON v.id = vpc.vendor_id
  WHERE
    vpc.process_id = p_process_id
    AND vpc.is_active = true
    AND v.user_id = p_user_id
  ORDER BY v.name;
END;
$$;

CREATE FUNCTION public.handle_auth_user_delete() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  DELETE FROM public.authorized_users
  WHERE email = OLD.email;

  RETURN OLD;
END;
$$;

CREATE FUNCTION public.identity_is_authorized(p_user_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM auth.users u JOIN public.authorized_users a ON lower(a.email) = lower(u.email)
     WHERE u.id = p_user_id AND coalesce(a.is_active, false)
  );
END;
$$;

CREATE FUNCTION public.identity_user_email(p_user_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT lower(u.email)::text
    FROM auth.users u
   WHERE u.id = p_user_id AND public.identity_is_authorized(u.id);
$$;

CREATE FUNCTION public.initialize_capability_criteria(p_nomination_evaluation_id uuid, p_vendor_ids uuid[]) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO capability_criteria (
    nomination_evaluation_id,
    criteria_name,
    max_score,
    sort_order
  )
  SELECT p_nomination_evaluation_id, criteria_name, max_score, sort_order
  FROM (VALUES
    ('Material Availability', 10, 1),
    ('Process Flow & Equipment Selection', 15, 2),
    ('Project Control', 20, 3),
    ('Capacity & Leadtime', 25, 4),
    ('Product & Process feasibility', 15, 5),
    ('Financial Analysis', 15, 6)
  ) AS default_criteria(criteria_name, max_score, sort_order)
  WHERE NOT EXISTS (
    SELECT 1 FROM capability_criteria
    WHERE nomination_evaluation_id = p_nomination_evaluation_id
  );
  INSERT INTO capability_vendor_scores (
    criteria_id,
    vendor_id,
    score
  )
  SELECT cc.id, vendor_id, 0
  FROM capability_criteria cc
  CROSS JOIN UNNEST(p_vendor_ids) AS vendor_id
  WHERE cc.nomination_evaluation_id = p_nomination_evaluation_id
  ON CONFLICT (criteria_id, vendor_id) DO NOTHING;
END;
$$;

CREATE FUNCTION public.initialize_nomination_evaluation_criteria(p_nomination_evaluation_id uuid, p_nomination_type character varying) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF p_nomination_type = 'oem' THEN
        INSERT INTO nomination_evaluation_criteria (nomination_evaluation_id, criteria_name, criteria_category, weight_percentage, display_order) VALUES
        (p_nomination_evaluation_id, 'Brand Recognition', 'Quality', 25.00, 1),
        (p_nomination_evaluation_id, 'Technical Innovation', 'Development', 20.00, 2),
        (p_nomination_evaluation_id, 'Cost Competitiveness', 'Cost', 15.00, 3),
        (p_nomination_evaluation_id, 'Global Supply Chain', 'Logistics', 15.00, 4),
        (p_nomination_evaluation_id, 'Quality Certification', 'Quality', 15.00, 5),
        (p_nomination_evaluation_id, 'Strategic Partnership', 'Management', 10.00, 6);
    ELSIF p_nomination_type = 'manufacturer' THEN
        INSERT INTO nomination_evaluation_criteria (nomination_evaluation_id, criteria_name, criteria_category, weight_percentage, display_order) VALUES
        (p_nomination_evaluation_id, 'Manufacturing Capability', 'Quality', 25.00, 1),
        (p_nomination_evaluation_id, 'Cost Competency', 'Cost', 20.00, 2),
        (p_nomination_evaluation_id, 'Quality Control Systems', 'Quality', 15.00, 3),
        (p_nomination_evaluation_id, 'Production Capacity', 'Core Process', 15.00, 4),
        (p_nomination_evaluation_id, 'Delivery Performance', 'Logistics', 15.00, 5),
        (p_nomination_evaluation_id, 'Process Improvement', 'Management', 10.00, 6);
    ELSE
        INSERT INTO nomination_evaluation_criteria (nomination_evaluation_id, criteria_name, criteria_category, weight_percentage, display_order) VALUES
        (p_nomination_evaluation_id, 'Technical Capability', 'Quality', 20.00, 1),
        (p_nomination_evaluation_id, 'Cost Effectiveness', 'Cost', 20.00, 2),
        (p_nomination_evaluation_id, 'Supply Chain Flexibility', 'Logistics', 15.00, 3),
        (p_nomination_evaluation_id, 'Innovation Capacity', 'Development', 15.00, 4),
        (p_nomination_evaluation_id, 'Quality Management', 'Quality', 15.00, 5),
        (p_nomination_evaluation_id, 'Strategic Alignment', 'Management', 15.00, 6);
    END IF;
END;
$$;

CREATE FUNCTION public.initialize_vendor_rating_matrix(p_nomination_evaluation_id uuid, p_vendor_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO vendor_rating_matrix (
    nomination_evaluation_id, vendor_id, s_no, category, assessment_aspects, sort_order
  )
  SELECT
    p_nomination_evaluation_id, p_vendor_id, s_no, category, assessment_aspects, s_no
  FROM (VALUES
    (1,  'Quality',      'Quality Management System'),
    (2,  'Quality',      'Process Control & Inspection'),
    (3,  'Quality',      'Incoming Material Inspection'),
    (4,  'Delivery',     'On-Time Delivery Performance'),
    (5,  'Delivery',     'Logistics & Packaging'),
    (6,  'Technical',    'Manufacturing Capability'),
    (7,  'Technical',    'Process Equipment'),
    (8,  'Technical',    'Technical Support'),
    (9,  'Cost',         'Cost Competitiveness'),
    (10, 'Cost',         'Value Engineering'),
    (11, 'Management',   'Financial Stability'),
    (12, 'Management',   'Compliance & Certifications'),
    (13, 'Management',   'Continuous Improvement')
  ) AS defaults(s_no, category, assessment_aspects)
  WHERE NOT EXISTS (
    SELECT 1 FROM vendor_rating_matrix
    WHERE nomination_evaluation_id = p_nomination_evaluation_id
    AND vendor_id = p_vendor_id
  )
  ON CONFLICT DO NOTHING;
END;
$$;

CREATE FUNCTION public.invite_organization_member(p_organization_id uuid, p_email text, p_role text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    DECLARE
      v_email text := lower(btrim(coalesce(p_email, '')));
      v_id uuid;
    BEGIN
      IF auth.uid() IS NULL OR NOT (
           EXISTS (SELECT 1 FROM public.organization_members m
                    WHERE m.organization_id = p_organization_id AND m.user_id = auth.uid()
                      AND m.status = 'active' AND m.role IN ('owner', 'admin'))
           OR EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id AND o.owner_id = auth.uid())
         ) THEN
        RAISE EXCEPTION 'not an owner or admin of this organization' USING ERRCODE = '42501';
      END IF;
      IF p_role IS NULL OR p_role NOT IN ('admin', 'member', 'viewer') THEN
        RAISE EXCEPTION 'role must be admin, member or viewer' USING ERRCODE = '22023';
      END IF;
      IF v_email = '' THEN
        RAISE EXCEPTION 'email is required' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.organization_members (organization_id, invited_email, role, status, invited_by)
      VALUES (p_organization_id, v_email, p_role, 'invited', auth.uid())
      RETURNING id INTO v_id;
      RETURN v_id;
    END
    $$;

CREATE FUNCTION public.is_platform_admin(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT p_user_id IS NOT NULL
     AND p_user_id = auth.uid()
     AND EXISTS (SELECT 1 FROM public.platform_admins a WHERE a.user_id = p_user_id)
$$;

CREATE FUNCTION public.is_user_authorized() RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  user_email TEXT;
  is_active_user BOOLEAN;
BEGIN
  SELECT email INTO user_email
  FROM auth.users
  WHERE id = auth.uid();

  IF user_email IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT is_active INTO is_active_user
  FROM authorized_users
  WHERE email = user_email;

  RETURN COALESCE(is_active_user, FALSE);
END;
$$;

CREATE FUNCTION public.lhr_records_default_organization() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE only_org uuid;
BEGIN
  IF NEW.organization_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT min(o::text)::uuid INTO only_org FROM public.current_user_org_ids() AS o HAVING count(DISTINCT o) = 1;
    NEW.organization_id := only_org;
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION public.link_identity(p_provider text, p_sub text, p_email text, p_email_verified boolean, p_connection text, p_trusted_connections text[]) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  found_user uuid;
  refused text;
  reason text;
BEGIN
  IF p_provider IS NULL OR p_sub IS NULL OR p_sub = '' THEN RETURN NULL; END IF;
  SELECT user_id INTO found_user FROM auth.external_identities WHERE provider = p_provider AND provider_id = p_sub;
  IF found_user IS NOT NULL THEN RETURN found_user; END IF;

  IF NOT coalesce(p_email_verified, false) OR coalesce(p_email, '') = '' THEN
    refused := 'unverified';
  ELSIF coalesce(p_connection, '') = '' OR NOT (p_connection = ANY (coalesce(p_trusted_connections, '{}'::text[]))) THEN
    refused := 'untrusted_connection';
  ELSE
    SELECT id INTO found_user FROM auth.users WHERE lower(email) = lower(p_email) ORDER BY created_at LIMIT 1 FOR UPDATE;
    IF found_user IS NULL THEN refused := 'not_invited'; END IF;
  END IF;

  IF refused IS NOT NULL THEN
    INSERT INTO auth.link_events (provider, provider_id, connection, email, user_id, outcome, reason)
    VALUES (p_provider, p_sub, nullif(p_connection, ''), nullif(p_email, ''), found_user, 'denied', refused);
    RETURN NULL;
  END IF;

  reason := CASE WHEN EXISTS (SELECT 1 FROM auth.external_identities WHERE user_id = found_user) THEN 'additional_login' ELSE 'first_login' END;
  INSERT INTO auth.external_identities (provider, provider_id, user_id) VALUES (p_provider, p_sub, found_user)
  ON CONFLICT (provider, provider_id) DO NOTHING;
  SELECT user_id INTO found_user FROM auth.external_identities WHERE provider = p_provider AND provider_id = p_sub;
  INSERT INTO auth.link_events (provider, provider_id, connection, email, user_id, outcome, reason)
  VALUES (p_provider, p_sub, p_connection, p_email, found_user, 'allowed', reason);
  RETURN found_user;
END;
$$;

CREATE FUNCTION public.log_evaluation_activity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
DECLARE
    activity_desc TEXT;
    activity_type_val VARCHAR(50);
    v_group_id UUID;
    v_org_id UUID;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF TG_TABLE_NAME = 'supplier_evaluation_vendor_selections' THEN
            activity_type_val := 'vendors_selected';
            activity_desc := format('Vendor %s added to evaluation', NEW.vendor_name);
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF TG_TABLE_NAME = 'supplier_evaluation_groups' THEN
            IF OLD.rfq_status != NEW.rfq_status THEN
                activity_type_val := 'rfq_sent';
                activity_desc := format('RFQ status changed from %s to %s', OLD.rfq_status, NEW.rfq_status);
            END IF;
        ELSIF TG_TABLE_NAME = 'supplier_evaluation_rfq_responses' THEN
            IF OLD.response_status != NEW.response_status AND NEW.response_status = 'submitted' THEN
                activity_type_val := 'rfq_response_received';
                activity_desc := 'RFQ response received from vendor';
            END IF;
        END IF;
    END IF;

    IF activity_type_val IS NOT NULL THEN
        v_group_id := CASE
            WHEN TG_TABLE_NAME = 'supplier_evaluation_groups' THEN NEW.id
            WHEN TG_TABLE_NAME = 'supplier_evaluation_vendor_selections' THEN NEW.evaluation_group_id
            WHEN TG_TABLE_NAME = 'supplier_evaluation_rfq_responses' THEN NEW.evaluation_group_id
            ELSE NULL
        END;

        SELECT organization_id INTO v_org_id FROM supplier_evaluation_groups WHERE id = v_group_id;

        INSERT INTO supplier_evaluation_activities (
            evaluation_group_id,
            organization_id,
            activity_type,
            activity_description,
            vendor_id,
            user_id
        ) VALUES (
            v_group_id,
            v_org_id,
            activity_type_val,
            activity_desc,
            CASE
                WHEN TG_TABLE_NAME = 'supplier_evaluation_vendor_selections' THEN NEW.vendor_id
                WHEN TG_TABLE_NAME = 'supplier_evaluation_rfq_responses' THEN
                    (SELECT vendor_id FROM supplier_evaluation_vendor_selections WHERE id = NEW.vendor_selection_id)
                ELSE NULL
            END,
            auth.uid()
        );
    END IF;

    RETURN NEW;
END;
$$;

CREATE FUNCTION public.machine_rate_market_check(p_location text, p_region text DEFAULT NULL::text) RETURNS TABLE(region text, machine_class text, machines integer, calculated_cost numeric, calculated_price numeric, market_low numeric, market_typical numeric, market_high numeric, verdict text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH rated AS (
    SELECT g.region, m.machine_class::text AS machine_class,
           g.machine_rate + coalesce(g.labour_rate, 0) * coalesce(nullif(m.operators, 0), 1) AS cost
      FROM machine_region_rates g
      JOIN mhr_records m ON m.id = g.machine_id
     WHERE m.location = p_location AND (p_region IS NULL OR g.region = p_region)
  ), middle AS (
    SELECT r.region, r.machine_class, count(*)::integer AS machines,
           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY r.cost))::numeric, 2) AS cost
      FROM rated r
     GROUP BY r.region, r.machine_class
  )
  SELECT x.region, x.machine_class, x.machines, x.cost, round(x.cost * (1 + par.market_margin_pct / 100), 2),
         b.rate_low, b.rate_typical, b.rate_high,
         CASE WHEN x.cost * (1 + par.market_margin_pct / 100) > b.rate_high THEN 'above'
              WHEN x.cost * (1 + par.market_margin_pct / 100) < b.rate_low THEN 'below'
              ELSE 'within' END
    FROM middle x
    JOIN machine_rate_market_bands b ON b.location = p_location AND b.machine_class = x.machine_class
    JOIN location_cost_parameters par ON par.location = p_location
   ORDER BY x.region, x.machine_class;
$$;

CREATE FUNCTION public.machine_rate_reference_check(p_location text, p_reference text DEFAULT 'USA'::text, p_region text DEFAULT NULL::text) RETURNS TABLE(region text, process_group text, machine_class text, machines integer, median_ratio numeric, highest_ratio numeric, verdict text)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  WITH pair AS (
    SELECT g.region, coalesce(nullif(m.process_group, ''), m.commodity_code) AS process_group, m.machine_class,
           g.machine_rate / par.base_fx / u.mhr_usd_per_hour AS ratio
      FROM machine_region_rates g
      JOIN mhr_records m ON m.id = g.machine_id AND m.location = p_location AND m.organization_id IS NULL
      JOIN location_cost_parameters par ON par.location = p_location
      JOIN mhr_records u ON u.location = p_reference AND u.organization_id IS NULL
                        AND u.machine_class = m.machine_class AND u.machine_name = m.machine_name AND u.mhr_usd_per_hour > 0
     WHERE p_region IS NULL OR g.region = p_region
  )
  SELECT p.region, p.process_group, p.machine_class, count(*)::integer,
         round((percentile_cont(0.5) WITHIN GROUP (ORDER BY p.ratio))::numeric, 3),
         round(max(p.ratio), 3),
         CASE WHEN percentile_cont(0.5) WITHIN GROUP (ORDER BY p.ratio) > 1 THEN 'above' ELSE 'within' END
    FROM pair p
   GROUP BY p.region, p.process_group, p.machine_class
   ORDER BY p.region, p.process_group, p.machine_class;
$$;

CREATE FUNCTION public.machining_allowance_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is frozen: add a new version instead', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END
$$;

CREATE FUNCTION public.machining_allowance_member_role(p_organization_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  SELECT role FROM public.organization_members
  WHERE organization_id = p_organization_id AND user_id = auth.uid() AND status = 'active'
  ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END LIMIT 1
$$;

CREATE FUNCTION public.machining_allowance_profiles_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an allowance profile is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.organization_id <> OLD.organization_id OR NEW.name <> OLD.name OR NEW.kind <> OLD.kind
     OR NEW.version <> OLD.version OR NEW.basis <> OLD.basis OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'an allowance profile is frozen: only its review can be recorded' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'submitted' THEN
    RAISE EXCEPTION 'an allowance profile is reviewed once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION public.mark_shapeless_bom_lines(p_source_path text) RETURNS integer
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH changed AS (
    UPDATE bom_items
       SET item_type = 'specification', file_3d_path = NULL, thumbnail_url = NULL, updated_at = now()
     WHERE file_3d_path = p_source_path AND item_type = 'child_part' AND parent_item_id IS NOT NULL
    RETURNING 1
  )
  SELECT count(*)::integer FROM changed;
$$;

CREATE FUNCTION public.material_stock_coverage(p_keys text[], p_location text) RETURNS TABLE(reference_material text, priced_forms integer)
    LANGUAGE sql STABLE
    AS $$
  SELECT msp.reference_material, count(*)::int
  FROM material_stock_prices msp
  WHERE msp.location = p_location
    AND msp.reference_material = ANY (p_keys)
  GROUP BY msp.reference_material;
$$;

CREATE TABLE public.bom_items (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    bom_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    part_number character varying(100),
    description text,
    item_type character varying(50) NOT NULL,
    material character varying(100),
    material_grade character varying(100),
    quantity numeric(15,4) DEFAULT 1 NOT NULL,
    annual_volume integer,
    unit character varying(50) DEFAULT 'pcs'::character varying NOT NULL,
    parent_item_id uuid,
    sort_order integer DEFAULT 0,
    file_3d_path text,
    file_2d_path text,
    user_id uuid NOT NULL,
    organization_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    make_buy character varying(10) DEFAULT 'make'::character varying,
    unit_cost numeric(15,2) DEFAULT 0,
    weight numeric(15,4),
    max_length numeric(15,4),
    max_width numeric(15,4),
    max_height numeric(15,4),
    surface_area numeric(15,4),
    geometry_analysis jsonb,
    dfm_analysis jsonb,
    memory_optimization_metrics jsonb,
    manufacturability_score numeric(3,2),
    difficulty_level character varying(20),
    recommended_processes text[],
    cad_analysis_warnings jsonb,
    geometry_hash character varying(64),
    analysis_timestamp timestamp without time zone,
    analysis_version character varying(20),
    optimization_strategy character varying(20),
    lod_levels_available integer,
    cache_key character varying(64),
    level_in_bom integer DEFAULT 0,
    total_cost_inr numeric(20,4) DEFAULT 0,
    drawing_extraction jsonb,
    thumbnail_url text,
    manufacturing_family_override text,
    file_dxf_path text,
    volume numeric(15,2),
    material_source text,
    material_confidence numeric(4,2),
    sheet_thickness_mm numeric(8,3),
    cut_length_mm numeric(10,2),
    bend_count smallint,
    hole_count integer,
    pierce_count integer,
    flat_pattern_area_mm2 numeric(12,2),
    feature_graph jsonb,
    family_classification character varying(50),
    family_confidence numeric(4,3),
    file_step_path text,
    surface_finish_ra numeric(6,2),
    surface_finish_confidence numeric(4,2),
    heat_treatment text,
    coating text,
    coating_confidence numeric(4,2),
    complexity text,
    tightest_tolerance_mm numeric(8,4),
    tolerance_confidence numeric(4,2),
    drawing_intelligence jsonb,
    validation_config jsonb,
    scenario_overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    file_board_path text,
    drawing_reading jsonb,
    blank_model_path text,
    blank_model_name text,
    blank_comparison jsonb,
    blank_compared_at timestamp with time zone,
    instance_placements jsonb,
    CONSTRAINT bom_items_complexity_check CHECK ((complexity = ANY (ARRAY['simple'::text, 'medium'::text, 'complex'::text]))),
    CONSTRAINT bom_items_cost_positive CHECK ((total_cost_inr >= (0)::numeric)),
    CONSTRAINT bom_items_drawing_reading_is_an_object CHECK (((drawing_reading IS NULL) OR (jsonb_typeof(drawing_reading) = 'object'::text))),
    CONSTRAINT bom_items_item_type_check CHECK (((item_type)::text = ANY (ARRAY[('assembly'::character varying)::text, ('sub_assembly'::character varying)::text, ('child_part'::character varying)::text, ('specification'::character varying)::text]))),
    CONSTRAINT bom_items_level_positive CHECK ((level_in_bom >= 0)),
    CONSTRAINT bom_items_make_buy_check CHECK (((make_buy)::text = ANY (ARRAY[('make'::character varying)::text, ('buy'::character varying)::text]))),
    CONSTRAINT bom_items_material_confidence_check CHECK (((material_confidence >= (0)::numeric) AND (material_confidence <= (1)::numeric))),
    CONSTRAINT bom_items_material_source_check CHECK ((material_source = ANY (ARRAY['cad'::text, 'drawing'::text, 'manual'::text, 'estimate'::text]))),
    CONSTRAINT bom_items_unit_check CHECK (((unit)::text = ANY (ARRAY[('pcs'::character varying)::text, ('kg'::character varying)::text, ('lbs'::character varying)::text, ('m'::character varying)::text, ('ft'::character varying)::text, ('liters'::character varying)::text]))),
    CONSTRAINT bom_items_unit_cost_check CHECK ((unit_cost >= (0)::numeric)),
    CONSTRAINT chk_difficulty_level CHECK (((difficulty_level IS NULL) OR ((difficulty_level)::text = ANY (ARRAY[('easy'::character varying)::text, ('medium'::character varying)::text, ('hard'::character varying)::text, ('very_hard'::character varying)::text])))),
    CONSTRAINT chk_manufacturability_score CHECK (((manufacturability_score IS NULL) OR ((manufacturability_score >= 0.00) AND (manufacturability_score <= 1.00)))),
    CONSTRAINT chk_optimization_strategy CHECK (((optimization_strategy IS NULL) OR ((optimization_strategy)::text = ANY (ARRAY[('aggressive'::character varying)::text, ('balanced'::character varying)::text, ('conservative'::character varying)::text, ('custom'::character varying)::text])))),
    CONSTRAINT chk_unit_cost_buy CHECK ((((make_buy)::text = 'buy'::text) OR (unit_cost = (0)::numeric)))
);

CREATE FUNCTION public.merge_scenario_overrides(p_id uuid, p_patch jsonb) RETURNS public.bom_items
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_row bom_items;
  v_key text;
BEGIN
  UPDATE bom_items
  SET scenario_overrides = COALESCE(scenario_overrides, '{}'::jsonb) || p_patch,
      updated_at = now()
  WHERE id = p_id
  RETURNING * INTO v_row;

  IF v_row IS NULL THEN
    RAISE EXCEPTION 'BOM item % not found', p_id;
  END IF;

  FOR v_key IN SELECT jsonb_object_keys(p_patch) LOOP
    IF (p_patch -> v_key) = 'null'::jsonb THEN
      UPDATE bom_items
      SET scenario_overrides = scenario_overrides - v_key
      WHERE id = p_id
      RETURNING * INTO v_row;
    END IF;
  END LOOP;

  RETURN v_row;
END;
$$;

CREATE FUNCTION public.mhr_distinct_category_sources() RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  RETURN (
  SELECT coalesce(jsonb_agg(jsonb_build_object('benchmark_source_key', x.k, 'machine_class', x.c, 'process_group', x.g) ORDER BY x.first_id), '[]'::jsonb)
  FROM (
    SELECT nullif(btrim(split_part(r.benchmark_source_key, ':', 1), E' \t\r\n\f\v'), '') AS k,
           r.machine_class::text AS c,
           coalesce(nullif(r.process_group::text, ''), nullif(r.commodity_code::text, '')) AS g,
           (array_agg(r.id ORDER BY r.id))[1] AS first_id
    FROM public.mhr_records r
    GROUP BY 1, 2, 3
  ) x
  );
END
$$;

CREATE FUNCTION public.mhr_distinct_values(p_column text) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE result jsonb;
BEGIN
  IF p_column IS NULL OR p_column NOT IN ('currency', 'location', 'process_group', 'manufacturer_country', 'wage_grade') THEN
    RAISE EXCEPTION 'mhr_distinct_values: unsupported column %', p_column USING ERRCODE = '22023';
  END IF;
  EXECUTE format('SELECT coalesce(jsonb_agg(v), ''[]''::jsonb) FROM (SELECT DISTINCT %1$I::text AS v FROM public.mhr_records WHERE %1$I IS NOT NULL) d', p_column)
    INTO result;
  RETURN result;
END
$_$;

CREATE FUNCTION public.model_preview_kind(p_path text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $_$
  SELECT CASE lower(substring(p_path from '\.([A-Za-z0-9]+)$'))
    WHEN 'step' THEN 'cad' WHEN 'stp' THEN 'cad' WHEN 'iges' THEN 'cad' WHEN 'igs' THEN 'cad'
    WHEN 'stl' THEN 'mesh' WHEN 'obj' THEN 'mesh'
  END
$_$;

CREATE FUNCTION public.pmi_record_reviews_reviewer_email() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  NEW.reviewer_email := (SELECT lower(u.email) FROM auth.users u WHERE u.id = NEW.reviewer_id);
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.provision_user(p_email text, p_full_name text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  user_id uuid;
BEGIN
  IF p_email IS NULL OR position('@' IN p_email) < 2 THEN RAISE EXCEPTION 'a valid email is required'; END IF;
  SELECT id INTO user_id FROM auth.users WHERE lower(email) = lower(p_email) ORDER BY created_at LIMIT 1;
  IF user_id IS NULL THEN
    INSERT INTO auth.users (email, raw_user_meta_data)
    VALUES (lower(p_email), CASE WHEN p_full_name IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('full_name', p_full_name) END)
    RETURNING id INTO user_id;
  END IF;
  RETURN user_id;
END;
$$;

CREATE FUNCTION public.prune_audit_events() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_days integer := coalesce(nullif(current_setting('app.audit_retention_days', true), '')::integer, 90);
  n bigint;
BEGIN
  PERFORM set_config('app.audit_prune', 'on', true);
  DELETE FROM public.audit_events WHERE at < now() - make_interval(days => v_days);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.audit_prune', 'off', true);
  RETURN n;
END;
$$;

CREATE FUNCTION public.prune_old_rows() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  removed jsonb := '{}'::jsonb;
  n bigint;
BEGIN
  BEGIN
    DELETE FROM fx_rate_snapshots
    WHERE created_at < now() - interval '90 days'
      AND id NOT IN (SELECT DISTINCT ON (provider, base_currency, quote_currency) id
                     FROM fx_rate_snapshots ORDER BY provider, base_currency, quote_currency, rate_date DESC);
    GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('fx_rate_snapshots', n);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'prune fx_rate_snapshots: %', SQLERRM; END;

  BEGIN
    DELETE FROM cad_uploads WHERE status = 'failed' AND coalesce(finished_at, created_at) < now() - interval '30 days';
    GET DIAGNOSTICS n = ROW_COUNT; removed := removed || jsonb_build_object('cad_uploads', n);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'prune cad_uploads: %', SQLERRM; END;

  RETURN removed;
END;
$$;

CREATE FUNCTION public.raw_materials_set_material_class() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.material_class := (SELECT c.material_class FROM public.material_type_classes c WHERE c.material_type = NEW.material_type);
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.record_audit_event(p_org uuid, p_actor uuid, p_actor_kind text, p_action text, p_target_type text, p_target_id text, p_outcome text, p_ip inet, p_request_id text, p_meta jsonb) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_id bigint;
BEGIN
  INSERT INTO public.audit_events (org_id, actor_id, actor_kind, action, target_type, target_id, outcome, ip, request_id, meta)
  VALUES (p_org, p_actor, p_actor_kind, p_action, p_target_type, p_target_id, coalesce(p_outcome, 'ok'), p_ip, p_request_id, coalesce(p_meta, '{}'::jsonb))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.reference_data_snapshots_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'a reference data snapshot is immutable (content-addressed by its fingerprint)' USING ERRCODE = 'check_violation';
END
$$;

CREATE FUNCTION public.refresh_performance_views() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY vendor_performance_summary;
    REFRESH MATERIALIZED VIEW CONCURRENTLY project_cost_summary;
END;
$$;

CREATE FUNCTION public.refresh_production_views() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    start_time TIMESTAMP;
    end_time TIMESTAMP;
BEGIN
    start_time := NOW();
    REFRESH MATERIALIZED VIEW vendor_performance_summary;
    REFRESH MATERIALIZED VIEW project_cost_summary;

    end_time := NOW();
    RAISE NOTICE 'Materialized views refreshed in % seconds',
        EXTRACT(EPOCH FROM (end_time - start_time));
END;
$$;

CREATE FUNCTION public.release_rfq_emails(p_organization_id uuid, p_count integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.organization_members m
        WHERE m.organization_id = p_organization_id AND m.user_id = auth.uid() AND m.status = 'active'
     ) THEN
    RAISE EXCEPTION 'not a member of this organization' USING ERRCODE = '42501';
  END IF;
  UPDATE public.rfq_email_quota SET sent = greatest(sent - greatest(coalesce(p_count, 0), 0), 0)
   WHERE organization_id = p_organization_id AND day = (now() AT TIME ZONE 'UTC')::date;
END
$$;

CREATE FUNCTION public.remove_organization_member(p_organization_id uuid, p_member_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    DECLARE v_role text; v_user uuid;
    BEGIN
      IF auth.uid() IS NULL OR NOT EXISTS (
           SELECT 1 FROM public.organization_members m
            WHERE m.organization_id = p_organization_id AND m.user_id = auth.uid()
              AND m.status = 'active' AND m.role IN ('owner', 'admin')
         ) THEN
        RAISE EXCEPTION 'not an owner or admin of this organization' USING ERRCODE = '42501';
      END IF;
      SELECT m.role, m.user_id INTO v_role, v_user FROM public.organization_members m
       WHERE m.id = p_member_id AND m.organization_id = p_organization_id
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
      END IF;
      IF v_role = 'owner' THEN
        RAISE EXCEPTION 'the owner cannot be removed' USING ERRCODE = '42501';
      END IF;
      DELETE FROM public.organization_members WHERE id = p_member_id AND organization_id = p_organization_id;
      IF v_user IS NOT NULL
         AND to_regclass('public.authorized_users') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.organization_members o WHERE o.user_id = v_user AND o.status = 'active')
         AND NOT (to_regclass('public.platform_admins') IS NOT NULL
                  AND EXISTS (SELECT 1 FROM public.platform_admins a WHERE a.user_id = v_user)) THEN
        UPDATE public.authorized_users a SET is_active = false
          FROM auth.users u
         WHERE u.id = v_user AND lower(a.email) = lower(u.email) AND a.is_active;
      END IF;
    END
    $$;

CREATE FUNCTION public.reorder_bom_items(p_items jsonb) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  wanted integer;
  placed integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'reorder_bom_items: a list of items is required' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) e
    WHERE jsonb_typeof(e) <> 'object'
       OR jsonb_typeof(e->'id') IS DISTINCT FROM 'string'
       OR (e->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(e->'sort_order') IS DISTINCT FROM 'number'
       OR (e->>'sort_order') !~ '^[0-9]{1,9}$'
  ) THEN
    RAISE EXCEPTION 'reorder_bom_items: every item needs an id and a place that is a whole number from 0' USING ERRCODE = '22023';
  END IF;
  SELECT count(*), count(DISTINCT e->>'id') INTO wanted, placed FROM jsonb_array_elements(p_items) e;
  IF placed <> wanted THEN
    RAISE EXCEPTION 'reorder_bom_items: an item is listed twice' USING ERRCODE = '22023';
  END IF;

  UPDATE public.bom_items b
     SET sort_order = (e->>'sort_order')::integer
    FROM jsonb_array_elements(p_items) e
   WHERE b.id = (e->>'id')::uuid;
  GET DIAGNOSTICS placed = ROW_COUNT;

  IF placed <> wanted THEN
    RAISE EXCEPTION 'reorder_bom_items: % of % items were not found', wanted - placed, wanted USING ERRCODE = 'P0002';
  END IF;
  RETURN placed;
END
$_$;

CREATE FUNCTION public.replace_active_process_cost_records(p_bom_item_id uuid, p_rows jsonb) RETURNS integer
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_inserted integer;
BEGIN
  IF p_bom_item_id IS NULL THEN
    RAISE EXCEPTION 'replace_active_process_cost_records: bom item id is required';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'replace_active_process_cost_records: rows must be a json array, got %',
      COALESCE(jsonb_typeof(p_rows), 'null');
  END IF;

  IF jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'replace_active_process_cost_records: refusing to replace with an empty generation';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_bom_item_id::text, 0));

  DELETE FROM process_cost_records
   WHERE bom_item_id = p_bom_item_id
     AND is_active = true;

  INSERT INTO process_cost_records (
    bom_item_id, organization_id, user_id, op_nbr, operation, process_group, process_route,
    location, machine_class, machine_name, mhr_id, benchmark_mhr_id,
    machine_rate, labor_rate, lhr_id, direct_rate,
    setup_manning, setup_time, batch_size, heads, cycle_time,
    parts_per_cycle, scrap, currency, is_active, notes,
    setup_cost_per_part, total_cycle_cost_per_part, total_cost_per_part,
    cost_currency_basis, cost_currency_local, cost_fx_rate_from_local,
    line_hourly_rate, line_labour_rate, engine_version, setup_time_source,
    charge_basis, machine_cost_per_part, labor_cost_per_part, calculation_breakdown, other_cost_per_part, cycle_phases,
    calculator_id, calculator_version, calculator_run
  )
  SELECT
    p_bom_item_id, (SELECT b.organization_id FROM bom_items b WHERE b.id = p_bom_item_id), r.user_id, r.op_nbr, r.operation, r.process_group, r.process_route,
    r.location, r.machine_class, r.machine_name, r.mhr_id, r.benchmark_mhr_id,
    r.machine_rate, r.labor_rate, r.lhr_id, r.direct_rate,
    r.setup_manning, r.setup_time, r.batch_size, r.heads, r.cycle_time,
    r.parts_per_cycle, r.scrap, r.currency, true, r.notes,
    r.setup_cost_per_part, r.total_cycle_cost_per_part, r.total_cost_per_part,
    COALESCE(r.cost_currency_basis, 'legacy_unverified'),
    r.cost_currency_local, r.cost_fx_rate_from_local,
    r.line_hourly_rate, r.line_labour_rate, r.engine_version, r.setup_time_source,
    COALESCE(r.charge_basis, 'time'), r.machine_cost_per_part, r.labor_cost_per_part, r.calculation_breakdown, r.other_cost_per_part, r.cycle_phases,
    r.calculator_id, r.calculator_version, r.calculator_run
  FROM jsonb_to_recordset(p_rows) AS r(
    user_id                  uuid,
    op_nbr                   integer,
    operation                varchar,
    process_group            varchar,
    process_route            varchar,
    location                 text,
    machine_class            varchar,
    machine_name             varchar,
    mhr_id                   uuid,
    benchmark_mhr_id         text,
    machine_rate             numeric,
    labor_rate               numeric,
    lhr_id                   uuid,
    direct_rate              numeric,
    setup_manning            numeric,
    setup_time               numeric,
    batch_size               numeric,
    heads                    numeric,
    cycle_time               numeric,
    parts_per_cycle          numeric,
    scrap                    numeric,
    currency                 varchar,
    notes                    text,
    setup_cost_per_part      numeric,
    total_cycle_cost_per_part numeric,
    total_cost_per_part      numeric,
    cost_currency_basis      text,
    cost_currency_local      varchar,
    cost_fx_rate_from_local  numeric,
    line_hourly_rate         numeric,
    line_labour_rate         numeric,
    engine_version           text,
    setup_time_source        text,
    charge_basis             text,
    machine_cost_per_part    numeric,
    labor_cost_per_part      numeric,
    calculation_breakdown    jsonb,
    other_cost_per_part      numeric,
    cycle_phases             jsonb,
    calculator_id            uuid,
    calculator_version       integer,
    calculator_run           jsonb
  );

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted <> jsonb_array_length(p_rows) THEN
    RAISE EXCEPTION 'replace_active_process_cost_records: expected % rows, inserted %',
      jsonb_array_length(p_rows), v_inserted;
  END IF;

  RETURN v_inserted;
END;
$$;

CREATE TABLE public.calculator_fields (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    calculator_id uuid NOT NULL,
    field_name character varying(255) NOT NULL,
    display_label character varying(255) NOT NULL,
    field_type character varying(50) NOT NULL,
    data_source character varying(50),
    source_table character varying(255),
    source_field character varying(255),
    lookup_config jsonb DEFAULT '{}'::jsonb,
    default_value text,
    unit character varying(50),
    min_value numeric,
    max_value numeric,
    is_required boolean DEFAULT false,
    validation_rules jsonb DEFAULT '{}'::jsonb,
    input_config jsonb DEFAULT '{}'::jsonb,
    display_order integer DEFAULT 0,
    field_group character varying(255),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT valid_data_source CHECK (((data_source IS NULL) OR ((data_source)::text = ANY (ARRAY[('lhr'::character varying)::text, ('mhr'::character varying)::text, ('raw_materials'::character varying)::text, ('processes'::character varying)::text, ('manual'::character varying)::text, ('sheet_metal_lookup'::character varying)::text, ('machining_lookup'::character varying)::text, ('casting_lookup'::character varying)::text])))),
    CONSTRAINT valid_field_type CHECK (((field_type)::text = ANY (ARRAY[('number'::character varying)::text, ('text'::character varying)::text, ('select'::character varying)::text, ('database_lookup'::character varying)::text, ('calculated'::character varying)::text, ('multi_select'::character varying)::text, ('const'::character varying)::text, ('table_lookup'::character varying)::text])))
);

CREATE FUNCTION public.replace_calculator_fields(p_calculator_id uuid, p_fields jsonb[]) RETURNS SETOF public.calculator_fields
    LANGUAGE plpgsql
    AS $$
  BEGIN
    DELETE FROM calculator_fields WHERE calculator_id = p_calculator_id;

    IF array_length(p_fields, 1) > 0 THEN
      RETURN QUERY
      INSERT INTO calculator_fields (
        calculator_id, field_name, display_label, field_type, data_source,
        source_table, source_field, lookup_config, default_value, unit,
        min_value, max_value, is_required, validation_rules, input_config,
        display_order, field_group
      )
      SELECT
        (field_data->>'calculator_id')::UUID,
        field_data->>'field_name',
        field_data->>'display_label',
        field_data->>'field_type',
        field_data->>'data_source',
        field_data->>'source_table',
        field_data->>'source_field',
        COALESCE(field_data->'lookup_config', '{}'::JSONB),
        field_data->>'default_value',
        field_data->>'unit',
        CASE WHEN field_data->>'min_value' IS NOT NULL AND field_data->>'min_value' != ''
             THEN (field_data->>'min_value')::NUMERIC ELSE NULL END,
        CASE WHEN field_data->>'max_value' IS NOT NULL AND field_data->>'max_value' != ''
             THEN (field_data->>'max_value')::NUMERIC ELSE NULL END,
        COALESCE((field_data->>'is_required')::BOOLEAN, false),
        COALESCE(field_data->'validation_rules', '{}'::JSONB),
        COALESCE(field_data->'input_config', '{}'::JSONB),
        COALESCE((field_data->>'display_order')::INTEGER, 0),
        field_data->>'field_group'
      FROM unnest(p_fields) AS field_data
      RETURNING *;
    END IF;
  END;
  $$;

CREATE TABLE public.calculator_formulas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    calculator_id uuid NOT NULL,
    formula_name character varying(255) NOT NULL,
    display_label character varying(255) NOT NULL,
    description text,
    formula_type character varying(50) DEFAULT 'expression'::character varying,
    formula_expression text NOT NULL,
    visual_formula jsonb DEFAULT '{}'::jsonb,
    depends_on_fields text[] DEFAULT '{}'::text[],
    depends_on_formulas text[] DEFAULT '{}'::text[],
    output_unit character varying(50),
    decimal_places integer DEFAULT 2,
    display_format character varying(50) DEFAULT 'number'::character varying,
    execution_order integer DEFAULT 0,
    display_in_results boolean DEFAULT true,
    is_primary_result boolean DEFAULT false,
    result_group character varying(255),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT valid_display_format CHECK (((display_format)::text = ANY (ARRAY[('number'::character varying)::text, ('currency'::character varying)::text, ('percentage'::character varying)::text]))),
    CONSTRAINT valid_formula_type CHECK (((formula_type)::text = ANY (ARRAY[('expression'::character varying)::text, ('multi_step'::character varying)::text, ('conditional'::character varying)::text])))
);

CREATE FUNCTION public.replace_calculator_formulas(p_calculator_id uuid, p_formulas jsonb[]) RETURNS SETOF public.calculator_formulas
    LANGUAGE plpgsql
    AS $$
  BEGIN
    DELETE FROM calculator_formulas WHERE calculator_id = p_calculator_id;

    IF array_length(p_formulas, 1) > 0 THEN
      RETURN QUERY
      INSERT INTO calculator_formulas (
        calculator_id, formula_name, display_label, description, formula_type,
        formula_expression, visual_formula, depends_on_fields, depends_on_formulas,
        output_unit, decimal_places, display_format, execution_order,
        display_in_results, is_primary_result, result_group
      )
      SELECT
        (formula_data->>'calculator_id')::UUID,
        formula_data->>'formula_name',
        formula_data->>'display_label',
        formula_data->>'description',
        COALESCE(formula_data->>'formula_type', 'expression'),
        formula_data->>'formula_expression',
        COALESCE(formula_data->'visual_formula', '{}'::JSONB),
        COALESCE(
          CASE WHEN formula_data->'depends_on_fields' IS NOT NULL
               THEN ARRAY(SELECT jsonb_array_elements_text(formula_data->'depends_on_fields'))
               ELSE ARRAY[]::TEXT[] END
        ),
        COALESCE(
          CASE WHEN formula_data->'depends_on_formulas' IS NOT NULL
               THEN ARRAY(SELECT jsonb_array_elements_text(formula_data->'depends_on_formulas'))
               ELSE ARRAY[]::TEXT[] END
        ),
        formula_data->>'output_unit',
        COALESCE((formula_data->>'decimal_places')::INTEGER, 2),
        COALESCE(formula_data->>'display_format', 'number'),
        COALESCE((formula_data->>'execution_order')::INTEGER, 0),
        COALESCE((formula_data->>'display_in_results')::BOOLEAN, true),
        COALESCE((formula_data->>'is_primary_result')::BOOLEAN, false),
        formula_data->>'result_group'
      FROM unnest(p_formulas) AS formula_data
      RETURNING *;
    END IF;
  END;
  $$;

CREATE FUNCTION public.request_model_preview(p_path text, p_organization_id uuid, p_retry boolean DEFAULT false) RETURNS SETOF public.model_previews
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  found_row public.model_previews;
BEGIN
  SELECT * INTO found_row FROM model_previews WHERE source_path = p_path FOR UPDATE;
  IF NOT FOUND THEN
    SELECT * INTO found_row FROM model_previews WHERE mesh_path = p_path ORDER BY created_at LIMIT 1 FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    IF model_preview_kind(p_path) IS NULL THEN
      RETURN;
    END IF;
    INSERT INTO model_previews (source_path, organization_id, kind, requested_at)
    VALUES (p_path, p_organization_id, model_preview_kind(p_path), now())
    ON CONFLICT (source_path) DO UPDATE SET requested_at = now()
    RETURNING * INTO found_row;
    RETURN NEXT found_row;
    RETURN;
  END IF;

  IF found_row.status = 'queued' THEN
    UPDATE model_previews SET requested_at = now(), run_after = least(run_after, now() + interval '5 seconds')
     WHERE source_path = found_row.source_path RETURNING * INTO found_row;
  ELSIF found_row.status = 'failed'
    AND (p_retry OR (found_row.error_code = 'service_unavailable' AND found_row.finished_at < now() - interval '5 minutes')) THEN
    UPDATE model_previews
       SET status = 'queued', attempts = 0, run_after = now(), requested_at = now(), error_code = NULL, error_detail = NULL, finished_at = NULL
     WHERE source_path = found_row.source_path RETURNING * INTO found_row;
  END IF;
  RETURN NEXT found_row;
END;
$$;

CREATE FUNCTION public.reserve_rfq_emails(p_organization_id uuid, p_count integer, p_limit integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE v_today date := (now() AT TIME ZONE 'UTC')::date; v_sent integer;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.organization_members m
        WHERE m.organization_id = p_organization_id AND m.user_id = auth.uid() AND m.status = 'active'
     ) THEN
    RAISE EXCEPTION 'not a member of this organization' USING ERRCODE = '42501';
  END IF;
  IF p_count IS NULL OR p_count < 1 OR p_limit IS NULL OR p_limit < 1 THEN
    RAISE EXCEPTION 'count and limit must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_count > p_limit THEN RETURN false; END IF;
  DELETE FROM public.rfq_email_quota WHERE day < v_today - 7;
  INSERT INTO public.rfq_email_quota AS q (organization_id, day, sent) VALUES (p_organization_id, v_today, p_count)
  ON CONFLICT (organization_id, day) DO UPDATE SET sent = q.sent + p_count WHERE q.sent + p_count <= p_limit
  RETURNING q.sent INTO v_sent;
  RETURN v_sent IS NOT NULL;
END
$$;

CREATE FUNCTION public.sand_cost_snapshots_frozen() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.bom_item_id <> OLD.bom_item_id OR NEW.organization_id <> OLD.organization_id
     OR NEW.label <> OLD.label OR NEW.summary <> OLD.summary OR NEW.context <> OLD.context
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a cost snapshot is frozen: only its review can be recorded' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'submitted' THEN
    RAISE EXCEPTION 'a cost snapshot is reviewed once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION public.save_raw_material_editor(p_material_id uuid, p_core jsonb, p_properties jsonb, p_stock_prices jsonb) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
  r jsonb;
  v_rows int;
  v_reference text;
BEGIN
  UPDATE raw_materials SET
    material_group       = p_core->>'materialGroup',
    grade                = p_core->>'material',
    description          = NULLIF(p_core->>'grade', ''),
    material_type        = NULLIF(p_core->>'materialType', ''),
    material_description = NULLIF(p_core->>'materialDescription', ''),
    cost_usa             = NULLIF(p_core->>'costUsa', '')::numeric
  WHERE id = p_material_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'raw material % not found', p_material_id USING ERRCODE = 'P0002';
  END IF;

  FOR r IN SELECT * FROM jsonb_array_elements(p_properties) LOOP
    UPDATE raw_material_properties SET
      value_num      = NULLIF(r->>'valueNum', '')::numeric,
      value_text     = NULLIF(r->>'valueText', ''),
      source_version = 'entered in the app'
    WHERE raw_material_id = p_material_id
      AND property_key = r->>'propertyKey';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'material % has no property %', p_material_id, r->>'propertyKey' USING ERRCODE = 'P0002';
    END IF;
  END LOOP;
  SELECT COALESCE(NULLIF(name, ''), grade) INTO v_reference
  FROM raw_materials WHERE id = p_material_id;

  FOR r IN SELECT * FROM jsonb_array_elements(p_stock_prices) LOOP
    INSERT INTO material_stock_prices
      (reference_material, stock_form, location, price_per_kg, currency_code, source, updated_at)
    VALUES
      (v_reference, r->>'stockForm', r->>'location', (r->>'pricePerKg')::numeric, 'USD', 'entered in the app', now())
    ON CONFLICT (reference_material, stock_form, location) DO UPDATE SET
      price_per_kg  = EXCLUDED.price_per_kg,
      currency_code = EXCLUDED.currency_code,
      source        = EXCLUDED.source,
      updated_at    = EXCLUDED.updated_at;
  END LOOP;
END;
$$;

CREATE FUNCTION public.send_rfq(p_rfq_id uuid, p_user_id uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM public.rfq_records rr
           WHERE rr.id = p_rfq_id
             AND (rr.organization_id IN (SELECT public.current_user_org_ids()) OR coalesce(auth.role(), '') = 'service_role')
        ) THEN
          RAISE EXCEPTION 'RFQ not found or unauthorized' USING ERRCODE = '42501';
        END IF;
        IF EXISTS (SELECT 1 FROM public.rfq_records WHERE id = p_rfq_id AND status != 'draft') THEN
          RAISE EXCEPTION 'RFQ already sent';
        END IF;
        UPDATE public.rfq_records SET status = 'sent', sent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = p_rfq_id;
      END
      $$;

CREATE TABLE public.exchange_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    from_currency character varying(3) NOT NULL,
    to_currency character varying(3) NOT NULL,
    rate numeric(12,6) NOT NULL,
    rate_type character varying(20) DEFAULT 'budget'::character varying NOT NULL,
    effective_date date NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    set_by uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    currency_name text,
    source_active boolean,
    source_modified_by text,
    source_modified_at timestamp without time zone,
    CONSTRAINT exchange_rates_rate_check CHECK ((rate > (0)::numeric))
);

CREATE FUNCTION public.set_budget_exchange_rate(p_currency text, p_rate numeric, p_set_by uuid, p_reason text) RETURNS public.exchange_rates
    LANGUAGE plpgsql
    AS $$
DECLARE
  cur public.exchange_rates;
  next_row public.exchange_rates;
BEGIN
  IF p_rate IS NULL OR p_rate <= 0 THEN
    RAISE EXCEPTION 'exchange rate must be a positive number';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'a reason is required to change an exchange rate';
  END IF;

  SELECT * INTO cur FROM public.exchange_rates
  WHERE from_currency = 'USD' AND to_currency = upper(p_currency) AND is_active
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no active USD exchange rate for %', upper(p_currency);
  END IF;

  UPDATE public.exchange_rates SET is_active = false, updated_at = now() WHERE id = cur.id;

  INSERT INTO public.exchange_rates
    (from_currency, to_currency, rate, rate_type, effective_date, is_active, set_by, notes,
     currency_name, source_active, source_modified_by, source_modified_at)
  VALUES
    ('USD', cur.to_currency, p_rate, 'budget', current_date, true, p_set_by, btrim(p_reason),
     cur.currency_name, cur.source_active, cur.source_modified_by, cur.source_modified_at)
  RETURNING * INTO next_row;

  RETURN next_row;
END
$$;

CREATE TABLE public.factory_quote_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    location text NOT NULL,
    material_overhead_pct numeric(6,3) NOT NULL,
    process_overhead_pct numeric(6,3) NOT NULL,
    rejection_pct numeric(6,3) NOT NULL,
    sga_pct numeric(6,3) NOT NULL,
    profit_pct numeric(6,3) NOT NULL,
    packing_pct numeric(6,3) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    set_by uuid,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT factory_quote_rates_location_check CHECK (((btrim(location) <> ''::text) AND (char_length(location) <= 60))),
    CONSTRAINT factory_quote_rates_material_overhead_pct_check CHECK (((material_overhead_pct >= (0)::numeric) AND (material_overhead_pct <= (100)::numeric))),
    CONSTRAINT factory_quote_rates_packing_pct_check CHECK (((packing_pct >= (0)::numeric) AND (packing_pct <= (100)::numeric))),
    CONSTRAINT factory_quote_rates_process_overhead_pct_check CHECK (((process_overhead_pct >= (0)::numeric) AND (process_overhead_pct <= (100)::numeric))),
    CONSTRAINT factory_quote_rates_profit_pct_check CHECK (((profit_pct >= (0)::numeric) AND (profit_pct <= (100)::numeric))),
    CONSTRAINT factory_quote_rates_reason_check CHECK ((btrim(reason) <> ''::text)),
    CONSTRAINT factory_quote_rates_rejection_pct_check CHECK (((rejection_pct >= (0)::numeric) AND (rejection_pct <= (100)::numeric))),
    CONSTRAINT factory_quote_rates_sga_pct_check CHECK (((sga_pct >= (0)::numeric) AND (sga_pct <= (100)::numeric)))
);

CREATE FUNCTION public.set_factory_quote_rates(p_organization_id uuid, p_location text, p_material_overhead_pct numeric, p_process_overhead_pct numeric, p_rejection_pct numeric, p_sga_pct numeric, p_profit_pct numeric, p_packing_pct numeric, p_reason text) RETURNS public.factory_quote_rates
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_location text := btrim(coalesce(p_location, ''));
  v_pct numeric;
  next_row public.factory_quote_rates;
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL
     OR p_organization_id NOT IN (SELECT public.current_user_admin_org_ids()) THEN
    RAISE EXCEPTION 'not an admin of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  FOREACH v_pct IN ARRAY ARRAY[p_material_overhead_pct, p_process_overhead_pct, p_rejection_pct, p_sga_pct, p_profit_pct, p_packing_pct] LOOP
    IF v_pct IS NULL OR v_pct < 0 OR v_pct > 100 THEN
      RAISE EXCEPTION 'each quote rate is a percentage from 0 to 100' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'a reason is required to change quote rates' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.factory_quote_rates WHERE organization_id IS NULL AND location = v_location AND is_active) THEN
    RAISE EXCEPTION 'no default quote rates for factory %', v_location USING ERRCODE = '22023';
  END IF;

  UPDATE public.factory_quote_rates SET is_active = false, updated_at = now()
   WHERE organization_id = p_organization_id AND location = v_location AND is_active;

  INSERT INTO public.factory_quote_rates
    (organization_id, location, material_overhead_pct, process_overhead_pct, rejection_pct, sga_pct, profit_pct, packing_pct, is_active, set_by, reason)
  VALUES
    (p_organization_id, v_location, p_material_overhead_pct, p_process_overhead_pct, p_rejection_pct, p_sga_pct, p_profit_pct, p_packing_pct, true, auth.uid(), btrim(p_reason))
  RETURNING * INTO next_row;
  RETURN next_row;
END
$$;

CREATE FUNCTION public.set_organization_exchange_rate(p_organization_id uuid, p_currency text, p_rate numeric, p_reason text) RETURNS public.organization_exchange_rates
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  code text := upper(btrim(coalesce(p_currency, '')));
  next_row public.organization_exchange_rates;
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL
     OR p_organization_id NOT IN (SELECT public.current_user_admin_org_ids()) THEN
    RAISE EXCEPTION 'not an admin of organization %', p_organization_id USING ERRCODE = '42501';
  END IF;
  IF p_rate IS NULL OR p_rate <= 0 THEN
    RAISE EXCEPTION 'exchange rate must be a positive number' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'a reason is required to change an exchange rate' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.exchange_rates WHERE from_currency = 'USD' AND to_currency = code AND is_active) THEN
    RAISE EXCEPTION 'no active USD exchange rate for %', code USING ERRCODE = '22023';
  END IF;

  UPDATE public.organization_exchange_rates SET is_active = false, updated_at = now()
   WHERE organization_id = p_organization_id AND currency = code AND is_active;

  INSERT INTO public.organization_exchange_rates (organization_id, currency, rate, is_active, set_by, reason)
  VALUES (p_organization_id, code, p_rate, true, auth.uid(), btrim(p_reason))
  RETURNING * INTO next_row;
  RETURN next_row;
END
$$;

CREATE FUNCTION public.store_supplier_rankings(p_nomination_evaluation_id uuid) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_rankings JSON;
  v_row JSON;
BEGIN
  v_rankings := calculate_supplier_rankings(p_nomination_evaluation_id);

  FOR v_row IN SELECT * FROM json_array_elements(v_rankings)
  LOOP
    INSERT INTO supplier_ranking_calculations (
      nomination_evaluation_id, vendor_id,
      net_price_unit, development_cost, lead_time_days,
      cost_rank, development_cost_rank, lead_time_rank,
      total_score, overall_rank, calculated_at
    ) VALUES (
      p_nomination_evaluation_id,
      (v_row->>'vendorId')::UUID,
      (v_row->>'netPriceUnit')::DECIMAL,
      (v_row->>'developmentCost')::DECIMAL,
      (v_row->>'leadTimeDays')::INTEGER,
      (v_row->>'costRank')::INTEGER,
      (v_row->>'developmentCostRank')::INTEGER,
      (v_row->>'leadTimeRank')::INTEGER,
      (v_row->>'totalScore')::DECIMAL,
      (v_row->>'overallRank')::INTEGER,
      NOW()
    )
    ON CONFLICT (nomination_evaluation_id, vendor_id) DO UPDATE SET
      net_price_unit = EXCLUDED.net_price_unit,
      development_cost = EXCLUDED.development_cost,
      lead_time_days = EXCLUDED.lead_time_days,
      cost_rank = EXCLUDED.cost_rank,
      development_cost_rank = EXCLUDED.development_cost_rank,
      lead_time_rank = EXCLUDED.lead_time_rank,
      total_score = EXCLUDED.total_score,
      overall_rank = EXCLUDED.overall_rank,
      calculated_at = NOW();
  END LOOP;

  RETURN TRUE;
END;
$$;

CREATE FUNCTION public.sync_child_part_cost_to_bom_item() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    INSERT INTO bom_item_costs (
        bom_item_id,
        user_id,
        raw_material_cost,
        own_cost,
        total_cost,
        unit_cost,
        is_stale,
        last_calculated_at
    )
    VALUES (
        NEW.bom_item_id,
        NEW.user_id,
        COALESCE(NEW.total_cost_per_part, 0),
        COALESCE(NEW.total_cost_per_part, 0),
        COALESCE(NEW.total_cost_per_part, 0),
        COALESCE(NEW.total_cost_per_part, 0),
        false,
        NOW()
    )
    ON CONFLICT (bom_item_id, user_id)
    DO UPDATE SET
        raw_material_cost = COALESCE(NEW.total_cost_per_part, 0),
        own_cost = bom_item_costs.process_cost + COALESCE(NEW.total_cost_per_part, 0),
        total_cost = bom_item_costs.process_cost + COALESCE(NEW.total_cost_per_part, 0) + bom_item_costs.direct_children_cost,
        unit_cost = bom_item_costs.process_cost + COALESCE(NEW.total_cost_per_part, 0) + bom_item_costs.direct_children_cost,
        is_stale = false,
        last_calculated_at = NOW(),
        updated_at = NOW();

    RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_machining_mhr_canonical_process_id() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.process_group = 'Machining'
     AND NEW.canonical_process_id IS NULL
     AND NEW.benchmark_source_key IS NOT NULL THEN
    UPDATE mhr_records
    SET canonical_process_id = pt.id
    FROM process_taxonomy pt
    WHERE mhr_records.id = NEW.id
      AND pt.process_group = 'Machining'
      AND pt.process_name = split_part(NEW.benchmark_source_key, ':', 1);
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_model_previews() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  queued integer;
BEGIN
  INSERT INTO model_previews (source_path, organization_id, kind)
  SELECT DISTINCT ON (waiting.file_3d_path) waiting.file_3d_path, waiting.organization_id, model_preview_kind(waiting.file_3d_path)
    FROM (
      SELECT i.file_3d_path, i.organization_id FROM bom_items i
       WHERE model_preview_kind(i.file_3d_path) = 'cad'
      UNION ALL
      SELECT i.file_3d_path, i.organization_id FROM bom_items i
       WHERE i.thumbnail_url IS NULL AND i.file_3d_path IS NOT NULL AND model_preview_kind(i.file_3d_path) = 'mesh'
    ) waiting
   WHERE NOT EXISTS (SELECT 1 FROM model_previews p WHERE p.source_path = waiting.file_3d_path)
     AND NOT EXISTS (SELECT 1 FROM model_previews p WHERE p.mesh_path = waiting.file_3d_path)
   ORDER BY waiting.file_3d_path
  ON CONFLICT (source_path) DO NOTHING;
  GET DIAGNOSTICS queued = ROW_COUNT;
  UPDATE bom_items i
     SET file_3d_path = p.mesh_path,
         file_step_path = p.source_path,
         thumbnail_url = coalesce(p.thumbnail, i.thumbnail_url)
    FROM model_previews p
   WHERE model_preview_kind(i.file_3d_path) = 'cad'
     AND p.source_path = i.file_3d_path
     AND p.status = 'ready'
     AND p.mesh_path <> p.source_path;
  UPDATE bom_items i
     SET thumbnail_url = p.thumbnail
    FROM model_previews p
   WHERE i.thumbnail_url IS NULL
     AND i.file_3d_path IS NOT NULL
     AND p.mesh_path = i.file_3d_path
     AND p.status = 'ready'
     AND p.thumbnail IS NOT NULL;
  UPDATE model_previews
     SET status = 'queued', attempts = 0, run_after = now(), error_code = NULL, error_detail = NULL, finished_at = NULL
   WHERE status = 'failed'
     AND error_code = 'service_unavailable'
     AND finished_at < now() - interval '6 hours';

  RETURN queued;
END;
$$;

CREATE FUNCTION public.sync_packaging_logistics_cost_to_bom_item() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO bom_item_costs (bom_item_id, user_id, is_stale, updated_at)
  VALUES (NEW.bom_item_id, NEW.user_id, true, NOW())
  ON CONFLICT (bom_item_id, user_id)
  DO UPDATE SET is_stale = true, updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_process_cost_to_bom_item() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO bom_item_costs (bom_item_id, user_id, is_stale, updated_at)
  VALUES (NEW.bom_item_id, NEW.user_id, true, NOW())
  ON CONFLICT (bom_item_id, user_id)
  DO UPDATE SET is_stale = true, updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_process_taxonomy_machine_class() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.is_active AND NEW.machine_class IS NOT NULL AND NEW.canonical_process_id IS NOT NULL THEN
    UPDATE process_taxonomy
    SET machine_class = NEW.machine_class
    WHERE id = NEW.canonical_process_id
      AND machine_class IS DISTINCT FROM NEW.machine_class;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_procured_parts_cost_to_bom_item() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO bom_item_costs (bom_item_id, user_id, is_stale, updated_at)
  VALUES (NEW.bom_item_id, NEW.user_id, true, NOW())
  ON CONFLICT (bom_item_id, user_id)
  DO UPDATE SET is_stale = true, updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_raw_material_cost_to_bom_item() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_aggregated_cost DECIMAL(15, 4);
BEGIN
    SELECT COALESCE(SUM(total_cost), 0)
    INTO v_aggregated_cost
    FROM raw_material_cost_records
    WHERE bom_item_id = NEW.bom_item_id
      AND user_id = NEW.user_id
      AND is_active = true;
    INSERT INTO bom_item_costs (
        bom_item_id,
        user_id,
        raw_material_cost,
        own_cost,
        total_cost,
        unit_cost
    )
    VALUES (
        NEW.bom_item_id,
        NEW.user_id,
        v_aggregated_cost,
        v_aggregated_cost,
        v_aggregated_cost,
        v_aggregated_cost
    )
    ON CONFLICT (bom_item_id, user_id)
    DO UPDATE SET
        raw_material_cost = v_aggregated_cost,
        own_cost = (
            v_aggregated_cost +
            bom_item_costs.process_cost +
            bom_item_costs.packaging_logistics_cost +
            bom_item_costs.procured_parts_cost
        ),
        total_cost = (
            v_aggregated_cost +
            bom_item_costs.process_cost +
            bom_item_costs.packaging_logistics_cost +
            bom_item_costs.procured_parts_cost +
            bom_item_costs.direct_children_cost
        ),
        unit_cost = (
            v_aggregated_cost +
            bom_item_costs.process_cost +
            bom_item_costs.packaging_logistics_cost +
            bom_item_costs.procured_parts_cost +
            bom_item_costs.direct_children_cost
        ),
        is_stale = false,
        updated_at = NOW();

    RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_vendor_assignment_from_quote() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    UPDATE supplier_nomination_bom_part_vendors
    SET
        quoted_unit_price = qli.unit_price,
        quoted_total_price = qli.total_price,
        quoted_delivery_date = qli.delivery_date,
        quoted_lead_time_days = qli.lead_time_days,
        updated_at = NOW()
    FROM vendor_quote_line_items qli
    WHERE supplier_nomination_bom_part_vendors.selected_quote_line_item_id = qli.id
    AND qli.id = NEW.id;

    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_bom_item_tooling_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_capability_score(p_criteria_id uuid, p_vendor_id uuid, p_score integer) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE capability_vendor_scores
  SET
    score = p_score,
    updated_at = NOW()
  WHERE criteria_id = p_criteria_id
    AND vendor_id = p_vendor_id;
END;
$$;

CREATE FUNCTION public.update_child_part_cost_records_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_cost_competency_analysis(p_nomination_evaluation_id uuid, p_components jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
DECLARE
  c jsonb;
  v jsonb;
  v_analysis_id uuid;
BEGIN
  IF jsonb_typeof(p_components) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'components must be an array' USING ERRCODE = '22023';
  END IF;

  FOR c IN SELECT * FROM jsonb_array_elements(p_components) LOOP
    UPDATE cost_competency_analysis
    SET base_value = CASE WHEN c ? 'baseValue' THEN (c->>'baseValue')::numeric ELSE base_value END,
        base_payment_term = CASE WHEN c ? 'basePaymentTerm' THEN c->>'basePaymentTerm' ELSE base_payment_term END,
        updated_at = now()
    WHERE nomination_evaluation_id = p_nomination_evaluation_id
      AND cost_component = c->>'costComponent'
    RETURNING id INTO v_analysis_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'cost component "%" does not exist for this nomination', c->>'costComponent' USING ERRCODE = 'P0002';
    END IF;

    FOR v IN SELECT * FROM jsonb_array_elements(COALESCE(c->'vendorValues', '[]'::jsonb)) LOOP
      UPDATE cost_competency_vendor_values
      SET numeric_value = CASE WHEN v ? 'numericValue' THEN (v->>'numericValue')::numeric ELSE numeric_value END,
          text_value = CASE WHEN v ? 'textValue' THEN v->>'textValue' ELSE text_value END,
          updated_at = now()
      WHERE cost_analysis_id = v_analysis_id
        AND vendor_id = (v->>'vendorId')::uuid;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'vendor % has no value for cost component "%"', v->>'vendorId', c->>'costComponent' USING ERRCODE = 'P0002';
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

CREATE FUNCTION public.update_detailed_inspection_reports_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_evaluation_vendor_counts() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    UPDATE supplier_evaluation_groups
    SET
        selected_vendors_count = (
            SELECT COUNT(*)
            FROM supplier_evaluation_vendor_selections
            WHERE evaluation_group_id = COALESCE(NEW.evaluation_group_id, OLD.evaluation_group_id)
            AND selection_status IN ('selected', 'invited')
        ),
        total_vendors_invited = (
            SELECT COUNT(*)
            FROM supplier_evaluation_vendor_selections
            WHERE evaluation_group_id = COALESCE(NEW.evaluation_group_id, OLD.evaluation_group_id)
        ),
        updated_at = CURRENT_TIMESTAMP
    WHERE id = COALESCE(NEW.evaluation_group_id, OLD.evaluation_group_id);

    RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE FUNCTION public.update_factor_weights(p_nomination_evaluation_id uuid, p_cost_factor numeric, p_development_cost_factor numeric, p_lead_time_factor numeric, p_updated_by uuid) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO nomination_factor_weights (
    nomination_evaluation_id, cost_factor, development_cost_factor,
    lead_time_factor, updated_by, updated_at
  )
  VALUES (
    p_nomination_evaluation_id, p_cost_factor, p_development_cost_factor,
    p_lead_time_factor, p_updated_by, NOW()
  )
  ON CONFLICT (nomination_evaluation_id) DO UPDATE SET
    cost_factor = EXCLUDED.cost_factor,
    development_cost_factor = EXCLUDED.development_cost_factor,
    lead_time_factor = EXCLUDED.lead_time_factor,
    updated_by = EXCLUDED.updated_by,
    updated_at = NOW();

  RETURN TRUE;
END;
$$;

CREATE FUNCTION public.update_lhr_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_nomination_bom_parts_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_packaging_logistics_cost_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_process_calculator_mappings_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
  BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
  END;
  $$;

CREATE FUNCTION public.update_process_taxonomy_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_procured_parts_cost_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_project_team_members_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_quality_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_quote_totals() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    UPDATE vendor_quotes
    SET
        subtotal_amount = (
            SELECT COALESCE(SUM(total_price + tooling_cost + setup_cost + shipping_cost + handling_cost), 0)
            FROM vendor_quote_line_items
            WHERE vendor_quote_id = COALESCE(NEW.vendor_quote_id, OLD.vendor_quote_id)
        ),
        updated_at = NOW()
    WHERE id = COALESCE(NEW.vendor_quote_id, OLD.vendor_quote_id);

    RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE FUNCTION public.update_raw_material_cost_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_rfq_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_supplier_evaluation_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_tooling_cost_records_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_vendor_nomination_evaluation_score() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    total_weighted_score DECIMAL(10,2) := 0;
    total_possible_weighted DECIMAL(10,2) := 0;
    final_percentage DECIMAL(5,2);
BEGIN
    SELECT
        COALESCE(SUM(vs.weighted_score), 0),
        COALESCE(SUM(nc.weight_percentage), 0)
    INTO total_weighted_score, total_possible_weighted
    FROM vendor_evaluation_scores vs
    JOIN nomination_evaluation_criteria nc ON nc.id = vs.criteria_id
    WHERE vs.vendor_nomination_evaluation_id = COALESCE(NEW.vendor_nomination_evaluation_id, OLD.vendor_nomination_evaluation_id);
    IF total_possible_weighted > 0 THEN
        final_percentage := (total_weighted_score / total_possible_weighted) * 100;
    ELSE
        final_percentage := 0;
    END IF;
    UPDATE vendor_nomination_evaluations
    SET
        overall_score = final_percentage,
        updated_at = NOW()
    WHERE id = COALESCE(NEW.vendor_nomination_evaluation_id, OLD.vendor_nomination_evaluation_id);
    WITH ranked_vendors AS (
        SELECT
            id,
            ROW_NUMBER() OVER (ORDER BY overall_score DESC) as new_rank
        FROM vendor_nomination_evaluations
        WHERE nomination_evaluation_id = (
            SELECT nomination_evaluation_id
            FROM vendor_nomination_evaluations
            WHERE id = COALESCE(NEW.vendor_nomination_evaluation_id, OLD.vendor_nomination_evaluation_id)
        )
    )
    UPDATE vendor_nomination_evaluations
    SET overall_rank = ranked_vendors.new_rank
    FROM ranked_vendors
    WHERE vendor_nomination_evaluations.id = ranked_vendors.id;

    RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE FUNCTION public.update_vendor_overall_ratings() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    updated_count INTEGER := 0;
BEGIN
    WITH vendor_avg_ratings AS (
        SELECT
            vendor_id,
            AVG(overall_rating) as avg_rating,
            COUNT(*) as rating_count
        FROM vendor_ratings
        WHERE created_at >= NOW() - INTERVAL '12 months'
          AND overall_rating IS NOT NULL
        GROUP BY vendor_id
        HAVING COUNT(*) >= 3
    )
    UPDATE vendors
    SET
        overall_rating = ROUND(var.avg_rating::NUMERIC, 2),
        updated_at = NOW()
    FROM vendor_avg_ratings var
    WHERE vendors.id = var.vendor_id
      AND vendors.is_active = true
      AND (vendors.overall_rating IS NULL OR
           ABS(vendors.overall_rating - var.avg_rating) > 0.1);

    GET DIAGNOSTICS updated_count = ROW_COUNT;

    RETURN updated_count;
END;
$$;

CREATE FUNCTION public.update_vendor_ratings() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
    UPDATE vendors
    SET overall_rating = subquery.avg_rating,
        updated_at = NOW()
    FROM (
        SELECT
            vendor_id,
            AVG(overall_rating) as avg_rating
        FROM vendor_ratings
        WHERE created_at >= NOW() - INTERVAL '12 months'
          AND overall_rating IS NOT NULL
        GROUP BY vendor_id
    ) subquery
    WHERE vendors.id = subquery.vendor_id;
END;
$$;

CREATE FUNCTION public.update_vendors_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vendors_lists_hold_each_entry_once() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog'
    AS $$
BEGIN
  NEW.process := public.each_entry_once(NEW.process);
  NEW.industries := public.each_entry_once(NEW.industries);
  NEW.materials := public.each_entry_once(NEW.materials);
  NEW.certifications := public.each_entry_once(NEW.certifications);
  RETURN NEW;
END
$$;

CREATE FUNCTION public.verify_rfq_tracking_deleted(tracking_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
        SELECT NOT EXISTS (
          SELECT 1 FROM public.rfq_tracking t
           WHERE t.id = tracking_id
             AND (t.organization_id IN (SELECT public.current_user_org_ids()) OR coalesce(auth.role(), '') = 'service_role')
        )
      $$;

CREATE FUNCTION public.verify_snapshot_integrity(p_snapshot_id uuid) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_stored_hash TEXT;
  v_computed_hash TEXT;
  v_payload JSONB;
BEGIN
  SELECT snapshot_payload, snapshot_hash
  INTO v_payload, v_stored_hash
  FROM supplier_evaluation_snapshots
  WHERE id = p_snapshot_id;

  IF v_payload IS NULL THEN
    RAISE EXCEPTION 'Snapshot not found';
  END IF;
  v_computed_hash := encode(digest(v_payload::text, 'sha256'), 'hex');
  RETURN v_stored_hash = v_computed_hash;
END;
$$;

CREATE TABLE auth.external_identities (
    provider text DEFAULT 'auth0'::text NOT NULL,
    provider_id text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE auth.link_events (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    provider text NOT NULL,
    provider_id text NOT NULL,
    connection text,
    email text,
    user_id uuid,
    outcome text NOT NULL,
    reason text NOT NULL,
    actor text,
    CONSTRAINT link_events_check CHECK (((outcome = 'allowed'::text) = (reason = ANY (ARRAY['first_login'::text, 'additional_login'::text, 'admin_link'::text])))),
    CONSTRAINT link_events_check1 CHECK (((reason = 'admin_link'::text) = (actor IS NOT NULL))),
    CONSTRAINT link_events_outcome_check CHECK ((outcome = ANY (ARRAY['allowed'::text, 'denied'::text]))),
    CONSTRAINT link_events_reason_check CHECK ((reason = ANY (ARRAY['first_login'::text, 'additional_login'::text, 'admin_link'::text, 'unverified'::text, 'untrusted_connection'::text, 'not_invited'::text, 'link_required'::text])))
);

ALTER TABLE auth.link_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME auth.link_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE auth.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text,
    raw_user_meta_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    email_confirmed_at timestamp with time zone,
    last_sign_in_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.audit_events (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    org_id uuid,
    actor_id uuid,
    actor_kind text NOT NULL,
    action text NOT NULL,
    target_type text,
    target_id text,
    outcome text DEFAULT 'ok'::text NOT NULL,
    ip inet,
    request_id text,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT audit_events_action_check CHECK ((action ~ '^[a-z_]+\.[a-z_]+$'::text)),
    CONSTRAINT audit_events_actor_kind_check CHECK ((actor_kind = ANY (ARRAY['user'::text, 'service'::text, 'system'::text]))),
    CONSTRAINT audit_events_meta_check CHECK (((jsonb_typeof(meta) = 'object'::text) AND (octet_length((meta)::text) < 2048))),
    CONSTRAINT audit_events_outcome_check CHECK ((outcome = ANY (ARRAY['ok'::text, 'denied'::text, 'error'::text])))
);

CREATE VIEW kpi.active_orgs_daily AS
 SELECT ((at AT TIME ZONE 'UTC'::text))::date AS day,
    count(DISTINCT org_id) AS active_organizations
   FROM public.audit_events
  WHERE ((org_id IS NOT NULL) AND (outcome = 'ok'::text))
  GROUP BY (((at AT TIME ZONE 'UTC'::text))::date);

CREATE VIEW kpi.bom_extraction_daily AS
 SELECT ((at AT TIME ZONE 'UTC'::text))::date AS day,
    count(*) AS uploads_completed,
    COALESCE(sum(((meta ->> 'items'::text))::bigint), (0)::numeric) AS bom_items_created,
    COALESCE(sum(((meta ->> 'parts'::text))::bigint), (0)::numeric) AS distinct_parts,
    round((avg(((meta ->> 'durationMs'::text))::numeric) / 1000.0), 1) AS avg_seconds
   FROM public.audit_events
  WHERE ((action = 'upload.completed'::text) AND (outcome = 'ok'::text))
  GROUP BY (((at AT TIME ZONE 'UTC'::text))::date);

CREATE VIEW kpi.cad_processing_daily AS
 SELECT ((finished_at AT TIME ZONE 'UTC'::text))::date AS day,
    count(*) FILTER (WHERE (status = 'done'::text)) AS completed,
    count(*) FILTER (WHERE (status = 'failed'::text)) AS failed,
    round(((100.0 * (count(*) FILTER (WHERE (status = 'done'::text)))::numeric) / (NULLIF(count(*), 0))::numeric), 1) AS success_rate_pct,
    round(avg(EXTRACT(epoch FROM (finished_at - started_at))) FILTER (WHERE ((status = 'done'::text) AND (started_at IS NOT NULL))), 1) AS avg_seconds,
    round((percentile_cont((0.95)::double precision) WITHIN GROUP (ORDER BY ((EXTRACT(epoch FROM (finished_at - started_at)))::double precision)) FILTER (WHERE ((status = 'done'::text) AND (started_at IS NOT NULL))))::numeric, 1) AS p95_seconds
   FROM public.cad_uploads
  WHERE ((status = ANY (ARRAY['done'::text, 'failed'::text])) AND (finished_at IS NOT NULL))
  GROUP BY (((finished_at AT TIME ZONE 'UTC'::text))::date);

CREATE VIEW kpi.cad_queue_now AS
 SELECT count(*) AS waiting,
    COALESCE(round(EXTRACT(epoch FROM (now() - min(created_at)))), (0)::numeric) AS oldest_seconds
   FROM public.cad_uploads
  WHERE (status = ANY (ARRAY['queued'::text, 'analysed'::text]));

CREATE VIEW kpi.costing_daily AS
 SELECT ((at AT TIME ZONE 'UTC'::text))::date AS day,
    count(*) AS analyses_applied
   FROM public.audit_events
  WHERE ((action = 'cost.applied'::text) AND (outcome = 'ok'::text))
  GROUP BY (((at AT TIME ZONE 'UTC'::text))::date);

CREATE VIEW kpi.database_now AS
 SELECT pg_database_size(current_database()) AS db_bytes,
    ( SELECT count(*) AS count
           FROM pg_stat_activity
          WHERE (pg_stat_activity.datname = current_database())) AS connections,
    ( SELECT count(*) AS count
           FROM pg_stat_activity
          WHERE ((pg_stat_activity.datname = current_database()) AND (pg_stat_activity.state = 'active'::text))) AS active_connections,
    (current_setting('max_connections'::text))::integer AS max_connections,
    deadlocks,
    xact_commit,
    xact_rollback
   FROM pg_stat_database d
  WHERE (datname = current_database());

CREATE VIEW kpi.rfq_daily AS
 SELECT ((at AT TIME ZONE 'UTC'::text))::date AS day,
    count(*) AS rfqs_sent
   FROM public.audit_events
  WHERE ((action = 'rfq.sent'::text) AND (outcome = 'ok'::text))
  GROUP BY (((at AT TIME ZONE 'UTC'::text))::date);

CREATE TABLE public.ai_usage_calls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    called_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid,
    organization_id uuid,
    feature text NOT NULL,
    use_case text NOT NULL,
    model text NOT NULL,
    uncached_input_tokens bigint NOT NULL,
    cache_read_tokens bigint NOT NULL,
    cache_write_tokens bigint NOT NULL,
    output_tokens bigint NOT NULL,
    web_searches integer DEFAULT 0 NOT NULL,
    cost_usd numeric(14,8) NOT NULL,
    project_id uuid,
    bom_id uuid,
    bom_item_id uuid,
    chat_id uuid,
    run_kind text DEFAULT 'production'::text NOT NULL,
    CONSTRAINT ai_usage_calls_cache_read_tokens_check CHECK ((cache_read_tokens >= 0)),
    CONSTRAINT ai_usage_calls_cache_write_tokens_check CHECK ((cache_write_tokens >= 0)),
    CONSTRAINT ai_usage_calls_cost_usd_check CHECK ((cost_usd >= (0)::numeric)),
    CONSTRAINT ai_usage_calls_feature_check CHECK ((feature ~ '^[a-z][a-z_]{0,39}$'::text)),
    CONSTRAINT ai_usage_calls_model_check CHECK (((char_length(model) >= 1) AND (char_length(model) <= 100))),
    CONSTRAINT ai_usage_calls_output_tokens_check CHECK ((output_tokens >= 0)),
    CONSTRAINT ai_usage_calls_run_kind_check CHECK ((run_kind = ANY (ARRAY['production'::text, 'test'::text]))),
    CONSTRAINT ai_usage_calls_uncached_input_tokens_check CHECK ((uncached_input_tokens >= 0)),
    CONSTRAINT ai_usage_calls_use_case_check CHECK ((use_case ~ '^[a-z][a-z_]{0,39}$'::text)),
    CONSTRAINT ai_usage_calls_web_searches_check CHECK ((web_searches >= 0))
);

CREATE TABLE public.ai_usage_daily (
    usage_date date NOT NULL,
    user_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    input_tokens bigint DEFAULT 0 NOT NULL,
    output_tokens bigint DEFAULT 0 NOT NULL,
    calls integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    feature text DEFAULT 'other'::text NOT NULL,
    CONSTRAINT ai_usage_daily_calls_check CHECK ((calls >= 0)),
    CONSTRAINT ai_usage_daily_feature_format CHECK ((feature ~ '^[a-z][a-z_]{0,39}$'::text)),
    CONSTRAINT ai_usage_daily_input_tokens_check CHECK ((input_tokens >= 0)),
    CONSTRAINT ai_usage_daily_output_tokens_check CHECK ((output_tokens >= 0))
);

ALTER TABLE public.audit_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.authorized_users (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    email character varying(255) NOT NULL,
    full_name character varying(255),
    role character varying(50) DEFAULT 'user'::character varying,
    is_active boolean DEFAULT true,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT authorized_users_role_check CHECK (((role)::text = ANY (ARRAY[('admin'::character varying)::text, ('user'::character varying)::text, ('viewer'::character varying)::text])))
);

CREATE TABLE public.balloon_diagrams (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    bom_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    cad_file_path text,
    diagram_data jsonb DEFAULT '{}'::jsonb,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.benchmark_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying NOT NULL,
    description text,
    status character varying DEFAULT 'draft'::character varying NOT NULL,
    owner_id uuid,
    selected_projects jsonb DEFAULT '[]'::jsonb NOT NULL,
    selected_boms jsonb DEFAULT '[]'::jsonb NOT NULL,
    bom_count integer DEFAULT 0 NOT NULL,
    saved_insights jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT benchmark_sessions_status_check CHECK (((status)::text = ANY (ARRAY[('draft'::character varying)::text, ('active'::character varying)::text, ('archived'::character varying)::text])))
);

CREATE TABLE public.bom_item_costs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    bom_item_id uuid,
    raw_material_cost numeric DEFAULT 0,
    own_cost numeric DEFAULT 0,
    total_cost numeric DEFAULT 0,
    unit_cost numeric DEFAULT 0,
    tooling_cost numeric DEFAULT 0,
    process_cost numeric DEFAULT 0,
    packaging_cost numeric DEFAULT 0,
    procured_cost numeric DEFAULT 0,
    currency_code character varying(10) DEFAULT 'INR'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    is_stale boolean DEFAULT false,
    last_calculated_at timestamp without time zone DEFAULT now(),
    calculation_version integer DEFAULT 1,
    packaging_logistics_cost numeric(15,4) DEFAULT 0,
    procured_parts_cost numeric(15,4) DEFAULT 0,
    sga_percentage numeric(5,2) DEFAULT 0,
    profit_percentage numeric(5,2) DEFAULT 0,
    selling_price numeric(15,4) DEFAULT 0,
    extended_cost numeric(15,4) DEFAULT 0,
    cost_breakdown jsonb DEFAULT '{}'::jsonb,
    direct_children_cost numeric(15,4) DEFAULT 0,
    organization_id uuid,
    currency_integrity text DEFAULT 'unverified'::text NOT NULL,
    rollup_provenance jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT ck_bic_currency_integrity CHECK ((currency_integrity = ANY (ARRAY['unverified'::text, 'consistent'::text, 'mixed'::text])))
);

CREATE TABLE public.bom_item_stars (
    user_id uuid DEFAULT auth.uid() NOT NULL,
    bom_item_id uuid NOT NULL,
    bom_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE VIEW public.bom_items_with_cad_analysis WITH (security_invoker='true') AS
 SELECT id,
    bom_id,
    name,
    part_number,
    description,
    item_type,
    material,
    material_grade,
    quantity,
    annual_volume,
    unit,
    parent_item_id,
    sort_order,
    file_3d_path,
    file_2d_path,
    user_id,
    organization_id,
    created_at,
    updated_at,
    make_buy,
    unit_cost,
    weight,
    max_length,
    max_width,
    max_height,
    surface_area,
    geometry_analysis,
    dfm_analysis,
    memory_optimization_metrics,
    manufacturability_score,
    difficulty_level,
    recommended_processes,
    cad_analysis_warnings,
    geometry_hash,
    analysis_timestamp,
    analysis_version,
    optimization_strategy,
    lod_levels_available,
    cache_key,
    ((geometry_analysis ->> 'volume_mm3'::text))::numeric AS volume_mm3,
    ((geometry_analysis ->> 'surface_area_mm2'::text))::numeric AS surface_area_mm2,
    ((geometry_analysis ->> 'complexity_score'::text))::numeric AS complexity_score,
    ((memory_optimization_metrics ->> 'memory_reduction_percent'::text))::numeric AS memory_reduction_percent,
    ((memory_optimization_metrics ->> 'processing_time_ms'::text))::numeric AS processing_time_ms,
    array_length(recommended_processes, 1) AS process_count,
    ((cad_analysis_warnings ->> 'warnings'::text))::jsonb AS warnings_details,
        CASE
            WHEN (analysis_timestamp IS NULL) THEN 'not_analyzed'::text
            WHEN (analysis_timestamp > (now() - '7 days'::interval)) THEN 'fresh'::text
            WHEN (analysis_timestamp > (now() - '30 days'::interval)) THEN 'recent'::text
            ELSE 'stale'::text
        END AS analysis_freshness,
        CASE
            WHEN (manufacturability_score IS NULL) THEN NULL::text
            WHEN (manufacturability_score >= 0.85) THEN 'excellent'::text
            WHEN (manufacturability_score >= 0.70) THEN 'good'::text
            WHEN (manufacturability_score >= 0.50) THEN 'acceptable'::text
            ELSE 'needs_improvement'::text
        END AS manufacturing_readiness
   FROM public.bom_items bi
  WHERE (analysis_timestamp IS NOT NULL);

CREATE TABLE public.boms (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    project_id uuid NOT NULL,
    user_id uuid NOT NULL,
    organization_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    is_active boolean DEFAULT true,
    total_cost_inr numeric(20,4) DEFAULT 0,
    status character varying(50) DEFAULT 'draft'::character varying,
    total_items integer DEFAULT 0 NOT NULL,
    total_cost numeric(15,2),
    approved_by uuid,
    approved_at timestamp with time zone,
    CONSTRAINT boms_cost_positive CHECK ((total_cost_inr >= (0)::numeric))
);

CREATE TABLE public.cad_upload_drawings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    upload_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    path text NOT NULL,
    sha256 text,
    size_bytes bigint,
    storage_path text,
    paired_by text,
    paired_file text,
    paired_definition text,
    paired_name text,
    reason text,
    bom_item_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reading jsonb,
    reader text,
    read_at timestamp with time zone,
    read_by uuid,
    read_error text,
    earlier_readings jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT cad_upload_drawings_earlier_readings_is_a_list CHECK ((jsonb_typeof(earlier_readings) = 'array'::text)),
    CONSTRAINT cad_upload_drawings_kept_when_paired CHECK (((storage_path IS NULL) OR (paired_by IS NOT NULL))),
    CONSTRAINT cad_upload_drawings_paired_by_check CHECK (((paired_by IS NULL) OR (paired_by = ANY (ARRAY['same_name'::text, 'name_words'::text, 'only_model'::text])))),
    CONSTRAINT cad_upload_drawings_paired_or_reason CHECK (((paired_by IS NOT NULL) OR (reason IS NOT NULL))),
    CONSTRAINT cad_upload_drawings_path_check CHECK (((char_length(path) >= 1) AND (char_length(path) <= 1000))),
    CONSTRAINT cad_upload_drawings_reading_is_whole CHECK ((((reading IS NULL) OR ((jsonb_typeof(reading) = 'object'::text) AND (reader IS NOT NULL) AND (read_at IS NOT NULL))) AND ((read_error IS NULL) OR ((reading IS NULL) AND ((char_length(read_error) >= 1) AND (char_length(read_error) <= 500)))))),
    CONSTRAINT cad_upload_drawings_reason_check CHECK (((reason IS NULL) OR ((char_length(reason) >= 1) AND (char_length(reason) <= 1000)))),
    CONSTRAINT cad_upload_drawings_sha256_check CHECK (((sha256 IS NULL) OR (sha256 ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT cad_upload_drawings_size_bytes_check CHECK (((size_bytes IS NULL) OR (size_bytes >= 0)))
);

CREATE TABLE public.calculators (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    name character varying(255) NOT NULL,
    description text,
    calc_category character varying(100),
    calculator_type character varying(50) DEFAULT 'single'::character varying NOT NULL,
    is_template boolean DEFAULT false,
    is_public boolean DEFAULT false,
    template_category character varying(100),
    display_config jsonb DEFAULT '{}'::jsonb,
    version integer DEFAULT 1,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    associated_process_id character varying(100),
    is_global boolean DEFAULT false NOT NULL,
    physics_key text,
    organization_id uuid,
    retired_at timestamp with time zone,
    retired_reason text,
    CONSTRAINT valid_associated_process CHECK (((associated_process_id IS NULL) OR ((associated_process_id)::text = ANY (ARRAY[('injection-molding'::character varying)::text, ('cnc-machining'::character varying)::text, ('sheet-metal-bending'::character varying)::text, ('laser-cutting'::character varying)::text, ('welding'::character varying)::text, ('die-casting'::character varying)::text, ('powder-coating'::character varying)::text, ('assembly'::character varying)::text, ('quality-inspection'::character varying)::text, ('heat-treatment'::character varying)::text])))),
    CONSTRAINT valid_calculator_type CHECK (((calculator_type)::text = ANY (ARRAY[('single'::character varying)::text, ('multi_step'::character varying)::text, ('dashboard'::character varying)::text]))),
    CONSTRAINT valid_category CHECK (((calc_category IS NULL) OR ((calc_category)::text = ANY (ARRAY[('costing'::character varying)::text, ('material'::character varying)::text, ('process'::character varying)::text, ('tooling'::character varying)::text, ('custom'::character varying)::text, ('sheet_metal'::character varying)::text]))))
);

CREATE TABLE public.capability_criteria (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    criteria_name character varying(255) NOT NULL,
    max_score integer DEFAULT 10 NOT NULL,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.capability_vendor_scores (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    criteria_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    score integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.child_part_cost_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bom_item_id uuid NOT NULL,
    user_id uuid NOT NULL,
    supplier_id uuid,
    part_number character varying(100),
    part_name character varying(255),
    description text,
    make_buy character varying(10) NOT NULL,
    currency character varying(3) DEFAULT 'USD'::character varying,
    unit_cost numeric(15,4) DEFAULT 0,
    freight_percentage numeric(5,2) DEFAULT 0,
    duty_percentage numeric(5,2) DEFAULT 0,
    overhead_percentage numeric(5,2) DEFAULT 0,
    raw_material_cost_input numeric(15,4) DEFAULT 0,
    process_cost_input numeric(15,4) DEFAULT 0,
    scrap_percentage numeric(5,2) DEFAULT 0,
    defect_rate_percentage numeric(5,2) DEFAULT 0,
    quantity numeric(12,4) DEFAULT 1,
    moq integer DEFAULT 1,
    lead_time_days integer DEFAULT 0,
    base_cost numeric(15,4) DEFAULT 0,
    freight_cost numeric(15,4) DEFAULT 0,
    duty_cost numeric(15,4) DEFAULT 0,
    overhead_cost numeric(15,4) DEFAULT 0,
    cost_before_quality numeric(15,4) DEFAULT 0,
    scrap_adjustment numeric(15,4) DEFAULT 0,
    defect_adjustment numeric(15,4) DEFAULT 0,
    quality_factor numeric(10,6) DEFAULT 1,
    total_cost_per_part numeric(15,4) DEFAULT 0,
    extended_cost numeric(15,4) DEFAULT 0,
    moq_extended_cost numeric(15,4) DEFAULT 0,
    supplier_name character varying(255),
    supplier_location character varying(255),
    calculation_breakdown jsonb DEFAULT '{}'::jsonb,
    is_active boolean DEFAULT true,
    notes text,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    CONSTRAINT child_part_cost_records_make_buy_check CHECK (((make_buy)::text = ANY (ARRAY[('make'::character varying)::text, ('buy'::character varying)::text])))
);

CREATE TABLE public.commodity_price_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commodity_name text NOT NULL,
    commodity_code text NOT NULL,
    exchange text NOT NULL,
    price_date date NOT NULL,
    price_usd_per_tonne numeric(12,2) NOT NULL,
    price_usd_per_kg numeric(10,4) GENERATED ALWAYS AS ((price_usd_per_tonne / (1000)::numeric)) STORED,
    notes text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.cost_competency_analysis (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    cost_component character varying(255) NOT NULL,
    base_value numeric(15,4) DEFAULT 0,
    base_payment_term character varying(100),
    unit character varying(50),
    is_ranking boolean DEFAULT false,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.cost_competency_vendor_values (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cost_analysis_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    numeric_value numeric(15,4),
    text_value text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.cost_regions (
    location text NOT NULL,
    region text NOT NULL,
    name text NOT NULL,
    state text NOT NULL,
    cluster text NOT NULL,
    is_default boolean DEFAULT false NOT NULL
);

CREATE TABLE public.daily_production_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    production_lot_id uuid NOT NULL,
    production_process_id uuid,
    entry_date date NOT NULL,
    entry_type character varying(20) DEFAULT 'daily'::character varying NOT NULL,
    planned_quantity integer DEFAULT 0 NOT NULL,
    actual_quantity integer DEFAULT 0 NOT NULL,
    rejected_quantity integer DEFAULT 0 NOT NULL,
    rework_quantity integer DEFAULT 0 NOT NULL,
    efficiency_percentage numeric(5,2) DEFAULT 0 NOT NULL,
    downtime_hours numeric(8,2) DEFAULT 0 NOT NULL,
    downtime_reason text,
    shift character varying(50),
    operators_count integer DEFAULT 1 NOT NULL,
    supervisor character varying(255),
    remarks text,
    issues_encountered text,
    entered_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT daily_production_entries_entry_type_check CHECK (((entry_type)::text = ANY (ARRAY[('daily'::character varying)::text, ('weekly'::character varying)::text, ('shift'::character varying)::text])))
);

CREATE TABLE public.detailed_inspection_reports (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    inspection_id uuid NOT NULL,
    part_name character varying(255),
    material character varying(255),
    surface_treatment character varying(255),
    drawing_title character varying(255),
    drawing_size character varying(50),
    balloon_annotations jsonb DEFAULT '[]'::jsonb NOT NULL,
    company_name character varying(255),
    revision_number character varying(100),
    inspection_date character varying(100),
    raw_material character varying(255),
    inspection_by character varying(255),
    approved_by character varying(255),
    general_remarks text,
    status character varying(50),
    samples jsonb DEFAULT '[]'::jsonb NOT NULL,
    measurements jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    organization_id uuid
);

CREATE TABLE public.diagram_annotations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    balloon_diagram_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    balloon_number integer NOT NULL,
    position_x real NOT NULL,
    position_y real NOT NULL,
    position_z real DEFAULT 0,
    annotation_text text,
    leader_line jsonb DEFAULT '{}'::jsonb,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.evaluation_criteria_weights (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    project_id uuid,
    cost_competency_weight numeric(5,2) DEFAULT 30.00,
    vendor_rating_weight numeric(5,2) DEFAULT 30.00,
    technical_capability_weight numeric(5,2) DEFAULT 40.00,
    is_default boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT evaluation_criteria_weights_cost_competency_weight_check CHECK (((cost_competency_weight >= (0)::numeric) AND (cost_competency_weight <= (100)::numeric))),
    CONSTRAINT evaluation_criteria_weights_technical_capability_weight_check CHECK (((technical_capability_weight >= (0)::numeric) AND (technical_capability_weight <= (100)::numeric))),
    CONSTRAINT evaluation_criteria_weights_vendor_rating_weight_check CHECK (((vendor_rating_weight >= (0)::numeric) AND (vendor_rating_weight <= (100)::numeric))),
    CONSTRAINT weights_sum_100 CHECK ((((cost_competency_weight + vendor_rating_weight) + technical_capability_weight) = 100.00))
);

CREATE TABLE public.freight_rate_benchmarks (
    id integer NOT NULL,
    rate_type character varying(30) NOT NULL,
    rate_usd_per_kg numeric NOT NULL,
    source_region character varying(10) DEFAULT 'USA'::character varying NOT NULL,
    source_version character varying(20) DEFAULT '2026-03'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.freight_rate_benchmarks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.freight_rate_benchmarks_id_seq OWNED BY public.freight_rate_benchmarks.id;

CREATE TABLE public.fx_rate_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider character varying(50) NOT NULL,
    provider_source character varying(150),
    base_currency character varying(3) NOT NULL,
    quote_currency character varying(3) NOT NULL,
    rate numeric(18,8) NOT NULL,
    rate_date date NOT NULL,
    provider_timestamp timestamp with time zone,
    retrieved_at timestamp with time zone DEFAULT now() NOT NULL,
    source_metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fx_rate_snapshots_rate_check CHECK ((rate > (0)::numeric))
);

CREATE TABLE public.im_reference_data (
    id integer NOT NULL,
    category character varying(20) NOT NULL,
    source_region character varying(10) NOT NULL,
    source_version character varying(20) NOT NULL,
    key text NOT NULL,
    value text,
    unit_type text,
    notes text,
    raw jsonb,
    imported_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.im_reference_data_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.im_reference_data_id_seq OWNED BY public.im_reference_data.id;

CREATE TABLE public.inspection_operation_defaults (
    id integer NOT NULL,
    feature character varying(30) NOT NULL,
    method character varying(20) NOT NULL,
    cycle_time_sec numeric NOT NULL,
    sampling_default character varying(20),
    equipment character varying(100),
    created_at timestamp with time zone DEFAULT now(),
    source text
);

CREATE SEQUENCE public.inspection_operation_defaults_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.inspection_operation_defaults_id_seq OWNED BY public.inspection_operation_defaults.id;

CREATE TABLE public.lhr_benchmark_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    labour_code text NOT NULL,
    labour_type text NOT NULL,
    description text,
    lhr numeric NOT NULL,
    location text NOT NULL,
    process_group text NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    currency_symbol text,
    lhr_usd_effective numeric NOT NULL,
    reference text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.lhr_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    labour_code character varying(255) NOT NULL,
    labour_type character varying(255) NOT NULL,
    description text,
    minimum_wage_per_day numeric DEFAULT 0,
    minimum_wage_per_month numeric DEFAULT 0,
    dearness_allowance numeric DEFAULT 0,
    perks_percentage numeric DEFAULT 0,
    lhr numeric DEFAULT 0 NOT NULL,
    reference character varying(255),
    location character varying(255),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    process_group character varying(100),
    machine_name character varying(255),
    machine_description text,
    manufacturer character varying(255),
    manufacturer_country character varying(100),
    wage_grade character varying(20),
    operators smallint DEFAULT 1,
    shifts_per_day numeric(5,2),
    hours_per_shift numeric(5,2),
    working_days_per_year numeric(10,2),
    total_hrs_per_year numeric(10,2),
    usd_labor_rate_per_hr numeric(10,4),
    usd_lhr_base numeric(10,4),
    usd_lhr_burden numeric(10,4),
    usd_lhr_total numeric(10,4),
    currency_code character varying(3) DEFAULT 'INR'::character varying NOT NULL,
    country_code character(2) DEFAULT 'IN'::bpchar,
    labour_family character varying(30),
    skill_level smallint,
    is_global boolean DEFAULT false NOT NULL,
    currency text,
    currency_symbol text,
    employer_burden_percentage numeric,
    lhr_usd_effective numeric,
    source_type character varying(30),
    organization_id uuid,
    CONSTRAINT valid_perks CHECK ((perks_percentage >= (0)::numeric))
);

CREATE TABLE public.lhr_wage_benchmarks (
    id integer NOT NULL,
    grade character varying(10) NOT NULL,
    labour_type character varying(30) NOT NULL,
    wage_per_day numeric NOT NULL,
    wage_per_month numeric NOT NULL,
    dearness_allowance numeric DEFAULT 0 NOT NULL,
    perks_pct numeric DEFAULT 0 NOT NULL,
    location character varying(60) DEFAULT 'India - Manufacturing Standard'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.lhr_wage_benchmarks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.lhr_wage_benchmarks_id_seq OWNED BY public.lhr_wage_benchmarks.id;

CREATE TABLE public.location_cost_parameters (
    location text NOT NULL,
    currency character(3) NOT NULL,
    base_fx numeric(12,6) NOT NULL,
    capital_rate_pct numeric(5,2) NOT NULL,
    maintenance_pct numeric(5,2) NOT NULL,
    insurance_pct numeric(5,2) NOT NULL,
    installation_pct numeric(5,2) NOT NULL,
    import_landed_pct numeric(5,2) NOT NULL,
    salvage_pct numeric(5,2) NOT NULL,
    productive_hours numeric(8,2) NOT NULL,
    shop_overhead_pct numeric(5,2) NOT NULL,
    space_allowance numeric(5,2) NOT NULL,
    market_margin_pct numeric(5,2) DEFAULT 12 NOT NULL,
    source text NOT NULL,
    as_of date NOT NULL,
    rated_process_groups text[] DEFAULT ARRAY['Machining'::text, 'Stock Machining'::text] NOT NULL,
    CONSTRAINT location_cost_parameters_base_fx_check CHECK ((base_fx > (0)::numeric)),
    CONSTRAINT location_cost_parameters_productive_hours_check CHECK ((productive_hours > (0)::numeric)),
    CONSTRAINT location_cost_parameters_space_allowance_check CHECK ((space_allowance > (0)::numeric))
);

CREATE TABLE public.location_machine_class_economics (
    location text NOT NULL,
    machine_class text NOT NULL,
    price_basis text NOT NULL,
    price_low numeric(14,2),
    price_typical numeric(14,2),
    price_high numeric(14,2),
    load_factor numeric(4,2) NOT NULL,
    running_kw_low numeric(8,2),
    running_kw_typical numeric(8,2),
    running_kw_high numeric(8,2),
    consumables_per_hour numeric(10,2) NOT NULL,
    productive_hours numeric(8,2),
    basis text NOT NULL,
    source text NOT NULL,
    energy_in_rate boolean DEFAULT true NOT NULL,
    labour_grade smallint,
    footprint_m2 numeric(8,2),
    placement text DEFAULT 'rank'::text NOT NULL,
    consumables_low numeric,
    consumables_high numeric,
    CONSTRAINT location_machine_class_economics_basis_check CHECK ((basis = ANY (ARRAY['listed'::text, 'derived'::text, 'estimate'::text]))),
    CONSTRAINT location_machine_class_economics_check CHECK (((price_basis = 'imported'::text) OR ((price_low > (0)::numeric) AND (price_typical >= price_low) AND (price_high >= price_typical)))),
    CONSTRAINT location_machine_class_economics_check1 CHECK (((running_kw_typical IS NULL) OR ((running_kw_low > (0)::numeric) AND (running_kw_typical >= running_kw_low) AND (running_kw_high >= running_kw_typical)))),
    CONSTRAINT location_machine_class_economics_consumables_high_check CHECK ((consumables_high >= (0)::numeric)),
    CONSTRAINT location_machine_class_economics_consumables_low_check CHECK ((consumables_low >= (0)::numeric)),
    CONSTRAINT location_machine_class_economics_consumables_per_hour_check CHECK ((consumables_per_hour >= (0)::numeric)),
    CONSTRAINT location_machine_class_economics_footprint_m2_check CHECK ((footprint_m2 > (0)::numeric)),
    CONSTRAINT location_machine_class_economics_labour_grade_check CHECK (((labour_grade >= 0) AND (labour_grade <= 5))),
    CONSTRAINT location_machine_class_economics_load_factor_check CHECK (((load_factor > (0)::numeric) AND (load_factor <= (1)::numeric))),
    CONSTRAINT location_machine_class_economics_placement_check CHECK ((placement = ANY (ARRAY['rank'::text, 'price'::text]))),
    CONSTRAINT location_machine_class_economics_price_basis_check CHECK ((price_basis = ANY (ARRAY['local_make'::text, 'imported'::text]))),
    CONSTRAINT location_machine_class_economics_productive_hours_check CHECK ((productive_hours > (0)::numeric))
);

CREATE TABLE public.lot_vendor_assignments (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    production_lot_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    required_quantity numeric(12,3) NOT NULL,
    unit_cost numeric(10,2) DEFAULT 0,
    total_cost numeric(15,2) DEFAULT 0,
    delivery_status character varying(50) DEFAULT 'pending'::character varying,
    expected_delivery_date date,
    actual_delivery_date date,
    quality_status character varying(50) DEFAULT 'pending'::character varying,
    remarks text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT lot_vendor_assignments_delivery_status_check CHECK (((delivery_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('ordered'::character varying)::text, ('confirmed'::character varying)::text, ('shipped'::character varying)::text, ('delivered'::character varying)::text, ('delayed'::character varying)::text]))),
    CONSTRAINT lot_vendor_assignments_quality_status_check CHECK (((quality_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('inspected'::character varying)::text, ('approved'::character varying)::text, ('rejected'::character varying)::text, ('rework_required'::character varying)::text]))),
    CONSTRAINT lot_vendor_assignments_required_quantity_check CHECK ((required_quantity > (0)::numeric))
);

CREATE TABLE public.machine_rate_market_bands (
    location text NOT NULL,
    machine_class text NOT NULL,
    currency character(3) NOT NULL,
    rate_low numeric(12,2) NOT NULL,
    rate_typical numeric(12,2) NOT NULL,
    rate_high numeric(12,2) NOT NULL,
    basis text NOT NULL,
    source text NOT NULL,
    as_of date NOT NULL,
    CONSTRAINT machine_rate_market_bands_basis_check CHECK ((basis = ANY (ARRAY['listed'::text, 'derived'::text, 'estimate'::text]))),
    CONSTRAINT machine_rate_market_bands_check CHECK (((rate_typical >= rate_low) AND (rate_high >= rate_typical))),
    CONSTRAINT machine_rate_market_bands_rate_low_check CHECK ((rate_low > (0)::numeric))
);

CREATE TABLE public.machine_region_rates (
    machine_id uuid NOT NULL,
    region text NOT NULL,
    currency character(3) NOT NULL,
    machine_price numeric(16,2) NOT NULL,
    direct_rate numeric(12,2) NOT NULL,
    indirect_rate numeric(12,2) NOT NULL,
    machine_rate numeric(12,2) GENERATED ALWAYS AS ((direct_rate + indirect_rate)) STORED,
    labour_rate numeric(12,2),
    components jsonb NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.machining_reference_data (
    id integer NOT NULL,
    category character varying(20) NOT NULL,
    source_region character varying(10) NOT NULL,
    source_version character varying(20) NOT NULL,
    key text NOT NULL,
    value text,
    unit_type text,
    notes text,
    raw jsonb,
    imported_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.machining_reference_data_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.machining_reference_data_id_seq OWNED BY public.machining_reference_data.id;

CREATE TABLE public.material_aliases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    raw_material_id uuid NOT NULL,
    alias character varying(100) NOT NULL,
    alias_normalized character varying(100) GENERATED ALWAYS AS (upper(regexp_replace((alias)::text, '[\s\-]'::text, ''::text, 'g'::text))) STORED,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.material_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category_name character varying(100) NOT NULL,
    category_code character varying(20) NOT NULL,
    parent_category character varying(100),
    description text,
    color_code character varying(7) DEFAULT '#666666'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.material_density_lookup (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    material_category text NOT NULL,
    material_name text NOT NULL,
    material_grade text NOT NULL,
    density_g_cm3 numeric(8,4) NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT material_density_lookup_density_g_cm3_check CHECK ((density_g_cm3 > (0)::numeric)),
    CONSTRAINT material_density_lookup_material_category_check CHECK ((material_category = ANY (ARRAY['FERROUS_NON_FERROUS'::text, 'PLASTIC_RUBBER'::text, 'OTHER'::text])))
);

CREATE TABLE public.material_family_price_history (
    family text NOT NULL,
    location text NOT NULL,
    as_of date NOT NULL,
    usd_per_kg numeric(14,4) NOT NULL,
    source text NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.material_price_families (
    family text NOT NULL,
    location text NOT NULL,
    base_price numeric(14,4) NOT NULL,
    base_currency character(3) NOT NULL,
    base_usd_per_kg numeric(14,4) NOT NULL,
    base_date date NOT NULL,
    basis text NOT NULL,
    source text NOT NULL,
    CONSTRAINT material_price_families_base_price_check CHECK ((base_price > (0)::numeric)),
    CONSTRAINT material_price_families_base_usd_per_kg_check CHECK ((base_usd_per_kg > (0)::numeric)),
    CONSTRAINT material_price_families_basis_check CHECK ((basis = ANY (ARRAY['listed'::text, 'derived'::text, 'estimate'::text]))),
    CONSTRAINT material_price_families_location_check CHECK ((location = 'India'::text))
);

CREATE TABLE public.material_price_family_indices (
    family text NOT NULL,
    location text NOT NULL,
    index_code text NOT NULL,
    weight numeric(5,4) NOT NULL,
    base_period date NOT NULL,
    base_value numeric(16,4) NOT NULL,
    CONSTRAINT material_price_family_indices_base_value_check CHECK ((base_value > (0)::numeric)),
    CONSTRAINT material_price_family_indices_weight_check CHECK (((weight > (0)::numeric) AND (weight <= (1)::numeric)))
);

CREATE TABLE public.material_price_refresh (
    only_row boolean DEFAULT true NOT NULL,
    next_run_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_at timestamp with time zone,
    finished_at timestamp with time zone,
    outcome text,
    CONSTRAINT material_price_refresh_only_row_check CHECK (only_row)
);

CREATE TABLE public.material_process_compatibility (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    material_category text NOT NULL,
    material_name text NOT NULL,
    process_group text NOT NULL,
    process_name text NOT NULL,
    compatibility_score integer NOT NULL,
    suitability text NOT NULL,
    relative_cost_index numeric(5,2) DEFAULT 1.00,
    key_considerations text,
    common_applications text,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT material_process_compatibility_compatibility_score_check CHECK (((compatibility_score >= 1) AND (compatibility_score <= 10)))
);

CREATE TABLE public.material_stock_prices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reference_material text NOT NULL,
    raw_material_name text,
    stock_form text NOT NULL,
    location text NOT NULL,
    price_per_kg numeric NOT NULL,
    currency_code text NOT NULL,
    source text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    price_family text,
    family_factor numeric(8,4),
    price_as_of date,
    stale_since date,
    CONSTRAINT material_stock_prices_family_factor_check CHECK ((family_factor > (0)::numeric)),
    CONSTRAINT material_stock_prices_price_per_kg_check CHECK ((price_per_kg > (0)::numeric)),
    CONSTRAINT material_stock_prices_stock_form_check CHECK ((stock_form = ANY (ARRAY['round_bar'::text, 'hex_bar'::text, 'rectangular_bar'::text, 'square_bar'::text, 'round_tube'::text, 'plate'::text, 'angle_bar'::text, 'channel_bar'::text, 'i_beam'::text, 't_beam'::text, 'sheet'::text, 'rectangular_tube'::text, 'square_tube'::text])))
);

CREATE TABLE public.material_tracking_history (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    production_lot_material_id uuid NOT NULL,
    action character varying(50) NOT NULL,
    quantity numeric(12,3) NOT NULL,
    previous_quantity numeric(12,3) DEFAULT 0,
    new_quantity numeric(12,3) NOT NULL,
    batch_number character varying(100),
    supplier_reference character varying(255),
    storage_location character varying(255),
    notes text,
    quality_notes text,
    performed_by uuid NOT NULL,
    performed_by_name character varying(255),
    performed_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT material_tracking_history_action_check CHECK (((action)::text = ANY (ARRAY[('ordered'::character varying)::text, ('shipped'::character varying)::text, ('received'::character varying)::text, ('inspected'::character varying)::text, ('approved'::character varying)::text, ('rejected'::character varying)::text, ('consumed'::character varying)::text, ('returned'::character varying)::text, ('adjusted'::character varying)::text])))
);

CREATE TABLE public.material_type_classes (
    material_type text NOT NULL,
    material_class text NOT NULL,
    basis text NOT NULL,
    CONSTRAINT material_type_classes_material_class_check CHECK ((material_class = ANY (ARRAY['Ferrous'::text, 'Non-Ferrous'::text, 'Plastic & Rubber'::text])))
);

CREATE TABLE public.materials (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    type character varying(50) NOT NULL,
    unit character varying(50) NOT NULL,
    unit_cost numeric(10,2),
    vendor_id uuid,
    sku character varying(100),
    user_id uuid NOT NULL,
    organization_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT materials_type_check CHECK (((type)::text = ANY (ARRAY[('raw'::character varying)::text, ('component'::character varying)::text, ('assembly'::character varying)::text]))),
    CONSTRAINT materials_unit_check CHECK (((unit)::text = ANY (ARRAY[('kg'::character varying)::text, ('meter'::character varying)::text, ('piece'::character varying)::text, ('liter'::character varying)::text])))
);

CREATE TABLE public.mhr_benchmark_rates (
    id bigint NOT NULL,
    machine_name text NOT NULL,
    process_group text NOT NULL,
    location text NOT NULL,
    mhr_usd numeric(10,2) NOT NULL,
    machine_ref text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    machine_class text
);

CREATE SEQUENCE public.mhr_benchmark_rates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.mhr_benchmark_rates_id_seq OWNED BY public.mhr_benchmark_rates.id;

CREATE TABLE public.mhr_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    location character varying(255) NOT NULL,
    commodity_code character varying(255),
    machine_name character varying(255) NOT NULL,
    machine_description text,
    manufacturer character varying(255),
    model character varying(255),
    specification text,
    process_group character varying(255),
    process_route character varying(255),
    operation character varying(255),
    shifts_per_day numeric DEFAULT 3,
    hours_per_shift numeric DEFAULT 8,
    working_days_per_year numeric DEFAULT 260,
    planned_maintenance_hours_per_year numeric DEFAULT 0,
    capacity_utilization_rate numeric DEFAULT 95,
    landed_machine_cost numeric,
    accessories_cost_percentage numeric DEFAULT 6,
    installation_cost_percentage numeric DEFAULT 20,
    payback_period_years numeric DEFAULT 10,
    interest_rate_percentage numeric DEFAULT 8,
    insurance_rate_percentage numeric DEFAULT 1,
    machine_footprint_sqm numeric DEFAULT 0,
    rent_per_sqm_per_month numeric DEFAULT 0,
    maintenance_cost_percentage numeric DEFAULT 6,
    power_kwh_per_hour numeric DEFAULT 0,
    electricity_cost_per_kwh numeric DEFAULT 0,
    admin_overhead_percentage numeric DEFAULT 0,
    profit_margin_percentage numeric DEFAULT 0,
    is_manual_entry boolean DEFAULT false,
    manual_mhr_value numeric,
    calculations jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    total_annual_cost numeric(15,2),
    total_fixed_cost_per_hour numeric(15,2),
    total_variable_cost_per_hour numeric(15,2),
    total_machine_hour_rate numeric(15,2),
    machine_class character varying(100),
    automation_level character varying(50),
    operators numeric(5,2) DEFAULT 1,
    wage_grade character varying(20),
    machine_price_usd numeric(12,2),
    manufacturer_country character varying(100),
    setup_time_hr numeric(5,2),
    lhr_inr_per_hr numeric(12,2),
    usd_labor_rate_per_hr numeric(10,4),
    usd_lhr_base numeric(10,4),
    usd_lhr_burden numeric(10,4),
    usd_lhr_total numeric(10,4),
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    country_code character(2) DEFAULT 'IN'::bpchar,
    source_type character varying(20) DEFAULT 'BENCHMARK'::character varying,
    process_family character varying(30),
    industry character varying(50),
    data_version character varying(20) DEFAULT 'FY2025-26'::character varying,
    is_global boolean DEFAULT false NOT NULL,
    currency text DEFAULT 'USD'::text,
    currency_symbol text,
    mhr_usd_per_hour numeric,
    fully_burdened_local_per_hr numeric,
    fully_burdened_usd_per_hr numeric,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    direct_overhead_rate numeric(12,4),
    indirect_overhead_rate numeric(12,4),
    max_x_mm numeric(10,2),
    max_y_mm numeric(10,2),
    max_z_mm numeric(10,2),
    max_diameter_mm numeric(10,2),
    max_length_mm numeric(10,2),
    max_tonnage numeric(10,2),
    max_thickness_mm numeric(10,2),
    max_workpiece_weight_kg numeric(10,2),
    power_kw numeric(10,2),
    capability_source character varying(24),
    max_thickness_ms_mm numeric(10,2),
    max_thickness_ss_mm numeric(10,2),
    max_thickness_al_mm numeric(10,2),
    max_thickness_cu_mm numeric(10,2),
    cuttable_materials text[],
    availability_status character varying(24) DEFAULT 'available'::character varying,
    next_available_at timestamp with time zone,
    scheduled_load_pct numeric(5,2),
    maintenance_window_start timestamp with time zone,
    maintenance_window_end timestamp with time zone,
    capability_updated_at timestamp with time zone,
    capability_updated_by uuid,
    tie_bar_x_mm integer,
    tie_bar_y_mm integer,
    shot_capacity_grams integer,
    min_mold_height_mm integer,
    max_mold_height_mm integer,
    direct_overhead_source character varying(24),
    indirect_overhead_source character varying(24),
    labor_rate_source character varying(24),
    economics_version integer DEFAULT 1,
    economics_updated_at timestamp with time zone,
    economics_updated_by uuid,
    benchmark_direct_overhead_rate_usd_hr numeric(10,4),
    benchmark_indirect_overhead_rate_usd_hr numeric(10,4),
    benchmark_labor_rate_usd_hr numeric(10,4),
    benchmark_source_key text,
    organization_id uuid,
    labor_time_standard numeric,
    avg_utilization numeric,
    good_part_yield numeric,
    machine_length_mm numeric,
    machine_width_mm numeric,
    machine_life_yr numeric,
    machine_power_kw numeric,
    machine_uptime_pct numeric,
    annual_maintenance_factor_pct numeric,
    footprint_allowance_factor numeric,
    installation_factor_pct numeric,
    supplies_cost_per_year numeric(15,2),
    salvage_value_factor_pct numeric(5,2) DEFAULT 0,
    overhead_multiplier numeric(6,3) DEFAULT 1,
    machine_labor_rate_per_hr numeric(10,2),
    work_center_labor_rate_factor numeric(6,3) DEFAULT 1,
    calculated_mhr_usd_hr numeric(12,4),
    legacy_imported_mhr_usd_hr numeric(12,4),
    mhr_source text DEFAULT 'legacy_import'::text NOT NULL,
    press_cycle_time_s numeric,
    handling_time_const_s numeric,
    handling_time_mass_coeff_s_per_kg numeric,
    canonical_process_id uuid,
    cut_to_length_cycle_const_s numeric,
    cut_to_length_cycle_mass_coeff_s_per_kg numeric,
    cut_to_length_cut_speed_s numeric,
    number_spindles numeric,
    drum_index_time_s numeric,
    transfer_time_s numeric,
    stock_feed_time_s numeric,
    speed_synchronization_time_s numeric,
    specs jsonb,
    effective_process_group text GENERATED ALWAYS AS (COALESCE(NULLIF((process_group)::text, ''::text), NULLIF((commodity_code)::text, ''::text))) STORED,
    baseline_mhr numeric,
    baseline_mhr_usd_per_hour numeric,
    live_tooling_power_kw numeric,
    CONSTRAINT ck_mhr_thickness_capability_positive CHECK ((((max_thickness_ms_mm IS NULL) OR (max_thickness_ms_mm > (0)::numeric)) AND ((max_thickness_ss_mm IS NULL) OR (max_thickness_ss_mm > (0)::numeric)) AND ((max_thickness_al_mm IS NULL) OR (max_thickness_al_mm > (0)::numeric)) AND ((max_thickness_cu_mm IS NULL) OR (max_thickness_cu_mm > (0)::numeric)) AND ((max_thickness_mm IS NULL) OR (max_thickness_mm > (0)::numeric)))),
    CONSTRAINT mhr_records_direct_overhead_source_check CHECK (((direct_overhead_source IS NULL) OR ((direct_overhead_source)::text = ANY (ARRAY[('shop_override'::character varying)::text, ('imported'::character varying)::text, ('benchmark'::character varying)::text, ('generic_fallback'::character varying)::text, ('no_rate'::character varying)::text])))),
    CONSTRAINT mhr_records_indirect_overhead_source_check CHECK (((indirect_overhead_source IS NULL) OR ((indirect_overhead_source)::text = ANY (ARRAY[('shop_override'::character varying)::text, ('imported'::character varying)::text, ('benchmark'::character varying)::text, ('generic_fallback'::character varying)::text, ('no_rate'::character varying)::text])))),
    CONSTRAINT mhr_records_labor_rate_source_check CHECK (((labor_rate_source IS NULL) OR ((labor_rate_source)::text = ANY (ARRAY[('shop_override'::character varying)::text, ('imported'::character varying)::text, ('benchmark'::character varying)::text, ('generic_fallback'::character varying)::text, ('no_rate'::character varying)::text, ('lhr_shop_avg'::character varying)::text, ('lhr_benchmark'::character varying)::text])))),
    CONSTRAINT mhr_records_live_tooling_power_kw_check CHECK (((live_tooling_power_kw IS NULL) OR (live_tooling_power_kw >= (0)::numeric))),
    CONSTRAINT mhr_records_mhr_source_check CHECK ((mhr_source = ANY (ARRAY['calculated'::text, 'manual'::text, 'legacy_import'::text]))),
    CONSTRAINT positive_days CHECK (((is_manual_entry = true) OR (working_days_per_year > (0)::numeric))),
    CONSTRAINT positive_hours CHECK (((is_manual_entry = true) OR (hours_per_shift > (0)::numeric))),
    CONSTRAINT positive_machine_cost CHECK (((landed_machine_cost IS NULL) OR (landed_machine_cost >= (0)::numeric))),
    CONSTRAINT positive_shifts CHECK (((is_manual_entry = true) OR (shifts_per_day > (0)::numeric))),
    CONSTRAINT valid_utilization_rate CHECK (((is_manual_entry = true) OR ((capacity_utilization_rate > (0)::numeric) AND (capacity_utilization_rate <= (100)::numeric))))
);

CREATE TABLE public.nomination_evaluation_criteria (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    criteria_name character varying(255) NOT NULL,
    criteria_category character varying(100) NOT NULL,
    weight_percentage numeric(5,2) DEFAULT 0.00 NOT NULL,
    max_score integer DEFAULT 100 NOT NULL,
    scoring_method character varying(50) DEFAULT 'manual'::character varying NOT NULL,
    display_order integer DEFAULT 0 NOT NULL,
    is_mandatory boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT nomination_evaluation_criteria_scoring_method_check CHECK (((scoring_method)::text = ANY (ARRAY[('manual'::character varying)::text, ('automated'::character varying)::text, ('hybrid'::character varying)::text]))),
    CONSTRAINT nomination_evaluation_criteria_weight_percentage_check CHECK (((weight_percentage >= (0)::numeric) AND (weight_percentage <= (100)::numeric)))
);

CREATE TABLE public.nomination_factor_weights (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    cost_factor numeric(5,2) DEFAULT 33.33,
    development_cost_factor numeric(5,2) DEFAULT 33.33,
    lead_time_factor numeric(5,2) DEFAULT 33.34,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.organization_members (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    organization_id uuid NOT NULL,
    user_id uuid,
    role character varying(50) DEFAULT 'member'::character varying NOT NULL,
    invited_email character varying(255),
    invited_by uuid,
    status character varying(50) DEFAULT 'active'::character varying,
    joined_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.organizations (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    name character varying(200) NOT NULL,
    entity_type character varying(100),
    country character varying(100),
    state_province character varying(100),
    city character varying(100),
    address_line1 character varying(200),
    address_line2 character varying(200),
    postal_code character varying(20),
    tax_id character varying(100),
    customer_type character varying(50),
    api_use_case text,
    use_tags text[] DEFAULT '{}'::text[],
    legal_medical_financial boolean DEFAULT false,
    under_18 boolean DEFAULT false,
    allow_default_workspace_keys boolean DEFAULT true,
    owner_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.packaging_logistics_cost_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bom_item_id uuid NOT NULL,
    user_id uuid NOT NULL,
    cost_name character varying(255) NOT NULL,
    logistics_type character varying(100) NOT NULL,
    mode_of_transport character varying(100),
    calculator_id uuid,
    calculator_name character varying(255),
    cost_basis character varying(50) NOT NULL,
    parameters jsonb DEFAULT '{}'::jsonb,
    unit_cost numeric(15,4) DEFAULT 0 NOT NULL,
    quantity numeric(15,4) DEFAULT 1 NOT NULL,
    total_cost numeric(15,4) DEFAULT 0 NOT NULL,
    cost_breakdown jsonb DEFAULT '{}'::jsonb,
    notes text,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    organization_id uuid,
    currency character varying(3),
    cost_currency_basis text DEFAULT 'legacy_unverified'::text NOT NULL,
    cost_currency_local character varying(3),
    cost_fx_rate_from_local numeric(18,8),
    CONSTRAINT ck_plcr_cost_currency_basis CHECK ((cost_currency_basis = ANY (ARRAY['legacy_unverified'::text, 'converted'::text, 'local'::text]))),
    CONSTRAINT ck_plcr_currency_traceable CHECK ((((cost_currency_basis <> 'converted'::text) OR ((cost_currency_local IS NOT NULL) AND (cost_fx_rate_from_local IS NOT NULL))) AND ((cost_currency_basis <> 'local'::text) OR ((cost_currency_local IS NOT NULL) AND ((currency)::text = (cost_currency_local)::text))))),
    CONSTRAINT positive_quantity CHECK ((quantity > (0)::numeric)),
    CONSTRAINT positive_total_cost CHECK ((total_cost >= (0)::numeric)),
    CONSTRAINT positive_unit_cost CHECK ((unit_cost >= (0)::numeric))
);

CREATE TABLE public.part_wise_cost_analysis (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    raw_material_cost numeric(15,4),
    process_cost numeric(15,4),
    overheads_profit numeric(15,4),
    packing_forwarding_cost numeric(15,4),
    payment_terms text,
    net_price_unit numeric(15,4),
    development_cost numeric(15,4),
    financial_risk numeric(15,4),
    cost_competency_score numeric(15,4),
    lead_time_days numeric(15,4),
    rank_cost integer,
    rank_development_cost integer,
    rank_lead_time integer,
    total_score numeric(15,4),
    overall_rank integer,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.part_wise_cost_base_data (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    base_raw_material_cost numeric(15,4),
    base_process_cost numeric(15,4),
    base_overheads_profit numeric(15,4),
    base_packing_forwarding_cost numeric(15,4),
    base_payment_terms text,
    base_net_price_unit numeric(15,4),
    base_development_cost numeric(15,4),
    base_financial_risk numeric(15,4),
    base_cost_competency_score numeric(15,4),
    base_lead_time_days numeric(15,4),
    cost_factor_weight numeric(10,4) DEFAULT 33.33 NOT NULL,
    development_cost_factor_weight numeric(10,4) DEFAULT 33.33 NOT NULL,
    lead_time_factor_weight numeric(10,4) DEFAULT 33.34 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.platform_admins (
    user_id uuid NOT NULL,
    granted_by uuid NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.price_index_observations (
    index_code text NOT NULL,
    period date NOT NULL,
    value numeric(16,4) NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT price_index_observations_value_check CHECK ((value > (0)::numeric))
);

CREATE TABLE public.price_indices (
    code text NOT NULL,
    name text NOT NULL,
    source text NOT NULL,
    series text NOT NULL,
    unit text NOT NULL,
    max_age_days integer NOT NULL,
    licence text NOT NULL,
    attribution text NOT NULL,
    url text NOT NULL,
    last_success_at timestamp with time zone,
    last_error text,
    last_error_at timestamp with time zone,
    CONSTRAINT price_indices_max_age_days_check CHECK ((max_age_days > 0)),
    CONSTRAINT price_indices_source_check CHECK ((source = ANY (ARRAY['world_bank_pink_sheet'::text, 'bls_ppi'::text])))
);

CREATE TABLE public.process_calculator_mappings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    process_group character varying(255) NOT NULL,
    process_route character varying(255) NOT NULL,
    operation character varying(255) NOT NULL,
    calculator_id uuid,
    calculator_name character varying(255),
    is_active boolean DEFAULT true,
    display_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    machine_class character varying(100),
    applicable_families text[],
    lhr_process_group character varying(50),
    canonical_process_id uuid NOT NULL,
    organization_id uuid,
    machine_category character varying,
    CONSTRAINT chk_machine_class_required CHECK (((is_active = false) OR (machine_class IS NOT NULL) OR ((process_route)::text = 'Raw Material'::text) OR ((process_route)::text = 'Material Usage'::text) OR ((process_group)::text = 'Packing & Delivery'::text) OR (((process_route)::text = 'General'::text) AND ((operation)::text = 'General'::text)) OR (((process_group)::text = 'Machining'::text) AND ((operation)::text = ANY (ARRAY[('No Cost Feature'::character varying)::text, ('Perimeter Cut'::character varying)::text, ('Use Stock Machining'::character varying)::text])))))
);

CREATE TABLE public.process_cost_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    bom_item_id uuid,
    process_id uuid,
    process_name character varying(255),
    process_group character varying(255),
    machine_value numeric DEFAULT 0,
    labour_value numeric DEFAULT 0,
    overhead_value numeric DEFAULT 0,
    total_cost numeric DEFAULT 0,
    currency_code character varying(10) DEFAULT 'INR'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    is_active boolean DEFAULT true,
    process_route character varying(255),
    operation character varying(255),
    mhr_id uuid,
    lhr_id uuid,
    op_nbr integer DEFAULT 0,
    facility_category_id text,
    facility_type_id text,
    supplier_id text,
    supplier_location_id text,
    facility_id text,
    facility_rate_id text,
    direct_rate numeric(18,6) DEFAULT 0,
    indirect_rate numeric(18,6) DEFAULT 0,
    fringe_rate numeric(18,6) DEFAULT 0,
    machine_rate numeric(18,6) DEFAULT 0,
    labor_rate numeric(18,6) DEFAULT 0,
    currency character varying(10) DEFAULT 'USD'::character varying,
    shift_pattern_id text,
    shift_pattern_hours_per_day numeric(5,2),
    setup_manning numeric(8,2) DEFAULT 0,
    setup_time numeric(10,2) DEFAULT 0,
    batch_size numeric(12,2) DEFAULT 1,
    heads numeric(8,2) DEFAULT 0,
    cycle_time numeric(12,4) DEFAULT 1,
    parts_per_cycle numeric(10,2) DEFAULT 1,
    scrap numeric(5,2) DEFAULT 0,
    total_cost_per_part numeric(18,6),
    setup_cost_per_part numeric(18,6),
    total_cycle_cost_per_part numeric(18,6),
    total_cost_before_scrap numeric(18,6),
    scrap_adjustment numeric(18,6),
    total_batch_cost numeric(20,6),
    calculation_breakdown jsonb,
    notes text,
    process_route_id uuid,
    machine_name character varying(255),
    labor_type character varying(255),
    feature_id character varying(10),
    feature_type character varying(50),
    feature_group character varying(20),
    location text,
    is_override boolean DEFAULT false NOT NULL,
    timing_source text,
    machine_class character varying(100),
    benchmark_mhr_id text,
    benchmark_lhr_id text,
    calculator_id uuid,
    calculator_version integer,
    organization_id uuid,
    cost_currency_basis text DEFAULT 'legacy_unverified'::text NOT NULL,
    cost_currency_local character varying(3),
    cost_fx_rate_from_local numeric(18,8),
    line_hourly_rate numeric(20,6),
    line_labour_rate numeric(20,6),
    engine_version text,
    setup_time_source text,
    category character varying(200),
    charge_basis text DEFAULT 'time'::text NOT NULL,
    machine_cost_per_part numeric,
    labor_cost_per_part numeric,
    other_cost_per_part numeric,
    cycle_phases jsonb,
    calculator_run jsonb,
    CONSTRAINT ck_pcr_batch_size_at_least_one CHECK ((batch_size >= (1)::numeric)),
    CONSTRAINT ck_pcr_charge_basis CHECK ((((charge_basis = 'time'::text) AND (cycle_time IS NOT NULL)) OR ((charge_basis = 'per_part'::text) AND (cycle_time IS NULL) AND (total_cost_per_part IS NOT NULL)))),
    CONSTRAINT ck_pcr_cycle_time_positive CHECK ((cycle_time > (0)::numeric)),
    CONSTRAINT ck_pcr_line_rates_non_negative CHECK ((((line_hourly_rate IS NULL) OR (line_hourly_rate >= (0)::numeric)) AND ((line_labour_rate IS NULL) OR (line_labour_rate >= (0)::numeric)))),
    CONSTRAINT ck_pcr_parts_per_cycle_at_least_one CHECK ((parts_per_cycle >= (1)::numeric)),
    CONSTRAINT ck_pcr_scrap_is_a_percentage CHECK (((scrap >= (0)::numeric) AND (scrap < (100)::numeric))),
    CONSTRAINT ck_pcr_setup_time_non_negative CHECK ((setup_time >= (0)::numeric)),
    CONSTRAINT ck_pcr_setup_time_source_known CHECK (((setup_time_source IS NULL) OR (setup_time_source = ANY (ARRAY['calculator'::text, 'machine'::text, 'operation_lookup'::text, 'workholder'::text, 'none'::text, 'class_default'::text])))),
    CONSTRAINT ck_process_cost_records_converted_is_traceable CHECK (((cost_currency_basis <> 'converted'::text) OR ((cost_currency_local IS NOT NULL) AND (cost_fx_rate_from_local IS NOT NULL)))),
    CONSTRAINT ck_process_cost_records_cost_currency_basis CHECK ((cost_currency_basis = ANY (ARRAY['legacy_unverified'::text, 'converted'::text, 'local'::text]))),
    CONSTRAINT ck_process_cost_records_local_agrees CHECK (((cost_currency_basis <> 'local'::text) OR ((cost_currency_local IS NOT NULL) AND ((currency)::text = (cost_currency_local)::text)))),
    CONSTRAINT process_cost_records_calculator_run_check CHECK (((calculator_run IS NULL) OR ((jsonb_typeof(calculator_run) = 'object'::text) AND COALESCE((jsonb_typeof((calculator_run -> 'trace'::text)) = 'array'::text), false)))),
    CONSTRAINT process_cost_records_cycle_phases_check CHECK (((cycle_phases IS NULL) OR (jsonb_typeof(cycle_phases) = 'array'::text))),
    CONSTRAINT process_cost_records_labor_cost_per_part_check CHECK (((labor_cost_per_part IS NULL) OR (labor_cost_per_part >= (0)::numeric))),
    CONSTRAINT process_cost_records_machine_cost_per_part_check CHECK (((machine_cost_per_part IS NULL) OR (machine_cost_per_part >= (0)::numeric))),
    CONSTRAINT process_cost_records_other_cost_per_part_check CHECK (((other_cost_per_part IS NULL) OR (other_cost_per_part >= (0)::numeric)))
);

CREATE TABLE public.process_material_groups (
    process_group text NOT NULL,
    material_group text NOT NULL
);

CREATE TABLE public.process_planning_specifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bom_item_id uuid NOT NULL,
    project_id uuid NOT NULL,
    tolerance_grade character varying(50) DEFAULT 'IT8'::character varying,
    surface_finish character varying(100) DEFAULT 'Ra 3.2 μm'::character varying,
    heat_treatment character varying(100) DEFAULT 'As Required'::character varying,
    hardness character varying(50),
    manufacturing_method character varying(100),
    tooling_required text,
    special_instructions text,
    coating_specification character varying(100),
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE VIEW public.process_planning_with_bom_details WITH (security_invoker='true') AS
 SELECT pps.id,
    pps.bom_item_id,
    pps.project_id,
    pps.tolerance_grade,
    pps.surface_finish,
    pps.heat_treatment,
    pps.hardness,
    pps.manufacturing_method,
    pps.tooling_required,
    pps.special_instructions,
    pps.coating_specification,
    pps.created_by,
    pps.updated_by,
    pps.created_at,
    pps.updated_at,
    bi.name AS bom_item_name,
    bi.part_number,
    bi.description AS bom_item_description,
    bi.item_type,
    bi.material,
    bi.material_grade,
    bi.quantity,
    bi.annual_volume,
    bi.unit,
    bi.max_length,
    bi.max_width,
    bi.max_height,
    bi.weight,
    bi.unit_cost
   FROM (public.process_planning_specifications pps
     JOIN public.bom_items bi ON ((pps.bom_item_id = bi.id)));

CREATE TABLE public.process_reference_tables (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    process_id uuid NOT NULL,
    table_name text NOT NULL,
    table_description text,
    column_definitions jsonb DEFAULT '[]'::jsonb NOT NULL,
    display_order integer DEFAULT 0,
    is_editable boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.process_subtasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    production_lot_id uuid,
    task_name character varying(255) NOT NULL,
    description text,
    status character varying(50) DEFAULT 'pending'::character varying,
    assigned_to character varying(255),
    due_date date,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    production_process_id uuid,
    task_sequence integer DEFAULT 1 NOT NULL,
    planned_start_date timestamp with time zone,
    planned_end_date timestamp with time zone,
    actual_start_date timestamp with time zone,
    actual_end_date timestamp with time zone,
    assigned_operator character varying(255),
    operator_name character varying(255),
    notes text,
    quality_check_required boolean DEFAULT false,
    quality_status character varying(50) DEFAULT 'pending'::character varying,
    created_by uuid,
    estimated_duration_hours numeric(8,2),
    CONSTRAINT process_subtasks_status_check CHECK (((status)::text = ANY (ARRAY[('PENDING'::character varying)::text, ('IN_PROGRESS'::character varying)::text, ('COMPLETED'::character varying)::text, ('BLOCKED'::character varying)::text, ('pending'::character varying)::text, ('in_progress'::character varying)::text, ('completed'::character varying)::text, ('blocked'::character varying)::text])))
);

CREATE TABLE public.process_table_rows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    table_id uuid NOT NULL,
    row_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    row_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.process_taxonomy (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    process_group character varying(100) NOT NULL,
    process_name character varying(150) NOT NULL,
    machine_class character varying(100),
    roadmap_status character varying(20) DEFAULT 'not_modeled'::character varying NOT NULL,
    default_machine_name character varying(200),
    default_tool_shop_name character varying(200),
    is_active boolean DEFAULT true NOT NULL,
    display_order integer DEFAULT 0 NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    organization_id uuid,
    machining_route_role character varying(30),
    CONSTRAINT chk_machining_route_role CHECK (((machining_route_role)::text = ANY (ARRAY[('primary_milling'::character varying)::text, ('primary_turning'::character varying)::text, ('primary_routing'::character varying)::text, ('secondary_operation'::character varying)::text, ('inspection'::character varying)::text]))),
    CONSTRAINT process_taxonomy_roadmap_status_check CHECK (((roadmap_status)::text = ANY (ARRAY[('production'::character varying)::text, ('thin'::character varying)::text, ('unwired'::character varying)::text, ('not_modeled'::character varying)::text, ('non_mfg'::character varying)::text])))
);

CREATE TABLE public.process_taxonomy_aliases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    canonical_process_id uuid NOT NULL,
    alias character varying(150) NOT NULL,
    source character varying(50) NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    organization_id uuid,
    CONSTRAINT process_taxonomy_aliases_source_check CHECK (((source)::text = ANY (ARRAY[('process_operations_json'::character varying)::text, ('mhr_benchmark_category'::character varying)::text, ('process_calculator_mappings_operation'::character varying)::text, ('manual'::character varying)::text])))
);

CREATE TABLE public.process_taxonomy_operations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    canonical_process_id uuid NOT NULL,
    operation_category character varying(150),
    feature_type character varying(100),
    raw_compound_string text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    organization_id uuid
);

CREATE TABLE public.processes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    process_name character varying(255) NOT NULL,
    process_group character varying(255),
    process_route character varying(255),
    description text,
    is_global boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    process_category character varying(100)
);

CREATE TABLE public.procured_parts_cost_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bom_item_id uuid NOT NULL,
    user_id uuid NOT NULL,
    part_name character varying(255) NOT NULL,
    part_number character varying(100),
    supplier_name character varying(255),
    supplier_id uuid,
    unit_cost numeric(15,4) DEFAULT 0 NOT NULL,
    quantity numeric(15,4) DEFAULT 1 NOT NULL,
    scrap_percentage numeric(5,2) DEFAULT 0,
    defect_rate_percentage numeric(5,2) DEFAULT 0,
    overhead_percentage numeric(5,2) DEFAULT 0,
    freight_cost numeric(15,4) DEFAULT 0,
    duty_cost numeric(15,4) DEFAULT 0,
    base_cost numeric(15,4) DEFAULT 0 NOT NULL,
    scrap_adjustment numeric(15,4) DEFAULT 0,
    defect_adjustment numeric(15,4) DEFAULT 0,
    overhead_cost numeric(15,4) DEFAULT 0,
    total_cost numeric(15,4) DEFAULT 0 NOT NULL,
    moq numeric(15,4),
    lead_time_days integer,
    currency character varying(10) DEFAULT 'USD'::character varying,
    cost_breakdown jsonb DEFAULT '{}'::jsonb,
    notes text,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    organization_id uuid,
    cost_currency_basis text DEFAULT 'legacy_unverified'::text NOT NULL,
    cost_currency_local character varying(3),
    cost_fx_rate_from_local numeric(18,8),
    CONSTRAINT ck_ppcr_cost_currency_basis CHECK ((cost_currency_basis = ANY (ARRAY['legacy_unverified'::text, 'converted'::text, 'local'::text]))),
    CONSTRAINT ck_ppcr_currency_traceable CHECK ((((cost_currency_basis <> 'converted'::text) OR ((cost_currency_local IS NOT NULL) AND (cost_fx_rate_from_local IS NOT NULL))) AND ((cost_currency_basis <> 'local'::text) OR ((cost_currency_local IS NOT NULL) AND ((currency)::text = (cost_currency_local)::text))))),
    CONSTRAINT positive_quantity CHECK ((quantity > (0)::numeric)),
    CONSTRAINT positive_total_cost CHECK ((total_cost >= (0)::numeric)),
    CONSTRAINT positive_unit_cost CHECK ((unit_cost >= (0)::numeric)),
    CONSTRAINT valid_defect CHECK (((defect_rate_percentage >= (0)::numeric) AND (defect_rate_percentage <= (100)::numeric))),
    CONSTRAINT valid_overhead CHECK (((overhead_percentage >= (0)::numeric) AND (overhead_percentage <= (1000)::numeric))),
    CONSTRAINT valid_scrap CHECK (((scrap_percentage >= (0)::numeric) AND (scrap_percentage <= (100)::numeric)))
);

CREATE TABLE public.production_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lot_id uuid NOT NULL,
    process_id uuid,
    process_name character varying(255),
    entry_date date NOT NULL,
    shift character varying(50) DEFAULT 'day'::character varying NOT NULL,
    target_quantity integer DEFAULT 0 NOT NULL,
    produced_quantity integer DEFAULT 0 NOT NULL,
    rejected_quantity integer DEFAULT 0 NOT NULL,
    rework_quantity integer DEFAULT 0 NOT NULL,
    downtime_minutes integer DEFAULT 0 NOT NULL,
    downtime_reason text,
    quality_issues text,
    operator_notes text,
    entered_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.production_lot_bom_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    production_lot_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.production_lot_materials (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    production_lot_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    required_quantity numeric(12,3) NOT NULL,
    ordered_quantity numeric(12,3) DEFAULT 0,
    received_quantity numeric(12,3) DEFAULT 0,
    inspected_quantity numeric(12,3) DEFAULT 0,
    approved_quantity numeric(12,3) DEFAULT 0,
    rejected_quantity numeric(12,3) DEFAULT 0,
    consumed_quantity numeric(12,3) DEFAULT 0,
    material_status character varying(50) DEFAULT 'planning'::character varying,
    assigned_vendor_id uuid,
    unit_cost numeric(10,2) DEFAULT 0,
    total_cost numeric(15,2) DEFAULT 0,
    estimated_cost numeric(15,2) DEFAULT 0,
    actual_cost numeric(15,2),
    expected_delivery_date date,
    actual_delivery_date date,
    received_date date,
    inspection_date date,
    approval_date date,
    specifications text,
    criticality character varying(20) DEFAULT 'medium'::character varying,
    lead_time_days integer DEFAULT 0,
    buffer_stock numeric(10,3) DEFAULT 0,
    reorder_point numeric(10,3) DEFAULT 0,
    batch_number character varying(100),
    lot_number character varying(100),
    storage_location character varying(255),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT production_lot_materials_criticality_check CHECK (((criticality)::text = ANY (ARRAY[('low'::character varying)::text, ('medium'::character varying)::text, ('high'::character varying)::text, ('critical'::character varying)::text]))),
    CONSTRAINT production_lot_materials_material_status_check CHECK (((material_status)::text = ANY (ARRAY[('planning'::character varying)::text, ('ordered'::character varying)::text, ('shipped'::character varying)::text, ('received'::character varying)::text, ('inspected'::character varying)::text, ('approved'::character varying)::text, ('in_use'::character varying)::text, ('depleted'::character varying)::text]))),
    CONSTRAINT production_lot_materials_required_quantity_check CHECK ((required_quantity > (0)::numeric))
);

CREATE TABLE public.production_lots (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    lot_number character varying(255) NOT NULL,
    lot_type character varying(50) DEFAULT 'standard'::character varying,
    bom_id uuid NOT NULL,
    project_id uuid,
    production_quantity integer NOT NULL,
    status character varying(50) DEFAULT 'planned'::character varying,
    priority character varying(20) DEFAULT 'medium'::character varying,
    total_estimated_cost numeric(15,2) DEFAULT 0,
    total_actual_cost numeric(15,2) DEFAULT 0,
    total_material_cost numeric(15,2) DEFAULT 0,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    user_id uuid,
    planned_start_date date,
    planned_end_date date,
    created_by uuid,
    total_process_cost numeric(15,2) DEFAULT 0,
    remarks text,
    organization_id uuid,
    CONSTRAINT production_lots_lot_type_check CHECK (((lot_type)::text = ANY (ARRAY[('standard'::character varying)::text, ('prototype'::character varying)::text, ('rework'::character varying)::text, ('urgent'::character varying)::text]))),
    CONSTRAINT production_lots_priority_check CHECK (((priority)::text = ANY (ARRAY[('low'::character varying)::text, ('medium'::character varying)::text, ('high'::character varying)::text, ('urgent'::character varying)::text]))),
    CONSTRAINT production_lots_production_quantity_check CHECK ((production_quantity > 0)),
    CONSTRAINT production_lots_status_check CHECK (((status)::text = ANY (ARRAY[('planned'::character varying)::text, ('materials_ordered'::character varying)::text, ('in_production'::character varying)::text, ('completed'::character varying)::text, ('cancelled'::character varying)::text, ('on_hold'::character varying)::text])))
);

CREATE TABLE public.production_material_alerts (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    production_lot_id uuid NOT NULL,
    production_lot_material_id uuid,
    production_process_id uuid,
    alert_type character varying(50) NOT NULL,
    severity character varying(20) NOT NULL,
    source character varying(20) NOT NULL,
    title character varying(255) NOT NULL,
    message text NOT NULL,
    impact_description text,
    suggested_action text,
    status character varying(20) DEFAULT 'active'::character varying,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    resolution_notes text,
    affected_processes jsonb DEFAULT '[]'::jsonb,
    affected_materials jsonb DEFAULT '[]'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT production_material_alerts_alert_type_check CHECK (((alert_type)::text = ANY (ARRAY[('delay'::character varying)::text, ('shortage'::character varying)::text, ('quality'::character varying)::text, ('reorder'::character varying)::text, ('expiry'::character varying)::text, ('process_blocked'::character varying)::text, ('vendor_issue'::character varying)::text]))),
    CONSTRAINT production_material_alerts_severity_check CHECK (((severity)::text = ANY (ARRAY[('low'::character varying)::text, ('medium'::character varying)::text, ('high'::character varying)::text, ('critical'::character varying)::text]))),
    CONSTRAINT production_material_alerts_source_check CHECK (((source)::text = ANY (ARRAY[('monitoring'::character varying)::text, ('bom'::character varying)::text, ('system'::character varying)::text, ('manual'::character varying)::text]))),
    CONSTRAINT production_material_alerts_status_check CHECK (((status)::text = ANY (ARRAY[('active'::character varying)::text, ('acknowledged'::character varying)::text, ('resolved'::character varying)::text, ('dismissed'::character varying)::text])))
);

CREATE TABLE public.production_monitoring_metrics (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    production_lot_id uuid NOT NULL,
    production_process_id uuid,
    metric_date date NOT NULL,
    metric_type character varying(50) NOT NULL,
    planned_output integer DEFAULT 0,
    actual_output integer DEFAULT 0,
    accepted_output integer DEFAULT 0,
    rejected_output integer DEFAULT 0,
    rework_output integer DEFAULT 0,
    quality_rate numeric(5,2) DEFAULT 0,
    first_pass_yield numeric(5,2) DEFAULT 0,
    defect_rate numeric(5,2) DEFAULT 0,
    efficiency_percentage numeric(5,2) DEFAULT 0,
    utilization_rate numeric(5,2) DEFAULT 0,
    throughput_rate numeric(10,2) DEFAULT 0,
    planned_hours numeric(8,2) DEFAULT 0,
    actual_hours numeric(8,2) DEFAULT 0,
    downtime_hours numeric(8,2) DEFAULT 0,
    downtime_reason text,
    material_efficiency numeric(5,2) DEFAULT 0,
    waste_percentage numeric(5,2) DEFAULT 0,
    shift character varying(50),
    operator_count integer DEFAULT 1,
    notes text,
    recorded_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT production_monitoring_metrics_metric_type_check CHECK (((metric_type)::text = ANY (ARRAY[('production_output'::character varying)::text, ('quality_rate'::character varying)::text, ('efficiency'::character varying)::text, ('downtime'::character varying)::text, ('material_consumption'::character varying)::text])))
);

CREATE TABLE public.production_processes (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    production_lot_id uuid NOT NULL,
    process_name character varying(255) NOT NULL,
    process_sequence integer NOT NULL,
    description text,
    status character varying(50) DEFAULT 'pending'::character varying,
    actual_start_date date,
    actual_end_date date,
    completion_percentage numeric(5,2) DEFAULT 0,
    estimated_hours numeric(8,2) DEFAULT 0,
    actual_hours numeric(8,2) DEFAULT 0,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    quality_check_required boolean DEFAULT true,
    assigned_department character varying(255),
    machine_allocation text[],
    depends_on_process_id uuid,
    process_id uuid,
    remarks text,
    responsible_person character varying(255),
    planned_start_date timestamp with time zone,
    planned_end_date timestamp with time zone,
    quality_status character varying(50) DEFAULT 'pending'::character varying,
    CONSTRAINT production_processes_completion_percentage_check CHECK (((completion_percentage >= (0)::numeric) AND (completion_percentage <= (100)::numeric))),
    CONSTRAINT production_processes_quality_status_check CHECK (((quality_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('in_progress'::character varying)::text, ('passed'::character varying)::text, ('failed'::character varying)::text, ('rework_required'::character varying)::text]))),
    CONSTRAINT production_processes_status_check CHECK (((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('in_progress'::character varying)::text, ('completed'::character varying)::text, ('on_hold'::character varying)::text, ('cancelled'::character varying)::text])))
);

CREATE TABLE public.project_team_members (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    project_id uuid NOT NULL,
    user_id text NOT NULL,
    role character varying(50) DEFAULT 'member'::character varying,
    added_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    email text,
    CONSTRAINT project_team_members_role_check CHECK (((role)::text = ANY (ARRAY[('owner'::character varying)::text, ('admin'::character varying)::text, ('member'::character varying)::text, ('viewer'::character varying)::text, ('project_manager'::character varying)::text, ('design_engineer'::character varying)::text, ('manufacturing_engineer'::character varying)::text, ('procurement_manager'::character varying)::text, ('quality_engineer'::character varying)::text, ('finance_analyst'::character varying)::text])))
);

CREATE TABLE public.projects (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    user_id uuid NOT NULL,
    organization_id uuid,
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    quoted_cost numeric(10,2),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    country text,
    state text,
    city text,
    industry text,
    estimated_annual_volume integer,
    target_bom_cost numeric(12,2),
    target_bom_cost_currency text,
    project_name character varying(255),
    budget numeric(15,2),
    start_date date,
    end_date date,
    CONSTRAINT projects_budget_positive CHECK (((budget IS NULL) OR (budget > (0)::numeric))),
    CONSTRAINT projects_status_check CHECK (((status)::text = ANY (ARRAY[('draft'::character varying)::text, ('active'::character varying)::text, ('completed'::character varying)::text, ('on_hold'::character varying)::text, ('cancelled'::character varying)::text]))),
    CONSTRAINT projects_valid_dates CHECK (((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date)))
);

CREATE TABLE public.quality_approved_items (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    bom_item_id uuid,
    approved_quantity numeric DEFAULT 0 NOT NULL,
    approval_status character varying(50) DEFAULT 'approved'::character varying NOT NULL,
    approval_notes text,
    delivery_ready boolean DEFAULT false NOT NULL,
    delivery_ready_date timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone,
    qc_certificate_number character varying(100),
    quality_grade character varying(10) DEFAULT 'A'::character varying,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    batch_number character varying(100),
    inspection_id uuid,
    actual_weight_kg numeric(10,3),
    actual_dimensions_cm jsonb,
    organization_id uuid
);

CREATE TABLE public.quality_inspection_results (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    inspection_id uuid NOT NULL,
    description text,
    result character varying(20),
    notes text,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    organization_id uuid
);

CREATE TABLE public.quality_inspections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    type character varying(100) DEFAULT 'first-article'::character varying,
    status character varying(50) DEFAULT 'planned'::character varying,
    project_id uuid,
    bom_id uuid,
    inspector character varying(255),
    planned_date timestamp with time zone,
    actual_start_date timestamp with time zone,
    actual_end_date timestamp with time zone,
    selected_items jsonb DEFAULT '[]'::jsonb,
    quality_standards jsonb DEFAULT '[]'::jsonb,
    checklist jsonb DEFAULT '[]'::jsonb,
    overall_result character varying(20),
    notes text,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    rejected_by uuid,
    rejected_at timestamp with time zone,
    rejection_reason text,
    approved_by_name text,
    rejected_by_name text,
    lot_id uuid,
    organization_id uuid
);

CREATE TABLE public.quality_non_conformances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    inspection_id uuid NOT NULL,
    description text NOT NULL,
    status character varying(50) DEFAULT 'open'::character varying,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    organization_id uuid
);

CREATE TABLE public.quality_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    plan_key text NOT NULL,
    display_name text NOT NULL,
    fai boolean DEFAULT true NOT NULL,
    in_process_per_n integer NOT NULL,
    final_per_n integer NOT NULL,
    final_check_min numeric NOT NULL,
    description text,
    is_system boolean DEFAULT true NOT NULL,
    owner_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT quality_plans_final_per_n_check CHECK ((final_per_n >= 1)),
    CONSTRAINT quality_plans_in_process_per_n_check CHECK ((in_process_per_n >= 1))
);

CREATE TABLE public.raw_material_cost_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bom_item_id uuid NOT NULL,
    user_id uuid NOT NULL,
    material_category_id character varying(50),
    material_type_id character varying(50),
    material_id character varying(50),
    material_name character varying(255),
    material_category character varying(255),
    material_type character varying(255),
    material_group character varying(255),
    material_description character varying(255),
    country character varying(255),
    quarter character varying(10),
    material_cost_id character varying(50),
    cost_name character varying(255),
    unit_cost numeric(18,6) DEFAULT 0 NOT NULL,
    reclaim_rate numeric(18,6) DEFAULT 0,
    uom character varying(20) DEFAULT 'KG'::character varying,
    gross_usage numeric(15,4) DEFAULT 0 NOT NULL,
    net_usage numeric(15,4) DEFAULT 0 NOT NULL,
    scrap numeric(5,2) DEFAULT 0,
    overhead numeric(5,2) DEFAULT 0,
    total_cost numeric(18,6) DEFAULT 0,
    gross_material_cost numeric(18,6) DEFAULT 0,
    reclaim_value numeric(18,6) DEFAULT 0,
    net_material_cost numeric(18,6) DEFAULT 0,
    scrap_adjustment numeric(18,6) DEFAULT 0,
    overhead_cost numeric(18,6) DEFAULT 0,
    total_cost_per_unit numeric(18,6) DEFAULT 0,
    effective_cost_per_unit numeric(18,6) DEFAULT 0,
    material_utilization_rate numeric(5,2) DEFAULT 0,
    scrap_rate numeric(5,2) DEFAULT 0,
    calculation_breakdown jsonb DEFAULT '{}'::jsonb,
    process_route_id uuid,
    project_id uuid,
    notes text,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    gross_usage_is_overridden boolean DEFAULT false NOT NULL,
    gross_usage_override_reason text,
    net_usage_is_overridden boolean DEFAULT false NOT NULL,
    net_usage_override_reason text,
    organization_id uuid,
    currency character varying(3),
    cost_currency_basis text DEFAULT 'legacy_unverified'::text NOT NULL,
    cost_currency_local character varying(3),
    cost_fx_rate_from_local numeric(18,8),
    stock_label text,
    engine_unit_cost_usd numeric,
    CONSTRAINT ck_rmcr_cost_currency_basis CHECK ((cost_currency_basis = ANY (ARRAY['legacy_unverified'::text, 'converted'::text, 'local'::text]))),
    CONSTRAINT ck_rmcr_currency_traceable CHECK ((((cost_currency_basis <> 'converted'::text) OR ((cost_currency_local IS NOT NULL) AND (cost_fx_rate_from_local IS NOT NULL))) AND ((cost_currency_basis <> 'local'::text) OR ((cost_currency_local IS NOT NULL) AND ((currency)::text = (cost_currency_local)::text))))),
    CONSTRAINT positive_gross_usage CHECK ((gross_usage >= (0)::numeric)),
    CONSTRAINT positive_net_usage CHECK ((net_usage >= (0)::numeric)),
    CONSTRAINT positive_total_cost CHECK ((total_cost >= (0)::numeric)),
    CONSTRAINT positive_unit_cost CHECK ((unit_cost >= (0)::numeric)),
    CONSTRAINT valid_overhead CHECK (((overhead >= (0)::numeric) AND (overhead <= (500)::numeric))),
    CONSTRAINT valid_scrap CHECK (((scrap >= (0)::numeric) AND (scrap <= (100)::numeric)))
);

CREATE TABLE public.raw_material_properties (
    raw_material_id uuid NOT NULL,
    property_key text NOT NULL,
    value_num numeric,
    value_text text,
    unit text,
    source_version character varying(20) NOT NULL
);

CREATE TABLE public.raw_materials (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    material_group character varying(255) NOT NULL,
    grade character varying(255) NOT NULL,
    name character varying(255),
    stock_form character varying(100),
    matl_state character varying(100),
    regrinding boolean DEFAULT false,
    regrinding_percentage numeric(5,2),
    clamping_pressure_mpa numeric(10,2),
    eject_deflection_temp_c numeric(10,2),
    melting_temp_c numeric(10,2),
    mold_temp_c numeric(10,2),
    density_kg_m3 numeric(10,2),
    specific_heat_melt numeric(10,4),
    thermal_conductivity_melt numeric(10,4),
    location character varying(100),
    cost numeric(15,4) DEFAULT 0,
    user_id uuid,
    organization_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    density numeric(10,4),
    ultimate_tensile_strength numeric(10,2),
    yield_tensile_strength numeric(10,2),
    shearing_strength numeric(10,2),
    astm_standard character varying(100),
    din_standard character varying(100),
    en_standard character varying(100),
    jis_standard character varying(100),
    shape character varying(100),
    material_type character varying(255),
    material_description text,
    currency character varying(10) DEFAULT 'USD'::character varying,
    cost_france numeric(15,4),
    cost_germany numeric(15,4),
    cost_w_europe numeric(15,4),
    cost_usa numeric(15,4),
    cost_india numeric(15,4),
    cost_e_europe numeric(15,4),
    cost_china numeric(15,4),
    country_code character(2) DEFAULT 'GL'::bpchar,
    material_form character varying(30),
    material_family character varying(30),
    price_source character varying(120) DEFAULT 'BENCHMARK'::character varying,
    price_version character varying(20) DEFAULT 'Q1-2025'::character varying,
    is_global boolean DEFAULT false NOT NULL,
    price_date date,
    last_updated timestamp with time zone DEFAULT now(),
    yield_factor numeric(5,4) DEFAULT 0.85,
    scrap_factor numeric(5,4) DEFAULT 0.05,
    purchase_uom character varying(20) DEFAULT 'kg'::character varying,
    minimum_order_qty numeric(10,2),
    co2_kg_per_kg numeric(8,4),
    recyclability_percent numeric(5,2),
    machinability_rating numeric(6,2),
    cost_mexico numeric(12,4),
    cost_uk numeric,
    cost_vietnam numeric,
    cut_code numeric(10,2),
    hardness numeric(10,2),
    hardness_system character varying(50),
    shear_strength_mpa numeric,
    uts_mpa numeric,
    yield_strength_mpa numeric,
    elastic_modulus_gpa numeric,
    poisson_ratio numeric,
    elongation_pct numeric,
    formability_rating character varying(20),
    weldability_rating character varying(20),
    punchability_rating character varying(20),
    electrical_conductivity_iacs_pct numeric,
    thermal_conductivity_w_mk numeric,
    strength_coeff_k_mpa numeric,
    strain_hardening_exponent_n numeric,
    lankford_coefficient_r numeric,
    milling_speed_m_min numeric,
    cure_time_min numeric,
    im_injection_pressure_max_mpa numeric,
    im_injection_pressure_min_mpa numeric,
    im_flow_length_ratio numeric,
    im_reference_material text,
    im_density_of_melt_kg_m3 numeric,
    usa_name character varying(255),
    din_name character varying(255),
    en_name character varying(255),
    gb_name character varying(255),
    jis_name character varying(255),
    description text,
    cost_units character varying(50),
    base_cost_per_unit_usd numeric(12,4),
    heat_of_fusion_j_kg numeric(14,2),
    specific_heat_rt_j_kg_k numeric(12,2),
    specific_heat_solidus_j_kg_k numeric(12,2),
    thermal_conductivity_w_m_c numeric(10,3),
    cooling_factor_s_mm numeric(10,4),
    ejection_temp_c numeric(8,2),
    injection_temp_c numeric(8,2),
    liquidus_temp_c numeric(8,2),
    solidus_temp_c numeric(8,2),
    yield_loss_factor numeric(6,3),
    data_source text,
    material_class text,
    extrusion_exit_speed_min_mm_s numeric,
    extrusion_exit_speed_max_mm_s numeric,
    price_family text,
    cost_india_kind text,
    cost_india_confidence text,
    cost_india_as_of date,
    cost_india_source text,
    cost_india_stale_since date,
    CONSTRAINT check_positive_clamping_pressure CHECK (((clamping_pressure_mpa IS NULL) OR (clamping_pressure_mpa >= (0)::numeric))),
    CONSTRAINT check_positive_cost CHECK (((cost IS NULL) OR (cost >= (0)::numeric))),
    CONSTRAINT check_positive_density CHECK (((density IS NULL) OR (density > (0)::numeric))),
    CONSTRAINT check_positive_eject_temp CHECK (((eject_deflection_temp_c IS NULL) OR (eject_deflection_temp_c >= (0)::numeric))),
    CONSTRAINT check_positive_melting_temp CHECK (((melting_temp_c IS NULL) OR (melting_temp_c >= (0)::numeric))),
    CONSTRAINT check_positive_mold_temp CHECK (((mold_temp_c IS NULL) OR (mold_temp_c >= (0)::numeric))),
    CONSTRAINT check_positive_shear CHECK (((shearing_strength IS NULL) OR (shearing_strength >= (0)::numeric))),
    CONSTRAINT check_positive_specific_heat CHECK (((specific_heat_melt IS NULL) OR (specific_heat_melt >= (0)::numeric))),
    CONSTRAINT check_positive_thermal_conductivity CHECK (((thermal_conductivity_melt IS NULL) OR (thermal_conductivity_melt >= (0)::numeric))),
    CONSTRAINT check_positive_uts CHECK (((ultimate_tensile_strength IS NULL) OR (ultimate_tensile_strength >= (0)::numeric))),
    CONSTRAINT check_positive_yts CHECK (((yield_tensile_strength IS NULL) OR (yield_tensile_strength >= (0)::numeric))),
    CONSTRAINT check_regrinding_percentage CHECK (((regrinding_percentage IS NULL) OR ((regrinding_percentage >= (0)::numeric) AND (regrinding_percentage <= (100)::numeric)))),
    CONSTRAINT check_regrinding_percentage_range CHECK (((regrinding_percentage IS NULL) OR ((regrinding_percentage >= (0)::numeric) AND (regrinding_percentage <= (100)::numeric)))),
    CONSTRAINT check_regrinding_values CHECK (((regrinding IS NULL) OR (regrinding = ANY (ARRAY[true, false, true, false, true, false])))),
    CONSTRAINT check_valid_currency CHECK (((currency IS NULL) OR ((currency)::text = ANY (ARRAY[('INR'::character varying)::text, ('USD'::character varying)::text, ('EUR'::character varying)::text, ('GBP'::character varying)::text, ('JPY'::character varying)::text, ('CNY'::character varying)::text, ('CAD'::character varying)::text, ('AUD'::character varying)::text, ('CHF'::character varying)::text, ('SEK'::character varying)::text])))),
    CONSTRAINT raw_materials_cost_india_confidence_check CHECK ((cost_india_confidence = ANY (ARRAY['listed'::text, 'derived'::text, 'estimate'::text]))),
    CONSTRAINT raw_materials_cost_india_kind_check CHECK ((cost_india_kind = ANY (ARRAY['market_benchmark'::text, 'estimated_regional'::text, 'supplier_quote'::text, 'customer_approved'::text]))),
    CONSTRAINT raw_materials_material_class_check CHECK (((material_class IS NULL) OR (material_class = ANY (ARRAY['Ferrous'::text, 'Non-Ferrous'::text, 'Plastic & Rubber'::text]))))
);

CREATE TABLE public.region_cost_inputs (
    location text NOT NULL,
    region text NOT NULL,
    currency character(3) NOT NULL,
    electricity_per_kwh numeric(10,4) NOT NULL,
    electricity_basis text NOT NULL,
    electricity_source text NOT NULL,
    rent_per_m2_month numeric(10,2) NOT NULL,
    rent_basis text NOT NULL,
    rent_source text NOT NULL,
    as_of date NOT NULL,
    CONSTRAINT region_cost_inputs_electricity_basis_check CHECK ((electricity_basis = ANY (ARRAY['listed'::text, 'derived'::text, 'estimate'::text]))),
    CONSTRAINT region_cost_inputs_electricity_per_kwh_check CHECK ((electricity_per_kwh > (0)::numeric)),
    CONSTRAINT region_cost_inputs_rent_basis_check CHECK ((rent_basis = ANY (ARRAY['listed'::text, 'derived'::text, 'estimate'::text]))),
    CONSTRAINT region_cost_inputs_rent_per_m2_month_check CHECK ((rent_per_m2_month > (0)::numeric))
);

CREATE TABLE public.region_labour_rates (
    location text NOT NULL,
    region text NOT NULL,
    wage_grade smallint NOT NULL,
    role text NOT NULL,
    currency character(3) NOT NULL,
    gross_per_month numeric(12,2) NOT NULL,
    burden_pct numeric(5,2) NOT NULL,
    productive_hours numeric(8,2) NOT NULL,
    rate_per_hour numeric(10,2) GENERATED ALWAYS AS (round((((gross_per_month * ((1)::numeric + (burden_pct / (100)::numeric))) * (12)::numeric) / productive_hours), 2)) STORED,
    basis text NOT NULL,
    source text NOT NULL,
    as_of date NOT NULL,
    CONSTRAINT region_labour_rates_basis_check CHECK ((basis = ANY (ARRAY['listed'::text, 'derived'::text, 'estimate'::text]))),
    CONSTRAINT region_labour_rates_burden_pct_check CHECK ((burden_pct >= (0)::numeric)),
    CONSTRAINT region_labour_rates_gross_per_month_check CHECK ((gross_per_month > (0)::numeric)),
    CONSTRAINT region_labour_rates_productive_hours_check CHECK ((productive_hours > (0)::numeric)),
    CONSTRAINT region_labour_rates_wage_grade_check CHECK (((wage_grade >= 0) AND (wage_grade <= 5)))
);

CREATE TABLE public.remarks_and_issues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    production_lot_id uuid,
    bom_item_id uuid,
    remark_type character varying(50) DEFAULT 'general'::character varying,
    title character varying(255),
    description text,
    status character varying(50) DEFAULT 'open'::character varying,
    priority character varying(20) DEFAULT 'medium'::character varying,
    assigned_to character varying(255),
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    lot_id uuid,
    reported_date timestamp with time zone DEFAULT now() NOT NULL,
    due_date timestamp with time zone,
    resolved_date timestamp with time zone,
    resolution_notes text,
    impact_level character varying(20),
    estimated_delay_hours integer DEFAULT 0,
    actual_delay_hours integer DEFAULT 0,
    tags text[],
    attachments jsonb DEFAULT '[]'::jsonb,
    applies_to character varying(20),
    bom_part_id uuid,
    subtask_id uuid,
    context_reference character varying(255),
    created_by uuid,
    process_id uuid,
    CONSTRAINT remarks_and_issues_applies_to_check CHECK (((applies_to)::text = ANY (ARRAY[('LOT'::character varying)::text, ('PROCESS'::character varying)::text, ('SUBTASK'::character varying)::text, ('BOM_PART'::character varying)::text]))),
    CONSTRAINT remarks_and_issues_impact_level_check CHECK (((impact_level)::text = ANY (ARRAY[('LOW'::character varying)::text, ('MEDIUM'::character varying)::text, ('HIGH'::character varying)::text, ('CRITICAL'::character varying)::text])))
);

CREATE TABLE public.remarks_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    remark_id uuid,
    comment_text text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    author_id uuid,
    author_name character varying(255),
    parent_comment_id uuid,
    thread_level integer DEFAULT 0,
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.rfq_email_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rfq_id uuid,
    vendor_id uuid,
    email text,
    status text NOT NULL,
    error_message text,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    opened_at timestamp with time zone,
    clicked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT rfq_email_logs_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'failed'::text, 'bounced'::text, 'opened'::text, 'clicked'::text])))
);

CREATE TABLE public.rfq_email_quota (
    organization_id uuid NOT NULL,
    day date NOT NULL,
    sent integer DEFAULT 0 NOT NULL,
    CONSTRAINT rfq_email_quota_sent_check CHECK ((sent >= 0))
);

CREATE TABLE public.rfq_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    project_id uuid,
    rfq_name character varying(255) NOT NULL,
    rfq_number character varying(100) NOT NULL,
    bom_item_ids uuid[] NOT NULL,
    vendor_ids uuid[] NOT NULL,
    quote_deadline date,
    selection_type character varying(50),
    buyer_name character varying(255),
    email_body text,
    email_subject character varying(500),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    sent_at timestamp without time zone,
    closed_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    organization_id uuid,
    CONSTRAINT rfq_records_selection_type_check CHECK (((selection_type)::text = ANY (ARRAY[('single'::character varying)::text, ('multiple'::character varying)::text, ('competitive'::character varying)::text]))),
    CONSTRAINT rfq_records_status_check CHECK (((status)::text = ANY (ARRAY[('draft'::character varying)::text, ('sent'::character varying)::text, ('responses_received'::character varying)::text, ('evaluated'::character varying)::text, ('closed'::character varying)::text])))
);

CREATE TABLE public.rfq_responses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rfq_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    bom_item_id uuid,
    quoted_price numeric(15,2),
    quoted_lead_time_days integer,
    moq numeric(10,2),
    currency character varying(10) DEFAULT 'USD'::character varying,
    payment_terms character varying(255),
    validity_date date,
    quote_document_url text,
    technical_document_url text,
    response_status character varying(50) DEFAULT 'pending'::character varying,
    received_at timestamp without time zone,
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT rfq_responses_response_status_check CHECK (((response_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('received'::character varying)::text, ('accepted'::character varying)::text, ('rejected'::character varying)::text])))
);

CREATE TABLE public.rfq_tracking (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rfq_id uuid NOT NULL,
    user_id uuid NOT NULL,
    project_id uuid,
    rfq_name text NOT NULL,
    rfq_number text NOT NULL,
    status text DEFAULT 'sent'::text NOT NULL,
    vendor_count integer DEFAULT 0 NOT NULL,
    part_count integer DEFAULT 0 NOT NULL,
    response_count integer DEFAULT 0 NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    first_response_at timestamp with time zone,
    last_response_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    organization_id uuid,
    CONSTRAINT rfq_tracking_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'responded'::text, 'evaluated'::text, 'completed'::text, 'cancelled'::text])))
);

CREATE TABLE public.rfq_tracking_parts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rfq_tracking_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    part_number text NOT NULL,
    description text,
    process text NOT NULL,
    quantity integer DEFAULT 1,
    file_2d_path text,
    file_3d_path text,
    has_2d_file boolean GENERATED ALWAYS AS ((file_2d_path IS NOT NULL)) STORED,
    has_3d_file boolean GENERATED ALWAYS AS ((file_3d_path IS NOT NULL)) STORED,
    created_at timestamp with time zone DEFAULT now(),
    organization_id uuid
);

CREATE TABLE public.rfq_tracking_vendors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rfq_tracking_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    vendor_name text NOT NULL,
    vendor_email text,
    responded boolean DEFAULT false,
    response_received_at timestamp with time zone,
    quote_amount numeric(15,2),
    lead_time_days integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    organization_id uuid
);

CREATE VIEW public.rfq_tracking_summary WITH (security_invoker='true') AS
 SELECT rt.id,
    rt.rfq_id,
    rt.user_id,
    rt.project_id,
    rt.rfq_name,
    rt.rfq_number,
    rt.status,
    rt.vendor_count,
    rt.part_count,
    rt.response_count,
    rt.sent_at,
    rt.first_response_at,
    rt.last_response_at,
    rt.completed_at,
    COALESCE(json_agg(DISTINCT jsonb_build_object('vendor_id', rtv.vendor_id, 'vendor_name', rtv.vendor_name, 'vendor_email', rtv.vendor_email, 'responded', rtv.responded, 'response_received_at', rtv.response_received_at, 'quote_amount', rtv.quote_amount, 'lead_time_days', rtv.lead_time_days)) FILTER (WHERE (rtv.vendor_id IS NOT NULL)), '[]'::json) AS vendors,
    COALESCE(json_agg(DISTINCT jsonb_build_object('bom_item_id', rtp.bom_item_id, 'part_number', rtp.part_number, 'description', rtp.description, 'process', rtp.process, 'quantity', rtp.quantity, 'file_2d_path', rtp.file_2d_path, 'file_3d_path', rtp.file_3d_path, 'has_2d_file', rtp.has_2d_file, 'has_3d_file', rtp.has_3d_file)) FILTER (WHERE (rtp.bom_item_id IS NOT NULL)), '[]'::json) AS parts
   FROM ((public.rfq_tracking rt
     LEFT JOIN public.rfq_tracking_vendors rtv ON ((rt.id = rtv.rfq_tracking_id)))
     LEFT JOIN public.rfq_tracking_parts rtp ON ((rt.id = rtp.rfq_tracking_id)))
  GROUP BY rt.id, rt.rfq_id, rt.user_id, rt.project_id, rt.rfq_name, rt.rfq_number, rt.status, rt.vendor_count, rt.part_count, rt.response_count, rt.sent_at, rt.first_response_at, rt.last_response_at, rt.completed_at;

CREATE TABLE public.sm_lookup_handling_time (
    id integer NOT NULL,
    row_num integer NOT NULL,
    weight_max_kg numeric NOT NULL,
    handling_min numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_handling_time_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_handling_time_id_seq OWNED BY public.sm_lookup_handling_time.id;

CREATE TABLE public.sm_lookup_inspection_time (
    id integer NOT NULL,
    complexity character varying(10) NOT NULL,
    inspection_min numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_inspection_time_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_inspection_time_id_seq OWNED BY public.sm_lookup_inspection_time.id;

CREATE TABLE public.sm_lookup_laser_cut (
    id integer NOT NULL,
    material character varying(50) NOT NULL,
    thickness_mm numeric NOT NULL,
    kerf_mm numeric,
    laser_power_w integer NOT NULL,
    cutting_speed_m_per_min numeric,
    created_at timestamp with time zone DEFAULT now(),
    pierce_time_min numeric,
    laser_technology character varying(10) DEFAULT 'fiber'::character varying NOT NULL,
    CONSTRAINT sm_lookup_laser_cut_technology_check CHECK (((laser_technology)::text = ANY (ARRAY[('fiber'::character varying)::text, ('co2'::character varying)::text])))
);

CREATE SEQUENCE public.sm_lookup_laser_cut_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_laser_cut_id_seq OWNED BY public.sm_lookup_laser_cut.id;

CREATE TABLE public.sm_lookup_manual_stroke (
    id integer NOT NULL,
    thickness_mm numeric NOT NULL,
    tonnage numeric NOT NULL,
    complexity character varying(10) NOT NULL,
    stroke_time_sec numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_manual_stroke_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_manual_stroke_id_seq OWNED BY public.sm_lookup_manual_stroke.id;

CREATE TABLE public.sm_lookup_op_setup_time (
    id integer NOT NULL,
    operation character varying(30) NOT NULL,
    setup_min numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_op_setup_time_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_op_setup_time_id_seq OWNED BY public.sm_lookup_op_setup_time.id;

CREATE TABLE public.sm_lookup_pem_hardware (
    id integer NOT NULL,
    hole_diameter_mm numeric NOT NULL,
    sheet_thickness_mm numeric NOT NULL,
    pem_part_spec character varying(50) NOT NULL,
    insertion_cycle_sec numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_pem_hardware_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_pem_hardware_id_seq OWNED BY public.sm_lookup_pem_hardware.id;

CREATE TABLE public.sm_lookup_roll_forming (
    id integer NOT NULL,
    line_speed_m_min numeric(8,2) NOT NULL,
    setup_time_min numeric(8,2) NOT NULL,
    source text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.sm_lookup_roll_forming_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_roll_forming_id_seq OWNED BY public.sm_lookup_roll_forming.id;

CREATE TABLE public.sm_lookup_sampling_plan (
    id integer NOT NULL,
    batch_size_from integer NOT NULL,
    batch_size_to integer NOT NULL,
    sample_qty_l1 integer,
    sample_qty_l2 integer,
    sample_qty_l3 integer,
    sampling_pct_l1 numeric,
    sampling_pct_l2 numeric,
    sampling_pct_l3 numeric,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_sampling_plan_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_sampling_plan_id_seq OWNED BY public.sm_lookup_sampling_plan.id;

CREATE TABLE public.sm_lookup_stroke_rate (
    id integer NOT NULL,
    tonnage numeric NOT NULL,
    eff_simple numeric NOT NULL,
    eff_inter numeric NOT NULL,
    eff_complex numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_stroke_rate_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_stroke_rate_id_seq OWNED BY public.sm_lookup_stroke_rate.id;

CREATE TABLE public.sm_lookup_tool_setup (
    id integer NOT NULL,
    setup_type character varying(10) NOT NULL,
    key_value numeric NOT NULL,
    loading_time_min numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_tool_setup_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_tool_setup_id_seq OWNED BY public.sm_lookup_tool_setup.id;

CREATE TABLE public.sm_lookup_tooling_component_costs (
    id integer NOT NULL,
    component_name character varying(100) NOT NULL,
    model character varying(50),
    size_mm numeric,
    cost_usd numeric NOT NULL,
    weight_kg numeric,
    machining_hours numeric,
    wire_edm_hours numeric,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.sm_lookup_tooling_component_costs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_tooling_component_costs_id_seq OWNED BY public.sm_lookup_tooling_component_costs.id;

CREATE TABLE public.sm_lookup_turret_punch (
    id integer NOT NULL,
    thickness_mm numeric NOT NULL,
    hits_per_min numeric NOT NULL,
    nibble_mm_per_min numeric,
    tool_change_sec numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_turret_punch_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_turret_punch_id_seq OWNED BY public.sm_lookup_turret_punch.id;

CREATE TABLE public.sm_lookup_waterjet_abrasive_rate (
    id integer NOT NULL,
    pump_tier character varying(30) DEFAULT '50hp_60kpsi'::character varying NOT NULL,
    abrasive_kg_per_min numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_waterjet_abrasive_rate_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_waterjet_abrasive_rate_id_seq OWNED BY public.sm_lookup_waterjet_abrasive_rate.id;

CREATE TABLE public.sm_lookup_waterjet_cut (
    id integer NOT NULL,
    material character varying(50) NOT NULL,
    thickness_mm numeric NOT NULL,
    kerf_mm numeric,
    cutting_speed_mm_per_min numeric,
    pierce_time_sec numeric,
    created_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_lookup_waterjet_cut_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_lookup_waterjet_cut_id_seq OWNED BY public.sm_lookup_waterjet_cut.id;

CREATE VIEW public.sm_material_usage_reference WITH (security_invoker='true') AS
 SELECT id,
    grade,
    material_type,
    density_kg_m3,
    shear_strength_mpa
   FROM public.raw_materials
  ORDER BY grade;

CREATE TABLE public.sm_reference_data (
    id integer NOT NULL,
    category character varying(20) NOT NULL,
    source_region character varying(20) NOT NULL,
    source_version character varying(20) NOT NULL,
    key text NOT NULL,
    value text,
    unit_type text,
    notes text,
    raw jsonb,
    imported_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.sm_reference_data_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sm_reference_data_id_seq OWNED BY public.sm_reference_data.id;

CREATE TABLE public.subtask_bom_requirements (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    subtask_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    required_quantity numeric(15,4) DEFAULT 0 NOT NULL,
    unit character varying(50) DEFAULT 'pcs'::character varying,
    requirement_status character varying(50) DEFAULT 'PENDING'::character varying,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT subtask_bom_requirements_requirement_status_check CHECK (((requirement_status)::text = ANY (ARRAY[('PENDING'::character varying)::text, ('AVAILABLE'::character varying)::text, ('PARTIAL'::character varying)::text, ('SHORTAGE'::character varying)::text, ('CONSUMED'::character varying)::text])))
);

CREATE TABLE public.supplier_capability_benchmarks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    process_group text NOT NULL,
    process_name text NOT NULL,
    metric_category text NOT NULL,
    metric_name text NOT NULL,
    standard_value text,
    advanced_value text,
    world_class_value text,
    unit text,
    notes text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.supplier_evaluation_activities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    evaluation_group_id uuid NOT NULL,
    activity_type character varying(50) NOT NULL,
    activity_description text NOT NULL,
    vendor_id uuid,
    user_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    organization_id uuid,
    CONSTRAINT supplier_evaluation_activities_activity_type_check CHECK (((activity_type)::text = ANY (ARRAY[('created'::character varying)::text, ('vendors_selected'::character varying)::text, ('rfq_sent'::character varying)::text, ('rfq_response_received'::character varying)::text, ('evaluation_completed'::character varying)::text, ('vendor_shortlisted'::character varying)::text, ('vendor_selected'::character varying)::text, ('vendor_rejected'::character varying)::text, ('deadline_extended'::character varying)::text, ('cancelled'::character varying)::text, ('notes_updated'::character varying)::text])))
);

CREATE TABLE public.supplier_evaluation_group_bom_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    evaluation_group_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    bom_item_name character varying(255) NOT NULL,
    part_number character varying(100),
    material character varying(255),
    quantity numeric(15,4) DEFAULT 1,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    organization_id uuid
);

CREATE TABLE public.supplier_evaluation_group_processes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    evaluation_group_id uuid NOT NULL,
    process_id character varying(255) NOT NULL,
    process_name character varying(255) NOT NULL,
    process_group character varying(255),
    process_type character varying(50) DEFAULT 'manufacturing'::character varying,
    is_predefined boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    organization_id uuid,
    CONSTRAINT supplier_evaluation_group_processes_process_type_check CHECK (((process_type)::text = ANY (ARRAY[('manufacturing'::character varying)::text, ('service'::character varying)::text])))
);

CREATE TABLE public.supplier_evaluation_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    project_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    notes text,
    status character varying(50) DEFAULT 'draft'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    vendor_selection_status character varying(50) DEFAULT 'pending'::character varying,
    rfq_status character varying(50) DEFAULT 'not_started'::character varying,
    rfq_sent_at timestamp without time zone,
    rfq_deadline timestamp without time zone,
    selected_vendors_count integer DEFAULT 0,
    total_vendors_invited integer DEFAULT 0,
    evaluation_deadline timestamp without time zone,
    priority character varying(20) DEFAULT 'medium'::character varying,
    evaluation_type character varying(50) DEFAULT 'standard'::character varying,
    organization_id uuid,
    CONSTRAINT check_evaluation_deadline_reasonable CHECK (((evaluation_deadline IS NULL) OR (evaluation_deadline > created_at))),
    CONSTRAINT check_rfq_deadline_after_creation CHECK (((rfq_deadline IS NULL) OR (rfq_deadline > created_at))),
    CONSTRAINT supplier_evaluation_groups_evaluation_type_check CHECK (((evaluation_type)::text = ANY (ARRAY[('standard'::character varying)::text, ('expedited'::character varying)::text, ('strategic'::character varying)::text, ('spot_buy'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_groups_priority_check CHECK (((priority)::text = ANY (ARRAY[('low'::character varying)::text, ('medium'::character varying)::text, ('high'::character varying)::text, ('urgent'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_groups_rfq_status_check CHECK (((rfq_status)::text = ANY (ARRAY[('not_started'::character varying)::text, ('draft'::character varying)::text, ('sent'::character varying)::text, ('responses_received'::character varying)::text, ('completed'::character varying)::text, ('cancelled'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_groups_selected_vendors_count_check CHECK ((selected_vendors_count >= 0)),
    CONSTRAINT supplier_evaluation_groups_status_check CHECK (((status)::text = ANY (ARRAY[('draft'::character varying)::text, ('active'::character varying)::text, ('completed'::character varying)::text, ('archived'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_groups_total_vendors_invited_check CHECK ((total_vendors_invited >= 0)),
    CONSTRAINT supplier_evaluation_groups_vendor_selection_status_check CHECK (((vendor_selection_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('in_progress'::character varying)::text, ('completed'::character varying)::text, ('cancelled'::character varying)::text])))
);

CREATE TABLE public.supplier_evaluation_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    project_id uuid,
    bom_item_id uuid,
    material_availability_score numeric(5,2) DEFAULT 0,
    equipment_capability_score numeric(5,2) DEFAULT 0,
    process_feasibility_score numeric(5,2) DEFAULT 0,
    quality_certification_score numeric(5,2) DEFAULT 0,
    financial_stability_score numeric(5,2) DEFAULT 0,
    capacity_score numeric(5,2) DEFAULT 0,
    lead_time_score numeric(5,2) DEFAULT 0,
    technical_total_score numeric(7,2) GENERATED ALWAYS AS (((((((material_availability_score + equipment_capability_score) + process_feasibility_score) + quality_certification_score) + financial_stability_score) + capacity_score) + lead_time_score)) STORED,
    technical_max_score numeric(7,2) DEFAULT 700,
    quoted_cost numeric(15,2),
    market_average_cost numeric(15,2),
    cost_competitiveness_score numeric(5,2),
    vendor_rating_score numeric(5,2),
    overall_weighted_score numeric(5,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    evaluation_round integer DEFAULT 1 NOT NULL,
    evaluator_notes text,
    recommendation_status character varying(50),
    approved_at timestamp without time zone,
    approved_by uuid,
    is_frozen boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT supplier_evaluation_records_capacity_score_check CHECK (((capacity_score >= (0)::numeric) AND (capacity_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_records_equipment_capability_score_check CHECK (((equipment_capability_score >= (0)::numeric) AND (equipment_capability_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_records_financial_stability_score_check CHECK (((financial_stability_score >= (0)::numeric) AND (financial_stability_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_records_lead_time_score_check CHECK (((lead_time_score >= (0)::numeric) AND (lead_time_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_records_material_availability_score_check CHECK (((material_availability_score >= (0)::numeric) AND (material_availability_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_records_process_feasibility_score_check CHECK (((process_feasibility_score >= (0)::numeric) AND (process_feasibility_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_records_quality_certification_score_check CHECK (((quality_certification_score >= (0)::numeric) AND (quality_certification_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_records_recommendation_status_check CHECK (((recommendation_status)::text = ANY (ARRAY[('recommended'::character varying)::text, ('conditional'::character varying)::text, ('not_recommended'::character varying)::text, ('pending'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_records_status_check CHECK (((status)::text = ANY (ARRAY[('draft'::character varying)::text, ('in_progress'::character varying)::text, ('completed'::character varying)::text, ('approved'::character varying)::text, ('archived'::character varying)::text])))
);

CREATE TABLE public.supplier_evaluation_rfq_line_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rfq_response_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    item_name character varying(255) NOT NULL,
    part_number character varying(100),
    quantity_requested numeric(15,4) NOT NULL,
    unit_price numeric(12,4),
    total_price numeric(15,2),
    lead_time_days integer,
    minimum_order_qty numeric(15,4),
    tooling_cost numeric(12,2) DEFAULT 0,
    setup_cost numeric(12,2) DEFAULT 0,
    item_notes text,
    item_status character varying(50) DEFAULT 'quoted'::character varying,
    alternative_suggestion text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    organization_id uuid,
    CONSTRAINT supplier_evaluation_rfq_line_items_item_status_check CHECK (((item_status)::text = ANY (ARRAY[('quoted'::character varying)::text, ('no_quote'::character varying)::text, ('excluded'::character varying)::text, ('alternative_offered'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_rfq_line_items_lead_time_days_check CHECK ((lead_time_days >= 0)),
    CONSTRAINT supplier_evaluation_rfq_line_items_minimum_order_qty_check CHECK ((minimum_order_qty >= (0)::numeric)),
    CONSTRAINT supplier_evaluation_rfq_line_items_quantity_requested_check CHECK ((quantity_requested > (0)::numeric)),
    CONSTRAINT supplier_evaluation_rfq_line_items_setup_cost_check CHECK ((setup_cost >= (0)::numeric)),
    CONSTRAINT supplier_evaluation_rfq_line_items_tooling_cost_check CHECK ((tooling_cost >= (0)::numeric)),
    CONSTRAINT supplier_evaluation_rfq_line_items_total_price_check CHECK ((total_price >= (0)::numeric)),
    CONSTRAINT supplier_evaluation_rfq_line_items_unit_price_check CHECK ((unit_price >= (0)::numeric))
);

CREATE TABLE public.supplier_evaluation_rfq_responses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    evaluation_group_id uuid NOT NULL,
    vendor_selection_id uuid NOT NULL,
    response_status character varying(50) DEFAULT 'draft'::character varying,
    submitted_at timestamp without time zone,
    reviewed_at timestamp without time zone,
    reviewed_by uuid,
    currency character varying(3) DEFAULT 'USD'::character varying,
    total_quoted_value numeric(15,2),
    payment_terms text,
    delivery_lead_time integer,
    validity_period integer DEFAULT 30,
    warranty_period integer,
    quality_certifications text[],
    compliance_standards text[],
    special_terms text,
    quote_document_url text,
    technical_spec_url text,
    compliance_cert_url text,
    additional_docs jsonb DEFAULT '[]'::jsonb,
    internal_notes text,
    risk_assessment text,
    recommendation character varying(50),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    organization_id uuid,
    CONSTRAINT supplier_evaluation_rfq_responses_recommendation_check CHECK (((recommendation)::text = ANY (ARRAY[('recommend'::character varying)::text, ('conditional'::character varying)::text, ('not_recommend'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_rfq_responses_response_status_check CHECK (((response_status)::text = ANY (ARRAY[('draft'::character varying)::text, ('submitted'::character varying)::text, ('under_review'::character varying)::text, ('approved'::character varying)::text, ('rejected'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_rfq_responses_total_quoted_value_check CHECK ((total_quoted_value >= (0)::numeric))
);

CREATE TABLE public.supplier_evaluation_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    evaluation_id uuid NOT NULL,
    version integer NOT NULL,
    snapshot_payload jsonb NOT NULL,
    snapshot_hash text NOT NULL,
    snapshot_reason character varying(100),
    created_by uuid NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT supplier_evaluation_snapshots_snapshot_reason_check CHECK (((snapshot_reason)::text = ANY (ARRAY[('auto_save'::character varying)::text, ('status_change'::character varying)::text, ('approval'::character varying)::text, ('manual'::character varying)::text])))
);

CREATE VIEW public.supplier_evaluation_summary WITH (security_invoker='true') AS
 SELECT ser.id,
    ser.user_id,
    ser.vendor_id,
    ser.project_id,
    ser.bom_item_id,
    bi.part_number,
    bi.name AS part_name,
    ser.technical_total_score,
    ser.technical_max_score,
    round(((ser.technical_total_score / NULLIF(ser.technical_max_score, (0)::numeric)) * (100)::numeric), 2) AS technical_percentage,
    ser.cost_competitiveness_score,
    ser.vendor_rating_score,
    ser.overall_weighted_score,
    ser.status,
    ser.recommendation_status,
    ser.evaluation_round,
    ser.is_frozen,
    ser.approved_at,
    ser.approved_by,
    ser.created_at,
    ser.updated_at
   FROM (public.supplier_evaluation_records ser
     LEFT JOIN public.bom_items bi ON ((bi.id = ser.bom_item_id)));

CREATE TABLE public.supplier_evaluation_vendor_selections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    evaluation_group_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    selection_status character varying(50) DEFAULT 'selected'::character varying,
    selection_reason text,
    invited_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    response_received_at timestamp without time zone,
    vendor_name character varying(255) NOT NULL,
    vendor_email character varying(255),
    vendor_phone character varying(50),
    vendor_contact_person character varying(255),
    rfq_sent boolean DEFAULT false,
    rfq_opened boolean DEFAULT false,
    rfq_response_status character varying(50) DEFAULT 'pending'::character varying,
    technical_score numeric(5,2),
    commercial_score numeric(5,2),
    delivery_score numeric(5,2),
    quality_score numeric(5,2),
    overall_score numeric(5,2),
    final_status character varying(50) DEFAULT 'pending'::character varying,
    rejection_reason text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    organization_id uuid,
    CONSTRAINT check_scores_valid CHECK ((((technical_score IS NULL) OR ((technical_score >= (0)::numeric) AND (technical_score <= (100)::numeric))) AND ((commercial_score IS NULL) OR ((commercial_score >= (0)::numeric) AND (commercial_score <= (100)::numeric))) AND ((delivery_score IS NULL) OR ((delivery_score >= (0)::numeric) AND (delivery_score <= (100)::numeric))) AND ((quality_score IS NULL) OR ((quality_score >= (0)::numeric) AND (quality_score <= (100)::numeric))) AND ((overall_score IS NULL) OR ((overall_score >= (0)::numeric) AND (overall_score <= (100)::numeric))))),
    CONSTRAINT supplier_evaluation_vendor_selections_commercial_score_check CHECK (((commercial_score >= (0)::numeric) AND (commercial_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_vendor_selections_delivery_score_check CHECK (((delivery_score >= (0)::numeric) AND (delivery_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_vendor_selections_final_status_check CHECK (((final_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('shortlisted'::character varying)::text, ('selected'::character varying)::text, ('rejected'::character varying)::text, ('backup'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_vendor_selections_overall_score_check CHECK (((overall_score >= (0)::numeric) AND (overall_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_vendor_selections_quality_score_check CHECK (((quality_score >= (0)::numeric) AND (quality_score <= (100)::numeric))),
    CONSTRAINT supplier_evaluation_vendor_selections_rfq_response_status_check CHECK (((rfq_response_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('partial'::character varying)::text, ('complete'::character varying)::text, ('declined'::character varying)::text, ('expired'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_vendor_selections_selection_status_check CHECK (((selection_status)::text = ANY (ARRAY[('selected'::character varying)::text, ('invited'::character varying)::text, ('declined'::character varying)::text, ('excluded'::character varying)::text, ('backup'::character varying)::text]))),
    CONSTRAINT supplier_evaluation_vendor_selections_technical_score_check CHECK (((technical_score >= (0)::numeric) AND (technical_score <= (100)::numeric)))
);

CREATE TABLE public.supplier_kpi_benchmarks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    industry_segment text NOT NULL,
    supplier_tier text NOT NULL,
    kpi_name text NOT NULL,
    kpi_unit text NOT NULL,
    world_class_value numeric,
    target_value numeric,
    acceptable_value numeric,
    poor_value numeric,
    direction text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.supplier_nomination_bom_part_vendors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_bom_part_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    selected_quote_line_item_id uuid,
    quoted_unit_price numeric(12,2),
    quoted_total_price numeric(15,2),
    quoted_delivery_date date,
    quoted_lead_time_days integer,
    assignment_reason text,
    cost_competitiveness_score numeric(5,2),
    delivery_competitiveness_score numeric(5,2),
    quality_competitiveness_score numeric(5,2),
    overall_selection_score numeric(5,2),
    selection_status character varying(50) DEFAULT 'pending'::character varying,
    selected_at timestamp with time zone,
    selected_by uuid,
    CONSTRAINT supplier_nomination_bom_part_delivery_competitiveness_sco_check CHECK (((delivery_competitiveness_score >= (0)::numeric) AND (delivery_competitiveness_score <= (100)::numeric))),
    CONSTRAINT supplier_nomination_bom_part_quality_competitiveness_scor_check CHECK (((quality_competitiveness_score >= (0)::numeric) AND (quality_competitiveness_score <= (100)::numeric))),
    CONSTRAINT supplier_nomination_bom_part_v_cost_competitiveness_score_check CHECK (((cost_competitiveness_score >= (0)::numeric) AND (cost_competitiveness_score <= (100)::numeric))),
    CONSTRAINT supplier_nomination_bom_part_vend_overall_selection_score_check CHECK (((overall_selection_score >= (0)::numeric) AND (overall_selection_score <= (100)::numeric))),
    CONSTRAINT supplier_nomination_bom_part_vendors_selection_status_check CHECK (((selection_status)::text = ANY (ARRAY[('pending'::character varying)::text, ('selected'::character varying)::text, ('alternate'::character varying)::text, ('rejected'::character varying)::text])))
);

CREATE TABLE public.supplier_nomination_bom_parts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    bom_item_name character varying(255) NOT NULL,
    part_number character varying(100),
    material character varying(255),
    quantity numeric(15,4) DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.supplier_nomination_evaluations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    project_id uuid NOT NULL,
    evaluation_group_id uuid,
    rfq_tracking_id uuid,
    nomination_name character varying(255) NOT NULL,
    description text,
    nomination_type character varying(50) NOT NULL,
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    completed_at timestamp with time zone,
    approved_at timestamp with time zone,
    approved_by uuid,
    CONSTRAINT supplier_nomination_evaluations_nomination_type_check CHECK (((nomination_type)::text = ANY (ARRAY[('oem'::character varying)::text, ('manufacturer'::character varying)::text, ('hybrid'::character varying)::text]))),
    CONSTRAINT supplier_nomination_evaluations_status_check CHECK (((status)::text = ANY (ARRAY[('draft'::character varying)::text, ('in_progress'::character varying)::text, ('completed'::character varying)::text, ('approved'::character varying)::text, ('rejected'::character varying)::text])))
);

CREATE TABLE public.supplier_performance_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    supplier_name text NOT NULL,
    supplier_country text,
    process_group text,
    evaluation_period text,
    otd_pct numeric(5,2),
    ppm_defects numeric(9,1),
    response_time_days numeric(5,1),
    lead_time_days numeric(6,1),
    price_competitiveness_score integer,
    quality_score integer,
    communication_score integer,
    capacity_pct numeric(5,2),
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT supplier_performance_records_communication_score_check CHECK (((communication_score >= 1) AND (communication_score <= 10))),
    CONSTRAINT supplier_performance_records_price_competitiveness_score_check CHECK (((price_competitiveness_score >= 1) AND (price_competitiveness_score <= 10))),
    CONSTRAINT supplier_performance_records_quality_score_check CHECK (((quality_score >= 1) AND (quality_score <= 10)))
);

CREATE TABLE public.supplier_ranking_calculations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    net_price_unit numeric(15,4) DEFAULT 0,
    development_cost numeric(15,4) DEFAULT 0,
    lead_time_days integer DEFAULT 0,
    cost_rank integer,
    development_cost_rank integer,
    lead_time_rank integer,
    total_score numeric(8,4) DEFAULT 0,
    overall_rank integer,
    calculated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.sustainability_factors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category text NOT NULL,
    subcategory text,
    item_name text NOT NULL,
    region text,
    kg_co2e_per_unit numeric(10,4) NOT NULL,
    unit text NOT NULL,
    scope_ghg text,
    source_note text,
    notes text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.tooling_cost_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tooling_type character varying(100) NOT NULL,
    description text NOT NULL,
    specifications text,
    unit_cost numeric(18,6) NOT NULL,
    quantity numeric(8,2) DEFAULT 1 NOT NULL,
    currency character varying(10) DEFAULT 'USD'::character varying,
    amortization_parts numeric(12,0) DEFAULT 1 NOT NULL,
    usage_percentage numeric(5,2) DEFAULT 100 NOT NULL,
    total_cost numeric(18,6),
    total_tooling_investment numeric(18,6),
    supplier text,
    lead_time numeric(8,2),
    is_custom boolean DEFAULT false,
    is_active boolean DEFAULT true,
    notes text,
    user_id uuid,
    bom_item_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    organization_id uuid,
    cost_currency_basis text DEFAULT 'legacy_unverified'::text NOT NULL,
    cost_currency_local character varying(3),
    cost_fx_rate_from_local numeric(18,8),
    manufacturing_process text,
    sub_process text,
    catalog_source text,
    CONSTRAINT ck_tcr_cost_currency_basis CHECK ((cost_currency_basis = ANY (ARRAY['legacy_unverified'::text, 'converted'::text, 'local'::text]))),
    CONSTRAINT ck_tcr_currency_traceable CHECK ((((cost_currency_basis <> 'converted'::text) OR ((cost_currency_local IS NOT NULL) AND (cost_fx_rate_from_local IS NOT NULL))) AND ((cost_currency_basis <> 'local'::text) OR ((cost_currency_local IS NOT NULL) AND ((currency)::text = (cost_currency_local)::text))))),
    CONSTRAINT tooling_cost_records_amortization_parts_check CHECK ((amortization_parts >= (1)::numeric)),
    CONSTRAINT tooling_cost_records_catalog_not_custom CHECK (((catalog_source IS NULL) OR (is_custom IS NOT TRUE))),
    CONSTRAINT tooling_cost_records_catalog_source_format CHECK (((catalog_source IS NULL) OR ((catalog_source ~ '^[^:]+:[^:]+:[0-9]+$'::text) AND (char_length(catalog_source) <= 300)))),
    CONSTRAINT tooling_cost_records_manufacturing_process_len CHECK (((manufacturing_process IS NULL) OR ((char_length(btrim(manufacturing_process)) >= 1) AND (char_length(btrim(manufacturing_process)) <= 100)))),
    CONSTRAINT tooling_cost_records_quantity_check CHECK ((quantity >= (0)::numeric)),
    CONSTRAINT tooling_cost_records_sub_process_len CHECK (((sub_process IS NULL) OR ((char_length(btrim(sub_process)) >= 1) AND (char_length(btrim(sub_process)) <= 200)))),
    CONSTRAINT tooling_cost_records_unit_cost_check CHECK ((unit_cost >= (0)::numeric)),
    CONSTRAINT tooling_cost_records_usage_percentage_check CHECK (((usage_percentage > (0)::numeric) AND (usage_percentage <= (100)::numeric)))
);

CREATE TABLE public.user_profiles (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    display_name character varying(100),
    avatar_url text,
    bio text,
    job_title character varying(100),
    phone character varying(50),
    timezone character varying(50) DEFAULT 'UTC'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.user_session_activity (
    session_id uuid NOT NULL,
    user_id uuid NOT NULL,
    last_activity_at timestamp with time zone DEFAULT now() NOT NULL,
    last_job_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone
);

CREATE TABLE public.vave_bom (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    part_number character varying NOT NULL,
    description character varying,
    level integer DEFAULT 1 NOT NULL,
    parent_pn character varying,
    quantity numeric DEFAULT 1 NOT NULL,
    unit_cost numeric DEFAULT 0 NOT NULL,
    annual_volume integer DEFAULT 0 NOT NULL,
    annual_spend numeric GENERATED ALWAYS AS ((unit_cost * (annual_volume)::numeric)) STORED,
    material character varying,
    process character varying,
    supplier_name character varying,
    drawing_url text,
    model_url text,
    drawing_analysis jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.vave_ideas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    title character varying NOT NULL,
    description text,
    framework character varying DEFAULT 'Manual'::character varying NOT NULL,
    scamper_type character varying,
    affected_parts jsonb DEFAULT '[]'::jsonb NOT NULL,
    est_savings_usd numeric DEFAULT 0 NOT NULL,
    est_investment_usd numeric DEFAULT 0 NOT NULL,
    feasibility character varying DEFAULT 'Medium'::character varying NOT NULL,
    complexity character varying DEFAULT 'L2'::character varying NOT NULL,
    risk character varying DEFAULT 'Medium'::character varying NOT NULL,
    quadrant character varying,
    status character varying DEFAULT 'draft'::character varying NOT NULL,
    time_to_implement_months integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.vave_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying NOT NULL,
    product_family character varying,
    description text,
    status character varying DEFAULT 'phase1'::character varying NOT NULL,
    owner_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.vave_should_costs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    part_number character varying NOT NULL,
    description character varying,
    actual_cost numeric DEFAULT 0 NOT NULL,
    should_cost numeric DEFAULT 0 NOT NULL,
    delta numeric GENERATED ALWAYS AS ((actual_cost - should_cost)) STORED,
    delta_pct numeric,
    material_cost numeric,
    process_cost numeric,
    overhead numeric,
    margin numeric,
    benchmark_source character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.vendor_contacts (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vendor_id uuid NOT NULL,
    name text NOT NULL,
    designation text,
    email text,
    phone text,
    is_primary boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    organization_id uuid
);

CREATE TABLE public.vendor_equipment (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vendor_id uuid NOT NULL,
    manufacturer text,
    model text,
    equipment_type text,
    equipment_subtype text,
    bed_size_length_mm numeric(10,2),
    bed_size_width_mm numeric(10,2),
    bed_size_height_mm numeric(10,2),
    tonnage numeric(10,2),
    quantity integer DEFAULT 1,
    year_of_manufacture integer,
    market_price numeric(12,2),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    process text,
    organization_id uuid
);

CREATE TABLE public.vendor_evaluation_scores (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_nomination_evaluation_id uuid NOT NULL,
    criteria_id uuid NOT NULL,
    score numeric(5,2) DEFAULT 0.00 NOT NULL,
    max_possible_score numeric(5,2) DEFAULT 100.00 NOT NULL,
    weighted_score numeric(5,2) DEFAULT 0.00 NOT NULL,
    evidence_text text,
    assessor_notes text,
    assessed_by uuid,
    assessed_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.vendor_nomination_evaluations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    vendor_type character varying(50) DEFAULT 'manufacturer'::character varying NOT NULL,
    overall_score numeric(5,2) DEFAULT 0.00,
    overall_rank integer,
    recommendation character varying(50),
    risk_level character varying(20) DEFAULT 'medium'::character varying,
    risk_mitigation_percentage numeric(5,2) DEFAULT 0.00,
    minor_nc_count integer DEFAULT 0,
    major_nc_count integer DEFAULT 0,
    capability_percentage numeric(5,2) DEFAULT 0.00,
    technical_feasibility_score numeric(5,2) DEFAULT 0.00,
    evaluation_notes text,
    technical_discussion text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT vendor_nomination_evaluations_recommendation_check CHECK (((recommendation)::text = ANY (ARRAY[('approved'::character varying)::text, ('conditional'::character varying)::text, ('rejected'::character varying)::text, ('pending'::character varying)::text]))),
    CONSTRAINT vendor_nomination_evaluations_risk_level_check CHECK (((risk_level)::text = ANY (ARRAY[('low'::character varying)::text, ('medium'::character varying)::text, ('high'::character varying)::text, ('critical'::character varying)::text]))),
    CONSTRAINT vendor_nomination_evaluations_vendor_type_check CHECK (((vendor_type)::text = ANY (ARRAY[('oem'::character varying)::text, ('manufacturer'::character varying)::text, ('hybrid'::character varying)::text])))
);

CREATE TABLE public.vendor_quote_line_items (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vendor_quote_id uuid NOT NULL,
    bom_item_id uuid NOT NULL,
    line_number integer NOT NULL,
    part_description text,
    unit_price numeric(12,2) NOT NULL,
    quantity numeric(12,3) NOT NULL,
    total_price numeric(15,2) NOT NULL,
    lead_time_days integer NOT NULL,
    delivery_date date NOT NULL,
    production_capacity_per_month integer DEFAULT 0,
    minimum_order_quantity numeric(12,3) DEFAULT 1,
    material_grade character varying(100),
    finish_specification character varying(255),
    quality_standard character varying(100),
    certification_requirements text,
    packaging_requirement text,
    tooling_cost numeric(12,2) DEFAULT 0,
    setup_cost numeric(12,2) DEFAULT 0,
    shipping_cost numeric(12,2) DEFAULT 0,
    handling_cost numeric(12,2) DEFAULT 0,
    price_validity_days integer DEFAULT 30,
    payment_terms_override character varying(255),
    warranty_period_months integer DEFAULT 12,
    remarks text,
    technical_notes text,
    compliance_notes text,
    risk_assessment text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT vendor_quote_line_items_handling_cost_check CHECK ((handling_cost >= (0)::numeric)),
    CONSTRAINT vendor_quote_line_items_lead_time_days_check CHECK ((lead_time_days >= 0)),
    CONSTRAINT vendor_quote_line_items_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT vendor_quote_line_items_setup_cost_check CHECK ((setup_cost >= (0)::numeric)),
    CONSTRAINT vendor_quote_line_items_shipping_cost_check CHECK ((shipping_cost >= (0)::numeric)),
    CONSTRAINT vendor_quote_line_items_tooling_cost_check CHECK ((tooling_cost >= (0)::numeric)),
    CONSTRAINT vendor_quote_line_items_total_price_check CHECK ((total_price >= (0)::numeric)),
    CONSTRAINT vendor_quote_line_items_unit_price_check CHECK ((unit_price >= (0)::numeric))
);

CREATE TABLE public.vendor_quotes (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    quote_number character varying(100) NOT NULL,
    quote_date date DEFAULT CURRENT_DATE NOT NULL,
    valid_until date,
    currency character varying(3) DEFAULT 'USD'::character varying,
    status character varying(50) DEFAULT 'draft'::character varying,
    payment_terms character varying(255),
    delivery_terms character varying(255),
    warranty_terms text,
    special_conditions text,
    subtotal_amount numeric(15,2) DEFAULT 0,
    tax_amount numeric(15,2) DEFAULT 0,
    total_amount numeric(15,2) DEFAULT 0,
    contact_person character varying(255),
    contact_email character varying(255),
    contact_phone character varying(50),
    requested_by uuid,
    reviewed_by uuid,
    review_notes text,
    internal_notes text,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT vendor_quotes_status_check CHECK (((status)::text = ANY (ARRAY[('draft'::character varying)::text, ('submitted'::character varying)::text, ('under_review'::character varying)::text, ('approved'::character varying)::text, ('rejected'::character varying)::text, ('expired'::character varying)::text])))
);

CREATE TABLE public.vendor_ratings (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vendor_id uuid NOT NULL,
    project_id uuid,
    user_email character varying(255) NOT NULL,
    quality_rating integer,
    delivery_rating integer,
    cost_rating integer,
    service_rating integer,
    communication_rating integer,
    overall_rating numeric(3,2) GENERATED ALWAYS AS ((((((COALESCE(quality_rating, 0) + COALESCE(delivery_rating, 0)) + COALESCE(cost_rating, 0)) + COALESCE(service_rating, 0)) + COALESCE(communication_rating, 0)) / NULLIF(((((
CASE
    WHEN (quality_rating IS NOT NULL) THEN 1
    ELSE 0
END +
CASE
    WHEN (delivery_rating IS NOT NULL) THEN 1
    ELSE 0
END) +
CASE
    WHEN (cost_rating IS NOT NULL) THEN 1
    ELSE 0
END) +
CASE
    WHEN (service_rating IS NOT NULL) THEN 1
    ELSE 0
END) +
CASE
    WHEN (communication_rating IS NOT NULL) THEN 1
    ELSE 0
END), 0))) STORED,
    comments text,
    would_recommend boolean,
    contract_value numeric(15,2),
    delivery_date date,
    actual_delivery_date date,
    rating_type character varying(50) DEFAULT 'project_completion'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    organization_id uuid,
    CONSTRAINT vendor_ratings_communication_rating_check CHECK (((communication_rating >= 1) AND (communication_rating <= 5))),
    CONSTRAINT vendor_ratings_cost_rating_check CHECK (((cost_rating >= 1) AND (cost_rating <= 5))),
    CONSTRAINT vendor_ratings_delivery_rating_check CHECK (((delivery_rating >= 1) AND (delivery_rating <= 5))),
    CONSTRAINT vendor_ratings_quality_rating_check CHECK (((quality_rating >= 1) AND (quality_rating <= 5))),
    CONSTRAINT vendor_ratings_rating_type_check CHECK (((rating_type)::text = ANY (ARRAY[('project_completion'::character varying)::text, ('ongoing_relationship'::character varying)::text, ('rfq_response'::character varying)::text, ('sample_evaluation'::character varying)::text]))),
    CONSTRAINT vendor_ratings_service_rating_check CHECK (((service_rating >= 1) AND (service_rating <= 5)))
);

CREATE TABLE public.vendors (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    supplier_code text,
    name text NOT NULL,
    addresses text,
    website text,
    company_phone text,
    major_customers text,
    countries_served text,
    company_turnover text,
    industries text[],
    process text[],
    materials text[],
    certifications text[],
    inspection_options text,
    qms_metrics text,
    qms_procedures text,
    manufacturing_workshop text,
    warehouse boolean DEFAULT false,
    packing boolean DEFAULT false,
    logistics_transportation boolean DEFAULT false,
    maximum_production_capacity text,
    average_capacity_utilization text,
    num_hours_in_shift integer,
    num_shifts_in_day integer,
    num_working_days_per_week integer,
    in_house_material_testing boolean DEFAULT false,
    num_operators integer,
    num_engineers integer,
    num_production_managers integer,
    city text,
    state text,
    country text DEFAULT 'India'::text,
    company_profile_url text,
    machine_list_url text,
    status text DEFAULT 'active'::text,
    vendor_type text DEFAULT 'supplier'::text,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    company_email text,
    is_active boolean DEFAULT true,
    overall_rating numeric(3,2),
    linkedin_url text,
    organization_id uuid,
    CONSTRAINT vendors_email_format_check CHECK (((company_email IS NULL) OR (company_email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'::text))),
    CONSTRAINT vendors_rating_range CHECK (((overall_rating IS NULL) OR ((overall_rating >= (0)::numeric) AND (overall_rating <= (5)::numeric)))),
    CONSTRAINT vendors_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'pending'::text]))),
    CONSTRAINT vendors_vendor_type_check CHECK ((vendor_type = ANY (ARRAY['supplier'::text, 'oem'::text, 'both'::text])))
);

CREATE VIEW public.vendor_rating_aggregates WITH (security_invoker='true') AS
 WITH rating_stats AS (
         SELECT vendor_ratings.vendor_id,
            count(*) AS total_ratings,
            round(avg(vendor_ratings.overall_rating), 2) AS avg_overall_rating,
            round(avg(vendor_ratings.quality_rating), 2) AS avg_quality_rating,
            round(avg(vendor_ratings.delivery_rating), 2) AS avg_delivery_rating,
            round(avg(vendor_ratings.cost_rating), 2) AS avg_cost_rating,
            round(avg(vendor_ratings.service_rating), 2) AS avg_service_rating,
            round(avg(vendor_ratings.communication_rating), 2) AS avg_communication_rating,
            count(
                CASE
                    WHEN (vendor_ratings.overall_rating >= 4.5) THEN 1
                    ELSE NULL::integer
                END) AS excellent_ratings,
            count(
                CASE
                    WHEN ((vendor_ratings.overall_rating >= 3.5) AND (vendor_ratings.overall_rating < 4.5)) THEN 1
                    ELSE NULL::integer
                END) AS good_ratings,
            count(
                CASE
                    WHEN ((vendor_ratings.overall_rating >= 2.5) AND (vendor_ratings.overall_rating < 3.5)) THEN 1
                    ELSE NULL::integer
                END) AS average_ratings,
            count(
                CASE
                    WHEN (vendor_ratings.overall_rating < 2.5) THEN 1
                    ELSE NULL::integer
                END) AS poor_ratings,
            round((((count(
                CASE
                    WHEN (vendor_ratings.would_recommend = true) THEN 1
                    ELSE NULL::integer
                END))::numeric * 100.0) / (NULLIF(count(
                CASE
                    WHEN (vendor_ratings.would_recommend IS NOT NULL) THEN 1
                    ELSE NULL::integer
                END), 0))::numeric), 1) AS recommendation_rate,
            round(avg(
                CASE
                    WHEN (vendor_ratings.created_at >= (CURRENT_DATE - '6 mons'::interval)) THEN vendor_ratings.overall_rating
                    ELSE NULL::numeric
                END), 2) AS recent_avg_rating,
                CASE
                    WHEN (count(
                    CASE
                        WHEN (vendor_ratings.created_at >= (CURRENT_DATE - '6 mons'::interval)) THEN 1
                        ELSE NULL::integer
                    END) >= 3) THEN
                    CASE
                        WHEN (avg(
                        CASE
                            WHEN (vendor_ratings.created_at >= (CURRENT_DATE - '3 mons'::interval)) THEN vendor_ratings.overall_rating
                            ELSE NULL::numeric
                        END) > avg(
                        CASE
                            WHEN ((vendor_ratings.created_at >= (CURRENT_DATE - '6 mons'::interval)) AND (vendor_ratings.created_at < (CURRENT_DATE - '3 mons'::interval))) THEN vendor_ratings.overall_rating
                            ELSE NULL::numeric
                        END)) THEN 'improving'::text
                        WHEN (avg(
                        CASE
                            WHEN (vendor_ratings.created_at >= (CURRENT_DATE - '3 mons'::interval)) THEN vendor_ratings.overall_rating
                            ELSE NULL::numeric
                        END) < avg(
                        CASE
                            WHEN ((vendor_ratings.created_at >= (CURRENT_DATE - '6 mons'::interval)) AND (vendor_ratings.created_at < (CURRENT_DATE - '3 mons'::interval))) THEN vendor_ratings.overall_rating
                            ELSE NULL::numeric
                        END)) THEN 'declining'::text
                        ELSE 'stable'::text
                    END
                    ELSE 'insufficient_data'::text
                END AS performance_trend,
            max(vendor_ratings.created_at) AS last_rated_at
           FROM public.vendor_ratings
          WHERE (vendor_ratings.overall_rating IS NOT NULL)
          GROUP BY vendor_ratings.vendor_id
        )
 SELECT v.id AS vendor_id,
    v.name AS vendor_name,
    v.supplier_code,
    v.city,
    v.state,
    v.country,
    COALESCE(rs.total_ratings, (0)::bigint) AS total_ratings,
    rs.avg_overall_rating,
    rs.avg_quality_rating,
    rs.avg_delivery_rating,
    rs.avg_cost_rating,
    rs.avg_service_rating,
    rs.avg_communication_rating,
    COALESCE(rs.excellent_ratings, (0)::bigint) AS excellent_ratings,
    COALESCE(rs.good_ratings, (0)::bigint) AS good_ratings,
    COALESCE(rs.average_ratings, (0)::bigint) AS average_ratings,
    COALESCE(rs.poor_ratings, (0)::bigint) AS poor_ratings,
    rs.recommendation_rate,
    rs.recent_avg_rating,
    rs.performance_trend,
    rs.last_rated_at,
        CASE
            WHEN ((rs.avg_overall_rating >= 4.5) AND (rs.total_ratings >= 5)) THEN 'preferred'::text
            WHEN ((rs.avg_overall_rating >= 4.0) AND (rs.total_ratings >= 3)) THEN 'approved'::text
            WHEN (rs.avg_overall_rating >= 3.0) THEN 'conditional'::text
            WHEN (rs.avg_overall_rating < 3.0) THEN 'restricted'::text
            ELSE 'unrated'::text
        END AS vendor_classification,
        CASE
            WHEN ((rs.performance_trend = 'declining'::text) AND (rs.recent_avg_rating < 3.5)) THEN 'high'::text
            WHEN ((rs.performance_trend = 'declining'::text) OR (rs.recent_avg_rating < 3.0)) THEN 'medium'::text
            WHEN (rs.avg_overall_rating >= 4.0) THEN 'low'::text
            ELSE 'medium'::text
        END AS risk_level
   FROM (public.vendors v
     LEFT JOIN rating_stats rs ON ((v.id = rs.vendor_id)))
  WHERE (v.status = 'active'::text);

CREATE TABLE public.vendor_rating_matrix (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nomination_evaluation_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    s_no integer NOT NULL,
    category character varying(100) DEFAULT ''::character varying NOT NULL,
    assessment_aspects text DEFAULT ''::text NOT NULL,
    section_wise_capability_percent numeric(8,4) DEFAULT 0,
    risk_mitigation_percent numeric(8,4) DEFAULT 0,
    minor_nc integer DEFAULT 0,
    major_nc integer DEFAULT 0,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.vendor_services (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    vendor_id uuid NOT NULL,
    service_category text NOT NULL,
    service_subcategory text,
    material_capability text[],
    min_tonnage numeric(10,2),
    max_tonnage numeric(10,2),
    min_part_size_mm numeric(10,2),
    max_part_size_mm numeric(10,2),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    organization_id uuid
);

CREATE VIEW public.vendor_summary AS
SELECT
    NULL::uuid AS id,
    NULL::text AS supplier_code,
    NULL::text AS name,
    NULL::text AS addresses,
    NULL::text AS website,
    NULL::text AS company_phone,
    NULL::text AS company_email,
    NULL::text AS major_customers,
    NULL::text AS countries_served,
    NULL::text AS company_turnover,
    NULL::text[] AS industries,
    NULL::text[] AS process,
    NULL::text[] AS materials,
    NULL::text[] AS certifications,
    NULL::text AS inspection_options,
    NULL::text AS qms_metrics,
    NULL::text AS qms_procedures,
    NULL::text AS manufacturing_workshop,
    NULL::boolean AS warehouse,
    NULL::boolean AS packing,
    NULL::boolean AS logistics_transportation,
    NULL::text AS maximum_production_capacity,
    NULL::text AS average_capacity_utilization,
    NULL::integer AS num_hours_in_shift,
    NULL::integer AS num_shifts_in_day,
    NULL::integer AS num_working_days_per_week,
    NULL::boolean AS in_house_material_testing,
    NULL::integer AS num_operators,
    NULL::integer AS num_engineers,
    NULL::integer AS num_production_managers,
    NULL::text AS city,
    NULL::text AS state,
    NULL::text AS country,
    NULL::text AS company_profile_url,
    NULL::text AS machine_list_url,
    NULL::text AS linkedin_url,
    NULL::text AS status,
    NULL::text AS vendor_type,
    NULL::boolean AS is_active,
    NULL::numeric(3,2) AS overall_rating,
    NULL::uuid AS user_id,
    NULL::timestamp with time zone AS created_at,
    NULL::timestamp with time zone AS updated_at,
    NULL::integer AS equipment_count,
    NULL::integer AS service_count,
    NULL::json AS primary_contacts;

CREATE TABLE public.workspaces (
    id uuid DEFAULT extensions.uuid_generate_v4() NOT NULL,
    organization_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    is_default boolean DEFAULT false,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

ALTER TABLE ONLY public.freight_rate_benchmarks ALTER COLUMN id SET DEFAULT nextval('public.freight_rate_benchmarks_id_seq'::regclass);

ALTER TABLE ONLY public.im_reference_data ALTER COLUMN id SET DEFAULT nextval('public.im_reference_data_id_seq'::regclass);

ALTER TABLE ONLY public.inspection_operation_defaults ALTER COLUMN id SET DEFAULT nextval('public.inspection_operation_defaults_id_seq'::regclass);

ALTER TABLE ONLY public.lhr_wage_benchmarks ALTER COLUMN id SET DEFAULT nextval('public.lhr_wage_benchmarks_id_seq'::regclass);

ALTER TABLE ONLY public.machining_reference_data ALTER COLUMN id SET DEFAULT nextval('public.machining_reference_data_id_seq'::regclass);

ALTER TABLE ONLY public.mhr_benchmark_rates ALTER COLUMN id SET DEFAULT nextval('public.mhr_benchmark_rates_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_handling_time ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_handling_time_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_inspection_time ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_inspection_time_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_laser_cut ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_laser_cut_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_manual_stroke ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_manual_stroke_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_op_setup_time ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_op_setup_time_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_pem_hardware ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_pem_hardware_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_roll_forming ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_roll_forming_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_sampling_plan ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_sampling_plan_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_stroke_rate ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_stroke_rate_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_tool_setup ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_tool_setup_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_tooling_component_costs ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_tooling_component_costs_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_turret_punch ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_turret_punch_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_waterjet_abrasive_rate ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_waterjet_abrasive_rate_id_seq'::regclass);

ALTER TABLE ONLY public.sm_lookup_waterjet_cut ALTER COLUMN id SET DEFAULT nextval('public.sm_lookup_waterjet_cut_id_seq'::regclass);

ALTER TABLE ONLY public.sm_reference_data ALTER COLUMN id SET DEFAULT nextval('public.sm_reference_data_id_seq'::regclass);

ALTER TABLE ONLY auth.external_identities
    ADD CONSTRAINT external_identities_pkey PRIMARY KEY (provider, provider_id);

ALTER TABLE ONLY auth.link_events
    ADD CONSTRAINT link_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_email_key UNIQUE (email);

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ai_usage_calls
    ADD CONSTRAINT ai_usage_calls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ai_usage_daily
    ADD CONSTRAINT ai_usage_daily_pkey PRIMARY KEY (usage_date, user_id, organization_id, feature);

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.authorized_users
    ADD CONSTRAINT authorized_users_email_key UNIQUE (email);

ALTER TABLE ONLY public.authorized_users
    ADD CONSTRAINT authorized_users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.balloon_diagrams
    ADD CONSTRAINT balloon_diagrams_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.benchmark_sessions
    ADD CONSTRAINT benchmark_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bom_item_costs
    ADD CONSTRAINT bom_item_costs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bom_item_stars
    ADD CONSTRAINT bom_item_stars_pkey PRIMARY KEY (user_id, bom_item_id);

ALTER TABLE ONLY public.bom_items
    ADD CONSTRAINT bom_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.boms
    ADD CONSTRAINT boms_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cad_upload_drawings
    ADD CONSTRAINT cad_upload_drawings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cad_upload_drawings
    ADD CONSTRAINT cad_upload_drawings_upload_id_path_key UNIQUE (upload_id, path);

ALTER TABLE ONLY public.cad_uploads
    ADD CONSTRAINT cad_uploads_bom_id_sha256_key UNIQUE (bom_id, sha256);

ALTER TABLE ONLY public.cad_uploads
    ADD CONSTRAINT cad_uploads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.calculator_fields
    ADD CONSTRAINT calculator_fields_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.calculator_formulas
    ADD CONSTRAINT calculator_formulas_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.calculators
    ADD CONSTRAINT calculators_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.capability_criteria
    ADD CONSTRAINT capability_criteria_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.capability_vendor_scores
    ADD CONSTRAINT capability_vendor_scores_criteria_id_vendor_id_key UNIQUE (criteria_id, vendor_id);

ALTER TABLE ONLY public.capability_vendor_scores
    ADD CONSTRAINT capability_vendor_scores_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.child_part_cost_records
    ADD CONSTRAINT child_part_cost_records_pkey PRIMARY KEY (id);

ALTER TABLE public.mhr_records
    ADD CONSTRAINT ck_mhr_aluminium_not_below_steel CHECK (((max_thickness_al_mm IS NULL) OR (max_thickness_ms_mm IS NULL) OR (max_thickness_al_mm >= max_thickness_ms_mm))) NOT VALID;

ALTER TABLE ONLY public.commodity_price_history
    ADD CONSTRAINT commodity_price_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cost_competency_analysis
    ADD CONSTRAINT cost_competency_analysis_nomination_evaluation_id_cost_comp_key UNIQUE (nomination_evaluation_id, cost_component);

ALTER TABLE ONLY public.cost_competency_analysis
    ADD CONSTRAINT cost_competency_analysis_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cost_competency_vendor_values
    ADD CONSTRAINT cost_competency_vendor_values_cost_analysis_id_vendor_id_key UNIQUE (cost_analysis_id, vendor_id);

ALTER TABLE ONLY public.cost_competency_vendor_values
    ADD CONSTRAINT cost_competency_vendor_values_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cost_regions
    ADD CONSTRAINT cost_regions_pkey PRIMARY KEY (location, region);

ALTER TABLE ONLY public.daily_production_entries
    ADD CONSTRAINT daily_production_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.detailed_inspection_reports
    ADD CONSTRAINT detailed_inspection_reports_inspection_id_key UNIQUE (inspection_id);

ALTER TABLE ONLY public.detailed_inspection_reports
    ADD CONSTRAINT detailed_inspection_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.diagram_annotations
    ADD CONSTRAINT diagram_annotations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.evaluation_criteria_weights
    ADD CONSTRAINT evaluation_criteria_weights_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.exchange_rates
    ADD CONSTRAINT exchange_rates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.factory_quote_rates
    ADD CONSTRAINT factory_quote_rates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.freight_rate_benchmarks
    ADD CONSTRAINT freight_rate_benchmarks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fx_rate_snapshots
    ADD CONSTRAINT fx_rate_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fx_rate_snapshots
    ADD CONSTRAINT fx_rate_snapshots_provider_base_currency_quote_currency_rat_key UNIQUE (provider, base_currency, quote_currency, rate_date);

ALTER TABLE ONLY public.im_reference_data
    ADD CONSTRAINT im_reference_data_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.inspection_operation_defaults
    ADD CONSTRAINT inspection_operation_defaults_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.lhr_wage_benchmarks
    ADD CONSTRAINT lhr_wage_benchmarks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.location_cost_parameters
    ADD CONSTRAINT location_cost_parameters_pkey PRIMARY KEY (location);

ALTER TABLE ONLY public.location_machine_class_economics
    ADD CONSTRAINT location_machine_class_economics_pkey PRIMARY KEY (location, machine_class);

ALTER TABLE ONLY public.lot_vendor_assignments
    ADD CONSTRAINT lot_vendor_assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.lot_vendor_assignments
    ADD CONSTRAINT lot_vendor_assignments_production_lot_id_bom_item_id_vendor_id_ UNIQUE (production_lot_id, bom_item_id, vendor_id);

ALTER TABLE ONLY public.lhr_benchmark_rates
    ADD CONSTRAINT lsr_benchmark_rates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.lhr_records
    ADD CONSTRAINT lsr_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.machine_rate_market_bands
    ADD CONSTRAINT machine_rate_market_bands_pkey PRIMARY KEY (location, machine_class);

ALTER TABLE ONLY public.machine_region_rates
    ADD CONSTRAINT machine_region_rates_pkey PRIMARY KEY (machine_id, region);

ALTER TABLE ONLY public.machining_reference_data
    ADD CONSTRAINT machining_reference_data_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.material_aliases
    ADD CONSTRAINT material_aliases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.material_categories
    ADD CONSTRAINT material_categories_category_code_key UNIQUE (category_code);

ALTER TABLE ONLY public.material_categories
    ADD CONSTRAINT material_categories_category_name_key UNIQUE (category_name);

ALTER TABLE ONLY public.material_categories
    ADD CONSTRAINT material_categories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.material_density_lookup
    ADD CONSTRAINT material_density_lookup_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.material_family_price_history
    ADD CONSTRAINT material_family_price_history_pkey PRIMARY KEY (family, location, as_of);

ALTER TABLE ONLY public.material_price_families
    ADD CONSTRAINT material_price_families_pkey PRIMARY KEY (family, location);

ALTER TABLE ONLY public.material_price_family_indices
    ADD CONSTRAINT material_price_family_indices_pkey PRIMARY KEY (family, location, index_code);

ALTER TABLE ONLY public.material_price_refresh
    ADD CONSTRAINT material_price_refresh_pkey PRIMARY KEY (only_row);

ALTER TABLE ONLY public.material_process_compatibility
    ADD CONSTRAINT material_process_compatibility_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.material_stock_prices
    ADD CONSTRAINT material_stock_prices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.material_stock_prices
    ADD CONSTRAINT material_stock_prices_reference_material_stock_form_locatio_key UNIQUE (reference_material, stock_form, location);

ALTER TABLE ONLY public.material_tracking_history
    ADD CONSTRAINT material_tracking_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.material_type_classes
    ADD CONSTRAINT material_type_classes_pkey PRIMARY KEY (material_type);

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mhr_benchmark_rates
    ADD CONSTRAINT mhr_benchmark_rates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mhr_records
    ADD CONSTRAINT mhr_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.model_previews
    ADD CONSTRAINT model_previews_pkey PRIMARY KEY (source_path);

ALTER TABLE ONLY public.nomination_evaluation_criteria
    ADD CONSTRAINT nomination_evaluation_criteri_nomination_evaluation_id_crit_key UNIQUE (nomination_evaluation_id, criteria_name);

ALTER TABLE ONLY public.nomination_evaluation_criteria
    ADD CONSTRAINT nomination_evaluation_criteria_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.nomination_factor_weights
    ADD CONSTRAINT nomination_factor_weights_nomination_evaluation_id_key UNIQUE (nomination_evaluation_id);

ALTER TABLE ONLY public.nomination_factor_weights
    ADD CONSTRAINT nomination_factor_weights_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.organization_exchange_rates
    ADD CONSTRAINT organization_exchange_rates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.organization_members
    ADD CONSTRAINT organization_members_organization_id_user_id_key UNIQUE (organization_id, user_id);

ALTER TABLE ONLY public.organization_members
    ADD CONSTRAINT organization_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.packaging_logistics_cost_records
    ADD CONSTRAINT packaging_logistics_cost_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.part_wise_cost_analysis
    ADD CONSTRAINT part_wise_cost_analysis_nomination_id_bom_item_id_vendor_id_key UNIQUE (nomination_id, bom_item_id, vendor_id);

ALTER TABLE ONLY public.part_wise_cost_analysis
    ADD CONSTRAINT part_wise_cost_analysis_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.part_wise_cost_base_data
    ADD CONSTRAINT part_wise_cost_base_data_nomination_id_bom_item_id_key UNIQUE (nomination_id, bom_item_id);

ALTER TABLE ONLY public.part_wise_cost_base_data
    ADD CONSTRAINT part_wise_cost_base_data_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.platform_admins
    ADD CONSTRAINT platform_admins_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.price_index_observations
    ADD CONSTRAINT price_index_observations_pkey PRIMARY KEY (index_code, period);

ALTER TABLE ONLY public.price_indices
    ADD CONSTRAINT price_indices_pkey PRIMARY KEY (code);

ALTER TABLE ONLY public.process_calculator_mappings
    ADD CONSTRAINT process_calculator_mappings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.process_cost_records
    ADD CONSTRAINT process_cost_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.process_material_groups
    ADD CONSTRAINT process_material_groups_pkey PRIMARY KEY (process_group, material_group);

ALTER TABLE ONLY public.process_planning_specifications
    ADD CONSTRAINT process_planning_specifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.process_reference_tables
    ADD CONSTRAINT process_reference_tables_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.process_subtasks
    ADD CONSTRAINT process_subtasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.process_table_rows
    ADD CONSTRAINT process_table_rows_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.process_taxonomy_aliases
    ADD CONSTRAINT process_taxonomy_aliases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.process_taxonomy_operations
    ADD CONSTRAINT process_taxonomy_operations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.process_taxonomy
    ADD CONSTRAINT process_taxonomy_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.processes
    ADD CONSTRAINT processes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.procured_parts_cost_records
    ADD CONSTRAINT procured_parts_cost_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_entries
    ADD CONSTRAINT production_entries_lot_id_process_id_entry_date_shift_key UNIQUE (lot_id, process_id, entry_date, shift);

ALTER TABLE ONLY public.production_entries
    ADD CONSTRAINT production_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_lot_bom_items
    ADD CONSTRAINT production_lot_bom_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_lot_bom_items
    ADD CONSTRAINT production_lot_bom_items_production_lot_id_bom_item_id_key UNIQUE (production_lot_id, bom_item_id);

ALTER TABLE ONLY public.production_lot_materials
    ADD CONSTRAINT production_lot_materials_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_lot_materials
    ADD CONSTRAINT production_lot_materials_production_lot_id_bom_item_id_key UNIQUE (production_lot_id, bom_item_id);

ALTER TABLE ONLY public.production_lots
    ADD CONSTRAINT production_lots_lot_number_key UNIQUE (lot_number);

ALTER TABLE ONLY public.production_lots
    ADD CONSTRAINT production_lots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_material_alerts
    ADD CONSTRAINT production_material_alerts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_monitoring_metrics
    ADD CONSTRAINT production_monitoring_metrics_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_monitoring_metrics
    ADD CONSTRAINT production_monitoring_metrics_production_lot_id_production__key UNIQUE (production_lot_id, production_process_id, metric_date, metric_type);

ALTER TABLE ONLY public.production_processes
    ADD CONSTRAINT production_processes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.project_team_members
    ADD CONSTRAINT project_team_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.project_team_members
    ADD CONSTRAINT project_team_members_project_id_user_id_key UNIQUE (project_id, user_id);

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quality_approved_items
    ADD CONSTRAINT quality_approved_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quality_inspection_results
    ADD CONSTRAINT quality_inspection_results_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quality_inspections
    ADD CONSTRAINT quality_inspections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quality_non_conformances
    ADD CONSTRAINT quality_non_conformances_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quality_plans
    ADD CONSTRAINT quality_plans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.quality_plans
    ADD CONSTRAINT quality_plans_plan_key_key UNIQUE (plan_key);

ALTER TABLE ONLY public.raw_material_cost_records
    ADD CONSTRAINT raw_material_cost_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.raw_material_properties
    ADD CONSTRAINT raw_material_properties_pkey PRIMARY KEY (raw_material_id, property_key);

ALTER TABLE ONLY public.raw_materials
    ADD CONSTRAINT raw_materials_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.region_cost_inputs
    ADD CONSTRAINT region_cost_inputs_pkey PRIMARY KEY (location, region);

ALTER TABLE ONLY public.region_labour_rates
    ADD CONSTRAINT region_labour_rates_pkey PRIMARY KEY (location, region, wage_grade);

ALTER TABLE ONLY public.remarks_comments
    ADD CONSTRAINT remark_comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.remarks_and_issues
    ADD CONSTRAINT remarks_and_issues_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rfq_email_logs
    ADD CONSTRAINT rfq_email_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rfq_email_quota
    ADD CONSTRAINT rfq_email_quota_pkey PRIMARY KEY (organization_id, day);

ALTER TABLE ONLY public.rfq_records
    ADD CONSTRAINT rfq_records_organization_rfq_number_key UNIQUE NULLS NOT DISTINCT (organization_id, rfq_number);

ALTER TABLE ONLY public.rfq_records
    ADD CONSTRAINT rfq_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rfq_responses
    ADD CONSTRAINT rfq_responses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rfq_tracking_parts
    ADD CONSTRAINT rfq_tracking_parts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rfq_tracking_parts
    ADD CONSTRAINT rfq_tracking_parts_rfq_tracking_id_bom_item_id_key UNIQUE (rfq_tracking_id, bom_item_id);

ALTER TABLE ONLY public.rfq_tracking
    ADD CONSTRAINT rfq_tracking_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rfq_tracking_vendors
    ADD CONSTRAINT rfq_tracking_vendors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rfq_tracking_vendors
    ADD CONSTRAINT rfq_tracking_vendors_rfq_tracking_id_vendor_id_key UNIQUE (rfq_tracking_id, vendor_id);

ALTER TABLE ONLY public.sm_lookup_handling_time
    ADD CONSTRAINT sm_lookup_handling_time_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_inspection_time
    ADD CONSTRAINT sm_lookup_inspection_time_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_laser_cut
    ADD CONSTRAINT sm_lookup_laser_cut_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_manual_stroke
    ADD CONSTRAINT sm_lookup_manual_stroke_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_op_setup_time
    ADD CONSTRAINT sm_lookup_op_setup_time_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_pem_hardware
    ADD CONSTRAINT sm_lookup_pem_hardware_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_roll_forming
    ADD CONSTRAINT sm_lookup_roll_forming_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_sampling_plan
    ADD CONSTRAINT sm_lookup_sampling_plan_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_stroke_rate
    ADD CONSTRAINT sm_lookup_stroke_rate_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_tool_setup
    ADD CONSTRAINT sm_lookup_tool_setup_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_tooling_component_costs
    ADD CONSTRAINT sm_lookup_tooling_component_costs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_turret_punch
    ADD CONSTRAINT sm_lookup_turret_punch_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_waterjet_abrasive_rate
    ADD CONSTRAINT sm_lookup_waterjet_abrasive_rate_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_lookup_waterjet_cut
    ADD CONSTRAINT sm_lookup_waterjet_cut_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sm_reference_data
    ADD CONSTRAINT sm_reference_data_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.subtask_bom_requirements
    ADD CONSTRAINT subtask_bom_requirements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_capability_benchmarks
    ADD CONSTRAINT supplier_capability_benchmarks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_activities
    ADD CONSTRAINT supplier_evaluation_activities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_group_bom_items
    ADD CONSTRAINT supplier_evaluation_group_bom_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_group_processes
    ADD CONSTRAINT supplier_evaluation_group_processes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_groups
    ADD CONSTRAINT supplier_evaluation_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_records
    ADD CONSTRAINT supplier_evaluation_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_rfq_line_items
    ADD CONSTRAINT supplier_evaluation_rfq_line_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_rfq_responses
    ADD CONSTRAINT supplier_evaluation_rfq_responses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_snapshots
    ADD CONSTRAINT supplier_evaluation_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_evaluation_vendor_selections
    ADD CONSTRAINT supplier_evaluation_vendor_selections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_kpi_benchmarks
    ADD CONSTRAINT supplier_kpi_benchmarks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_nomination_bom_part_vendors
    ADD CONSTRAINT supplier_nomination_bom_part_vendors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_nomination_bom_parts
    ADD CONSTRAINT supplier_nomination_bom_parts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_nomination_evaluations
    ADD CONSTRAINT supplier_nomination_evaluations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_performance_records
    ADD CONSTRAINT supplier_performance_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_ranking_calculations
    ADD CONSTRAINT supplier_ranking_calculations_nomination_evaluation_id_vend_key UNIQUE (nomination_evaluation_id, vendor_id);

ALTER TABLE ONLY public.supplier_ranking_calculations
    ADD CONSTRAINT supplier_ranking_calculations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sustainability_factors
    ADD CONSTRAINT sustainability_factors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tooling_cost_records
    ADD CONSTRAINT tooling_cost_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_nomination_bom_parts
    ADD CONSTRAINT uk_nomination_bom_part UNIQUE (nomination_evaluation_id, bom_item_id);

ALTER TABLE ONLY public.supplier_nomination_bom_part_vendors
    ADD CONSTRAINT uk_nomination_bom_part_vendor UNIQUE (nomination_bom_part_id, vendor_id);

ALTER TABLE ONLY public.subtask_bom_requirements
    ADD CONSTRAINT uk_subtask_bom_requirements_unique UNIQUE (subtask_id, bom_item_id);

ALTER TABLE ONLY public.diagram_annotations
    ADD CONSTRAINT unique_balloon_number_per_diagram UNIQUE (balloon_diagram_id, balloon_number);

ALTER TABLE ONLY public.process_planning_specifications
    ADD CONSTRAINT unique_bom_item_project UNIQUE (bom_item_id, project_id);

ALTER TABLE ONLY public.supplier_evaluation_vendor_selections
    ADD CONSTRAINT unique_evaluation_vendor UNIQUE (evaluation_group_id, vendor_id);

ALTER TABLE ONLY public.supplier_evaluation_snapshots
    ADD CONSTRAINT unique_evaluation_version UNIQUE (evaluation_id, version);

ALTER TABLE ONLY public.calculator_fields
    ADD CONSTRAINT unique_field_name_per_calculator UNIQUE (calculator_id, field_name);

ALTER TABLE ONLY public.calculator_formulas
    ADD CONSTRAINT unique_formula_name_per_calculator UNIQUE (calculator_id, formula_name);

ALTER TABLE ONLY public.supplier_evaluation_group_bom_items
    ADD CONSTRAINT unique_group_bom_item UNIQUE (evaluation_group_id, bom_item_id);

ALTER TABLE ONLY public.supplier_evaluation_group_processes
    ADD CONSTRAINT unique_group_process UNIQUE (evaluation_group_id, process_id);

ALTER TABLE ONLY public.process_calculator_mappings
    ADD CONSTRAINT unique_process_calculator_mapping UNIQUE (process_group, process_route, operation);

ALTER TABLE ONLY public.process_taxonomy_operations
    ADD CONSTRAINT unique_process_taxonomy_operation UNIQUE (canonical_process_id, raw_compound_string);

ALTER TABLE ONLY public.process_taxonomy
    ADD CONSTRAINT unique_process_taxonomy_row UNIQUE (process_group, process_name);

ALTER TABLE ONLY public.supplier_evaluation_rfq_line_items
    ADD CONSTRAINT unique_response_bom_item UNIQUE (rfq_response_id, bom_item_id);

ALTER TABLE ONLY public.rfq_responses
    ADD CONSTRAINT unique_rfq_vendor_item UNIQUE (rfq_id, vendor_id, bom_item_id);

ALTER TABLE ONLY public.evaluation_criteria_weights
    ADD CONSTRAINT unique_user_project_weights UNIQUE (user_id, project_id);

ALTER TABLE ONLY public.supplier_evaluation_records
    ADD CONSTRAINT unique_vendor_bom_evaluation UNIQUE (vendor_id, bom_item_id, evaluation_round, user_id);

ALTER TABLE ONLY public.supplier_evaluation_rfq_responses
    ADD CONSTRAINT unique_vendor_response UNIQUE (evaluation_group_id, vendor_selection_id);

ALTER TABLE ONLY public.bom_item_costs
    ADD CONSTRAINT uq_bom_item_costs_bom_item_user UNIQUE (bom_item_id, user_id);

ALTER TABLE ONLY public.lhr_benchmark_rates
    ADD CONSTRAINT uq_lsr_benchmark_code UNIQUE (labour_code);

ALTER TABLE ONLY public.lhr_benchmark_rates
    ADD CONSTRAINT uq_lsr_benchmark_location_group UNIQUE (location, process_group);

ALTER TABLE ONLY public.lhr_records
    ADD CONSTRAINT uq_lsr_user_labour_code UNIQUE (user_id, labour_code);

ALTER TABLE ONLY public.mhr_benchmark_rates
    ADD CONSTRAINT uq_mhr_bm_machine_group_loc UNIQUE (machine_name, process_group, location);

ALTER TABLE ONLY public.process_reference_tables
    ADD CONSTRAINT uq_proc_ref_table_name UNIQUE (process_id, table_name);

ALTER TABLE ONLY public.process_calculator_mappings
    ADD CONSTRAINT uq_process_calculator_mapping UNIQUE (process_group, process_route, operation);

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY public.user_session_activity
    ADD CONSTRAINT user_session_activity_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY public.vave_bom
    ADD CONSTRAINT vave_bom_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vave_ideas
    ADD CONSTRAINT vave_ideas_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vave_projects
    ADD CONSTRAINT vave_projects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vave_should_costs
    ADD CONSTRAINT vave_should_costs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_contacts
    ADD CONSTRAINT vendor_contacts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_equipment
    ADD CONSTRAINT vendor_equipment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_evaluation_scores
    ADD CONSTRAINT vendor_evaluation_scores_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_evaluation_scores
    ADD CONSTRAINT vendor_evaluation_scores_vendor_nomination_evaluation_id_cr_key UNIQUE (vendor_nomination_evaluation_id, criteria_id);

ALTER TABLE ONLY public.vendor_nomination_evaluations
    ADD CONSTRAINT vendor_nomination_evaluations_nomination_evaluation_id_vend_key UNIQUE (nomination_evaluation_id, vendor_id);

ALTER TABLE ONLY public.vendor_nomination_evaluations
    ADD CONSTRAINT vendor_nomination_evaluations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_quote_line_items
    ADD CONSTRAINT vendor_quote_line_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_quote_line_items
    ADD CONSTRAINT vendor_quote_line_items_vendor_quote_id_bom_item_id_key UNIQUE (vendor_quote_id, bom_item_id);

ALTER TABLE ONLY public.vendor_quote_line_items
    ADD CONSTRAINT vendor_quote_line_items_vendor_quote_id_line_number_key UNIQUE (vendor_quote_id, line_number);

ALTER TABLE ONLY public.vendor_quotes
    ADD CONSTRAINT vendor_quotes_nomination_evaluation_id_vendor_id_quote_numb_key UNIQUE (nomination_evaluation_id, vendor_id, quote_number);

ALTER TABLE ONLY public.vendor_quotes
    ADD CONSTRAINT vendor_quotes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_rating_matrix
    ADD CONSTRAINT vendor_rating_matrix_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_ratings
    ADD CONSTRAINT vendor_ratings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_services
    ADD CONSTRAINT vendor_services_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_supplier_code_key UNIQUE (supplier_code);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);

CREATE INDEX external_identities_user ON auth.external_identities USING btree (user_id);

CREATE INDEX link_events_login ON auth.link_events USING btree (provider, provider_id, at DESC);

CREATE INDEX link_events_user ON auth.link_events USING btree (user_id, at DESC) WHERE (user_id IS NOT NULL);

CREATE INDEX audit_events_actor_at ON public.audit_events USING btree (actor_id, at DESC) WHERE (actor_id IS NOT NULL);

CREATE INDEX audit_events_org_at ON public.audit_events USING btree (org_id, at DESC);

CREATE INDEX bom_items_model_awaiting_mesh_idx ON public.bom_items USING btree (file_3d_path) WHERE (public.model_preview_kind(file_3d_path) = 'cad'::text);

CREATE INDEX bom_items_model_without_picture_idx ON public.bom_items USING btree (file_3d_path) WHERE ((thumbnail_url IS NULL) AND (file_3d_path IS NOT NULL));

CREATE INDEX cad_upload_drawings_read_before ON public.cad_upload_drawings USING btree (organization_id, sha256, reader) WHERE (reading IS NOT NULL);

CREATE INDEX cad_upload_drawings_same_file ON public.cad_upload_drawings USING btree (organization_id, sha256) WHERE (sha256 IS NOT NULL);

CREATE INDEX cad_uploads_held_waiting ON public.cad_uploads USING btree (created_by, sha256) WHERE (held AND (approved_at IS NULL));

CREATE INDEX cad_uploads_queue ON public.cad_uploads USING btree (created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text, 'analysed'::text, 'materializing'::text]));

CREATE UNIQUE INDEX cost_regions_one_default ON public.cost_regions USING btree (location) WHERE is_default;

CREATE UNIQUE INDEX freight_rate_benchmarks_rate_type ON public.freight_rate_benchmarks USING btree (rate_type);

CREATE INDEX idx_ai_usage_calls_called_at ON public.ai_usage_calls USING btree (called_at);

CREATE INDEX idx_ai_usage_calls_chat ON public.ai_usage_calls USING btree (chat_id) WHERE ((chat_id IS NOT NULL) AND (project_id IS NULL));

CREATE INDEX idx_ai_usage_calls_project ON public.ai_usage_calls USING btree (project_id) WHERE (project_id IS NOT NULL);

CREATE INDEX idx_ai_usage_daily_org ON public.ai_usage_daily USING btree (usage_date, organization_id);

CREATE INDEX idx_authorized_users_active ON public.authorized_users USING btree (is_active);

CREATE INDEX idx_authorized_users_email ON public.authorized_users USING btree (email);

CREATE INDEX idx_balloon_diagrams_bom_id ON public.balloon_diagrams USING btree (bom_id);

CREATE INDEX idx_balloon_diagrams_project_id ON public.balloon_diagrams USING btree (project_id);

CREATE INDEX idx_benchmark_sessions_owner_id ON public.benchmark_sessions USING btree (owner_id);

CREATE INDEX idx_benchmark_sessions_status ON public.benchmark_sessions USING btree (status);

CREATE INDEX idx_bom_item_costs_organization_id ON public.bom_item_costs USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_bom_item_stars_bom ON public.bom_item_stars USING btree (bom_id);

CREATE INDEX idx_bom_item_stars_item ON public.bom_item_stars USING btree (bom_item_id);

CREATE INDEX idx_bom_item_stars_user_bom ON public.bom_item_stars USING btree (user_id, bom_id);

CREATE INDEX idx_bom_items_analysis_timestamp ON public.bom_items USING btree (analysis_timestamp DESC) WHERE (analysis_timestamp IS NOT NULL);

CREATE INDEX idx_bom_items_analyzed ON public.bom_items USING btree (bom_id, analysis_timestamp DESC) WHERE (analysis_timestamp IS NOT NULL);

CREATE INDEX idx_bom_items_bom_id ON public.bom_items USING btree (bom_id);

CREATE INDEX idx_bom_items_bom_type_adaptive ON public.bom_items USING btree (bom_id, item_type);

CREATE INDEX idx_bom_items_difficulty_level ON public.bom_items USING btree (difficulty_level) WHERE (difficulty_level IS NOT NULL);

CREATE INDEX idx_bom_items_drawing_extraction ON public.bom_items USING gin (drawing_extraction) WHERE (drawing_extraction IS NOT NULL);

CREATE INDEX idx_bom_items_family_classification ON public.bom_items USING btree (family_classification) WHERE (family_classification IS NOT NULL);

CREATE INDEX idx_bom_items_geometry_hash ON public.bom_items USING btree (geometry_hash) WHERE (geometry_hash IS NOT NULL);

CREATE INDEX idx_bom_items_item_type ON public.bom_items USING btree (item_type);

CREATE INDEX idx_bom_items_make_buy ON public.bom_items USING btree (make_buy);

CREATE INDEX idx_bom_items_manufacturability_score ON public.bom_items USING btree (manufacturability_score DESC) WHERE (manufacturability_score IS NOT NULL);

CREATE INDEX idx_bom_items_organization_id ON public.bom_items USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_bom_items_parent_item_id ON public.bom_items USING btree (parent_item_id) WHERE (parent_item_id IS NOT NULL);

CREATE INDEX idx_bom_items_recommended_processes ON public.bom_items USING gin (recommended_processes) WHERE (recommended_processes IS NOT NULL);

CREATE INDEX idx_bom_items_sort_order ON public.bom_items USING btree (bom_id, sort_order);

CREATE INDEX idx_bom_items_unit_cost ON public.bom_items USING btree (unit_cost) WHERE (unit_cost > (0)::numeric);

CREATE INDEX idx_bom_items_user_id ON public.bom_items USING btree (user_id);

CREATE INDEX idx_boms_approved_by ON public.boms USING btree (approved_by) WHERE (approved_by IS NOT NULL);

CREATE INDEX idx_boms_organization_id ON public.boms USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_boms_project_active_adaptive ON public.boms USING btree (project_id) WHERE (is_active = true);

CREATE INDEX idx_boms_project_id ON public.boms USING btree (project_id);

CREATE INDEX idx_boms_status ON public.boms USING btree (status);

CREATE INDEX idx_boms_user_id ON public.boms USING btree (user_id);

CREATE INDEX idx_calculators_associated_process ON public.calculators USING btree (associated_process_id) WHERE (associated_process_id IS NOT NULL);

CREATE INDEX idx_calculators_category ON public.calculators USING btree (calc_category);

CREATE INDEX idx_calculators_is_global ON public.calculators USING btree (is_global);

CREATE INDEX idx_calculators_organization_id ON public.calculators USING btree (organization_id);

CREATE INDEX idx_calculators_public ON public.calculators USING btree (is_public) WHERE (is_public = true);

CREATE INDEX idx_calculators_template ON public.calculators USING btree (is_template) WHERE (is_template = true);

CREATE INDEX idx_calculators_type ON public.calculators USING btree (calculator_type);

CREATE INDEX idx_calculators_user_id ON public.calculators USING btree (user_id);

CREATE INDEX idx_capability_criteria_nomination ON public.capability_criteria USING btree (nomination_evaluation_id);

CREATE INDEX idx_capability_vendor_scores_criteria ON public.capability_vendor_scores USING btree (criteria_id);

CREATE INDEX idx_child_part_cost_records_bom_item_id ON public.child_part_cost_records USING btree (bom_item_id);

CREATE INDEX idx_child_part_cost_records_is_active ON public.child_part_cost_records USING btree (is_active);

CREATE INDEX idx_child_part_cost_records_make_buy ON public.child_part_cost_records USING btree (make_buy);

CREATE INDEX idx_child_part_cost_records_part_number ON public.child_part_cost_records USING btree (part_number) WHERE (part_number IS NOT NULL);

CREATE INDEX idx_child_part_cost_records_supplier_id ON public.child_part_cost_records USING btree (supplier_id) WHERE (supplier_id IS NOT NULL);

CREATE INDEX idx_child_part_cost_records_user_id ON public.child_part_cost_records USING btree (user_id);

CREATE UNIQUE INDEX idx_child_part_cost_unique ON public.child_part_cost_records USING btree (bom_item_id, user_id);

CREATE INDEX idx_commodity_code ON public.commodity_price_history USING btree (commodity_code, price_date DESC);

CREATE UNIQUE INDEX idx_commodity_date ON public.commodity_price_history USING btree (commodity_code, price_date);

CREATE INDEX idx_cost_competency_analysis_nomination ON public.cost_competency_analysis USING btree (nomination_evaluation_id);

CREATE INDEX idx_cost_competency_vendor_values_analysis ON public.cost_competency_vendor_values USING btree (cost_analysis_id);

CREATE INDEX idx_daily_prod_entries_date ON public.daily_production_entries USING btree (entry_date);

CREATE INDEX idx_daily_prod_entries_entered_by ON public.daily_production_entries USING btree (entered_by);

CREATE INDEX idx_daily_prod_entries_lot_id ON public.daily_production_entries USING btree (production_lot_id);

CREATE INDEX idx_daily_prod_entries_process_id ON public.daily_production_entries USING btree (production_process_id);

CREATE INDEX idx_detailed_inspection_reports_inspection_date ON public.detailed_inspection_reports USING btree (inspection_date);

CREATE INDEX idx_detailed_inspection_reports_inspection_id ON public.detailed_inspection_reports USING btree (inspection_id);

CREATE INDEX idx_detailed_inspection_reports_organization_id ON public.detailed_inspection_reports USING btree (organization_id);

CREATE INDEX idx_detailed_inspection_reports_status ON public.detailed_inspection_reports USING btree (status);

CREATE INDEX idx_diagram_annotations_balloon_diagram_id ON public.diagram_annotations USING btree (balloon_diagram_id);

CREATE INDEX idx_diagram_annotations_balloon_number ON public.diagram_annotations USING btree (balloon_number);

CREATE INDEX idx_diagram_annotations_bom_item_id ON public.diagram_annotations USING btree (bom_item_id);

CREATE INDEX idx_dir_inspection_id ON public.detailed_inspection_reports USING btree (inspection_id);

CREATE INDEX idx_eval_snapshot_created ON public.supplier_evaluation_snapshots USING btree (created_at DESC);

CREATE INDEX idx_eval_snapshot_evaluation ON public.supplier_evaluation_snapshots USING btree (evaluation_id);

CREATE INDEX idx_eval_snapshot_hash ON public.supplier_evaluation_snapshots USING btree (snapshot_hash);

CREATE INDEX idx_eval_snapshot_reason ON public.supplier_evaluation_snapshots USING btree (snapshot_reason);

CREATE INDEX idx_eval_weights_project ON public.evaluation_criteria_weights USING btree (project_id);

CREATE INDEX idx_eval_weights_user ON public.evaluation_criteria_weights USING btree (user_id);

CREATE INDEX idx_evaluation_activities_created ON public.supplier_evaluation_activities USING btree (created_at DESC);

CREATE INDEX idx_evaluation_activities_group ON public.supplier_evaluation_activities USING btree (evaluation_group_id);

CREATE INDEX idx_evaluation_activities_type ON public.supplier_evaluation_activities USING btree (activity_type);

CREATE INDEX idx_evaluation_group_bom_items_bom_item ON public.supplier_evaluation_group_bom_items USING btree (bom_item_id);

CREATE INDEX idx_evaluation_group_bom_items_group ON public.supplier_evaluation_group_bom_items USING btree (evaluation_group_id);

CREATE INDEX idx_evaluation_group_processes_group ON public.supplier_evaluation_group_processes USING btree (evaluation_group_id);

CREATE INDEX idx_evaluation_group_processes_process ON public.supplier_evaluation_group_processes USING btree (process_id);

CREATE INDEX idx_evaluation_groups_deadlines ON public.supplier_evaluation_groups USING btree (evaluation_deadline) WHERE (evaluation_deadline IS NOT NULL);

CREATE INDEX idx_evaluation_groups_priority ON public.supplier_evaluation_groups USING btree (priority);

CREATE INDEX idx_evaluation_groups_rfq_status ON public.supplier_evaluation_groups USING btree (rfq_status);

CREATE INDEX idx_evaluation_groups_vendor_status ON public.supplier_evaluation_groups USING btree (vendor_selection_status);

CREATE INDEX idx_exchange_rates_pair ON public.exchange_rates USING btree (from_currency, to_currency, is_active);

CREATE INDEX idx_fields_calculator_id ON public.calculator_fields USING btree (calculator_id);

CREATE INDEX idx_fields_data_source ON public.calculator_fields USING btree (data_source) WHERE (data_source IS NOT NULL);

CREATE INDEX idx_fields_order ON public.calculator_fields USING btree (calculator_id, display_order);

CREATE INDEX idx_fields_type ON public.calculator_fields USING btree (field_type);

CREATE INDEX idx_formulas_calculator_id ON public.calculator_formulas USING btree (calculator_id);

CREATE INDEX idx_formulas_execution_order ON public.calculator_formulas USING btree (calculator_id, execution_order);

CREATE INDEX idx_formulas_primary_result ON public.calculator_formulas USING btree (calculator_id) WHERE (is_primary_result = true);

CREATE INDEX idx_fx_rate_snapshots_lookup ON public.fx_rate_snapshots USING btree (base_currency, quote_currency, rate_date DESC);

CREATE INDEX idx_lhr_bm_location ON public.lhr_benchmark_rates USING btree (location);

CREATE INDEX idx_lhr_bm_process_group ON public.lhr_benchmark_rates USING btree (process_group);

CREATE INDEX idx_lhr_records_organization_id ON public.lhr_records USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_lot_vendor_assignments_production_lot_id ON public.lot_vendor_assignments USING btree (production_lot_id);

CREATE INDEX idx_lot_vendor_assignments_vendor_id ON public.lot_vendor_assignments USING btree (vendor_id);

CREATE INDEX idx_lsr_machine_name ON public.lhr_records USING btree (user_id, machine_name);

CREATE INDEX idx_lsr_process_group ON public.lhr_records USING btree (user_id, process_group);

CREATE INDEX idx_lsr_records_country_code ON public.lhr_records USING btree (country_code);

CREATE INDEX idx_lsr_records_is_global ON public.lhr_records USING btree (is_global);

CREATE INDEX idx_lsr_user_id ON public.lhr_records USING btree (user_id);

CREATE INDEX idx_lsr_wage_grade ON public.lhr_records USING btree (wage_grade);

CREATE UNIQUE INDEX idx_mat_proc_compat ON public.material_process_compatibility USING btree (material_name, process_name);

CREATE INDEX idx_mat_proc_score ON public.material_process_compatibility USING btree (process_name, compatibility_score DESC);

CREATE INDEX idx_mat_tracking_history_date ON public.material_tracking_history USING btree (performed_at);

CREATE INDEX idx_mat_tracking_history_material ON public.material_tracking_history USING btree (production_lot_material_id);

CREATE INDEX idx_material_density_category ON public.material_density_lookup USING btree (material_category);

CREATE UNIQUE INDEX idx_material_density_grade ON public.material_density_lookup USING btree (lower(material_grade));

CREATE INDEX idx_material_density_name ON public.material_density_lookup USING btree (lower(material_name));

CREATE INDEX idx_materials_organization_id ON public.materials USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_materials_type ON public.materials USING btree (type);

CREATE INDEX idx_materials_user_id ON public.materials USING btree (user_id);

CREATE INDEX idx_materials_vendor_id ON public.materials USING btree (vendor_id) WHERE (vendor_id IS NOT NULL);

CREATE INDEX idx_mhr_benchmark_machine_class ON public.mhr_benchmark_rates USING btree (machine_class, location);

CREATE INDEX idx_mhr_bm_location ON public.mhr_benchmark_rates USING btree (location);

CREATE INDEX idx_mhr_bm_process_group ON public.mhr_benchmark_rates USING btree (process_group);

CREATE INDEX idx_mhr_process_group ON public.mhr_records USING btree (user_id, process_group);

CREATE INDEX idx_mhr_records_available_by_class ON public.mhr_records USING btree (location, machine_class) WHERE (((availability_status)::text = 'available'::text) AND (next_available_at IS NULL));

CREATE INDEX idx_mhr_records_canonical_process_id ON public.mhr_records USING btree (canonical_process_id);

CREATE INDEX idx_mhr_records_capability ON public.mhr_records USING btree (location, machine_class, availability_status, capability_source) WHERE ((availability_status)::text = 'available'::text);

CREATE INDEX idx_mhr_records_country_code ON public.mhr_records USING btree (country_code);

CREATE INDEX idx_mhr_records_effective_process_group ON public.mhr_records USING btree (effective_process_group);

CREATE INDEX idx_mhr_records_is_global ON public.mhr_records USING btree (is_global);

CREATE INDEX idx_mhr_records_manual_entry ON public.mhr_records USING btree (is_manual_entry) WHERE (is_manual_entry = true);

CREATE INDEX idx_mhr_records_organization_id ON public.mhr_records USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_mhr_records_tags ON public.mhr_records USING gin (tags);

CREATE INDEX idx_mhr_user_id ON public.mhr_records USING btree (user_id);

CREATE INDEX idx_mhr_wage_grade ON public.mhr_records USING btree (wage_grade);

CREATE INDEX idx_nomination_bom_part_vendors_part_id ON public.supplier_nomination_bom_part_vendors USING btree (nomination_bom_part_id);

CREATE INDEX idx_nomination_bom_part_vendors_vendor_id ON public.supplier_nomination_bom_part_vendors USING btree (vendor_id);

CREATE INDEX idx_nomination_bom_parts_bom_item_id ON public.supplier_nomination_bom_parts USING btree (bom_item_id);

CREATE INDEX idx_nomination_bom_parts_nomination_id ON public.supplier_nomination_bom_parts USING btree (nomination_evaluation_id);

CREATE INDEX idx_nomination_evaluation_criteria_category ON public.nomination_evaluation_criteria USING btree (criteria_category);

CREATE INDEX idx_nomination_evaluation_criteria_nomination ON public.nomination_evaluation_criteria USING btree (nomination_evaluation_id);

CREATE INDEX idx_org_members_org_id ON public.organization_members USING btree (organization_id);

CREATE INDEX idx_org_members_user_id ON public.organization_members USING btree (user_id);

CREATE INDEX idx_organization_exchange_rates_org ON public.organization_exchange_rates USING btree (organization_id, currency);

CREATE INDEX idx_organizations_owner_id ON public.organizations USING btree (owner_id);

CREATE INDEX idx_packaging_logistics_cost_active ON public.packaging_logistics_cost_records USING btree (is_active) WHERE (is_active = true);

CREATE INDEX idx_packaging_logistics_cost_bom_item ON public.packaging_logistics_cost_records USING btree (bom_item_id);

CREATE INDEX idx_packaging_logistics_cost_created ON public.packaging_logistics_cost_records USING btree (created_at DESC);

CREATE INDEX idx_packaging_logistics_cost_records_organization_id ON public.packaging_logistics_cost_records USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_packaging_logistics_cost_type ON public.packaging_logistics_cost_records USING btree (logistics_type);

CREATE INDEX idx_packaging_logistics_cost_user ON public.packaging_logistics_cost_records USING btree (user_id);

CREATE INDEX idx_part_wise_cost_analysis_nomination_bom ON public.part_wise_cost_analysis USING btree (nomination_id, bom_item_id);

CREATE INDEX idx_part_wise_cost_analysis_nomination_id ON public.part_wise_cost_analysis USING btree (nomination_id);

CREATE INDEX idx_part_wise_cost_base_data_nomination_id ON public.part_wise_cost_base_data USING btree (nomination_id);

CREATE INDEX idx_pcm_machine_class ON public.process_calculator_mappings USING btree (machine_class);

CREATE INDEX idx_process_calculator_mappings_calculator_id ON public.process_calculator_mappings USING btree (calculator_id);

CREATE INDEX idx_process_calculator_mappings_canonical_process_id ON public.process_calculator_mappings USING btree (canonical_process_id);

CREATE INDEX idx_process_calculator_mappings_machine_category ON public.process_calculator_mappings USING btree (machine_category);

CREATE INDEX idx_process_calculator_mappings_operation ON public.process_calculator_mappings USING btree (operation);

CREATE INDEX idx_process_calculator_mappings_organization_id ON public.process_calculator_mappings USING btree (organization_id);

CREATE INDEX idx_process_calculator_mappings_process_group ON public.process_calculator_mappings USING btree (process_group);

CREATE INDEX idx_process_calculator_mappings_process_route ON public.process_calculator_mappings USING btree (process_route);

CREATE INDEX idx_process_cost_records_bom_item_category ON public.process_cost_records USING btree (bom_item_id, category) WHERE (category IS NOT NULL);

CREATE INDEX idx_process_cost_records_bom_item_id ON public.process_cost_records USING btree (bom_item_id);

CREATE INDEX idx_process_cost_records_is_active ON public.process_cost_records USING btree (is_active);

CREATE INDEX idx_process_cost_records_lsr_id ON public.process_cost_records USING btree (lhr_id);

CREATE INDEX idx_process_cost_records_mhr_id ON public.process_cost_records USING btree (mhr_id);

CREATE INDEX idx_process_cost_records_operation ON public.process_cost_records USING btree (operation);

CREATE INDEX idx_process_cost_records_organization_id ON public.process_cost_records USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_process_cost_records_process_group ON public.process_cost_records USING btree (process_group);

CREATE INDEX idx_process_cost_records_process_route ON public.process_cost_records USING btree (process_route);

CREATE INDEX idx_process_planning_specs_bom_item ON public.process_planning_specifications USING btree (bom_item_id);

CREATE INDEX idx_process_planning_specs_project ON public.process_planning_specifications USING btree (project_id);

CREATE INDEX idx_process_reference_tables_display_order ON public.process_reference_tables USING btree (display_order);

CREATE INDEX idx_process_reference_tables_process_id ON public.process_reference_tables USING btree (process_id);

CREATE INDEX idx_process_subtasks_production_process_id ON public.process_subtasks USING btree (production_process_id);

CREATE INDEX idx_process_table_rows_row_order ON public.process_table_rows USING btree (row_order);

CREATE INDEX idx_process_table_rows_table_id ON public.process_table_rows USING btree (table_id);

CREATE INDEX idx_process_taxonomy_machining_route_role ON public.process_taxonomy USING btree (machining_route_role);

CREATE INDEX idx_process_taxonomy_organization_id ON public.process_taxonomy USING btree (organization_id);

CREATE INDEX idx_process_taxonomy_process_group ON public.process_taxonomy USING btree (process_group);

CREATE INDEX idx_process_taxonomy_process_name ON public.process_taxonomy USING btree (process_name);

CREATE INDEX idx_process_taxonomy_roadmap_status ON public.process_taxonomy USING btree (roadmap_status);

CREATE INDEX idx_processes_group ON public.processes USING btree (process_group);

CREATE INDEX idx_processes_is_global ON public.processes USING btree (is_global);

CREATE INDEX idx_processes_user_id ON public.processes USING btree (user_id);

CREATE INDEX idx_procured_parts_cost_active ON public.procured_parts_cost_records USING btree (is_active) WHERE (is_active = true);

CREATE INDEX idx_procured_parts_cost_bom_item ON public.procured_parts_cost_records USING btree (bom_item_id);

CREATE INDEX idx_procured_parts_cost_created ON public.procured_parts_cost_records USING btree (created_at DESC);

CREATE INDEX idx_procured_parts_cost_records_organization_id ON public.procured_parts_cost_records USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_procured_parts_cost_supplier ON public.procured_parts_cost_records USING btree (supplier_name);

CREATE INDEX idx_procured_parts_cost_user ON public.procured_parts_cost_records USING btree (user_id);

CREATE INDEX idx_prod_alerts_created ON public.production_material_alerts USING btree (created_at);

CREATE INDEX idx_prod_alerts_lot_id ON public.production_material_alerts USING btree (production_lot_id);

CREATE INDEX idx_prod_alerts_status ON public.production_material_alerts USING btree (status);

CREATE INDEX idx_prod_alerts_type ON public.production_material_alerts USING btree (alert_type, severity);

CREATE INDEX idx_prod_lot_materials_bom_item ON public.production_lot_materials USING btree (bom_item_id);

CREATE INDEX idx_prod_lot_materials_lot_id ON public.production_lot_materials USING btree (production_lot_id);

CREATE INDEX idx_prod_lot_materials_status ON public.production_lot_materials USING btree (material_status);

CREATE INDEX idx_prod_lot_materials_vendor ON public.production_lot_materials USING btree (assigned_vendor_id);

CREATE INDEX idx_prod_metrics_date ON public.production_monitoring_metrics USING btree (metric_date);

CREATE INDEX idx_prod_metrics_lot_id ON public.production_monitoring_metrics USING btree (production_lot_id);

CREATE INDEX idx_production_entries_date ON public.production_entries USING btree (entry_date);

CREATE INDEX idx_production_entries_entered_by ON public.production_entries USING btree (entered_by);

CREATE INDEX idx_production_entries_lot_id ON public.production_entries USING btree (lot_id);

CREATE INDEX idx_production_entries_process_id ON public.production_entries USING btree (process_id);

CREATE INDEX idx_production_lot_bom_items_bom_item_id ON public.production_lot_bom_items USING btree (bom_item_id);

CREATE INDEX idx_production_lot_bom_items_lot_id ON public.production_lot_bom_items USING btree (production_lot_id);

CREATE INDEX idx_production_lots_created_by ON public.production_lots USING btree (created_by);

CREATE INDEX idx_production_lots_planned_dates ON public.production_lots USING btree (planned_start_date, planned_end_date);

CREATE INDEX idx_production_lots_project_id ON public.production_lots USING btree (project_id);

CREATE INDEX idx_production_lots_status ON public.production_lots USING btree (status);

CREATE INDEX idx_production_processes_depends_on ON public.production_processes USING btree (depends_on_process_id);

CREATE INDEX idx_production_processes_process_id ON public.production_processes USING btree (process_id);

CREATE INDEX idx_production_processes_production_lot_id ON public.production_processes USING btree (production_lot_id);

CREATE INDEX idx_project_team_members_email ON public.project_team_members USING btree (email) WHERE (email IS NOT NULL);

CREATE INDEX idx_project_team_members_project_id ON public.project_team_members USING btree (project_id);

CREATE INDEX idx_project_team_members_role ON public.project_team_members USING btree (role);

CREATE UNIQUE INDEX idx_project_team_members_unique ON public.project_team_members USING btree (project_id, user_id);

CREATE INDEX idx_project_team_members_user_id ON public.project_team_members USING btree (user_id);

CREATE INDEX idx_project_team_members_user_id_lookup ON public.project_team_members USING btree (user_id) WHERE (user_id !~~ 'pending-%'::text);

CREATE INDEX idx_projects_industry ON public.projects USING btree (industry) WHERE (industry IS NOT NULL);

CREATE INDEX idx_projects_organization_id ON public.projects USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_projects_status ON public.projects USING btree (status);

CREATE INDEX idx_projects_user_id ON public.projects USING btree (user_id);

CREATE INDEX idx_projects_user_status_adaptive ON public.projects USING btree (user_id, status);

CREATE INDEX idx_projects_volume_range ON public.projects USING btree (estimated_annual_volume) WHERE (estimated_annual_volume IS NOT NULL);

CREATE INDEX idx_pt_aliases_canonical_process_id ON public.process_taxonomy_aliases USING btree (canonical_process_id);

CREATE INDEX idx_pt_aliases_organization_id ON public.process_taxonomy_aliases USING btree (organization_id);

CREATE INDEX idx_pt_operations_canonical_process_id ON public.process_taxonomy_operations USING btree (canonical_process_id);

CREATE INDEX idx_pt_operations_organization_id ON public.process_taxonomy_operations USING btree (organization_id);

CREATE INDEX idx_qai_bom_item_id ON public.quality_approved_items USING btree (bom_item_id);

CREATE INDEX idx_qi_project_id ON public.quality_inspections USING btree (project_id);

CREATE INDEX idx_qi_status ON public.quality_inspections USING btree (status);

CREATE INDEX idx_qir_inspection_id ON public.quality_inspection_results USING btree (inspection_id);

CREATE INDEX idx_qnc_inspection_id ON public.quality_non_conformances USING btree (inspection_id);

CREATE INDEX idx_qnc_status ON public.quality_non_conformances USING btree (status);

CREATE INDEX idx_quality_approved_items_organization_id ON public.quality_approved_items USING btree (organization_id);

CREATE INDEX idx_quality_inspection_results_inspection_id ON public.quality_inspection_results USING btree (inspection_id);

CREATE INDEX idx_quality_inspection_results_organization_id ON public.quality_inspection_results USING btree (organization_id);

CREATE INDEX idx_quality_inspections_bom_id ON public.quality_inspections USING btree (bom_id);

CREATE INDEX idx_quality_inspections_created_by ON public.quality_inspections USING btree (created_by);

CREATE INDEX idx_quality_inspections_lot_id ON public.quality_inspections USING btree (lot_id);

CREATE INDEX idx_quality_inspections_organization_id ON public.quality_inspections USING btree (organization_id);

CREATE INDEX idx_quality_inspections_project_id ON public.quality_inspections USING btree (project_id);

CREATE INDEX idx_quality_inspections_status ON public.quality_inspections USING btree (status);

CREATE INDEX idx_quality_non_conformances_organization_id ON public.quality_non_conformances USING btree (organization_id);

CREATE INDEX idx_quality_nonconformances_inspection_id ON public.quality_non_conformances USING btree (inspection_id);

CREATE INDEX idx_quote_line_items_bom ON public.vendor_quote_line_items USING btree (bom_item_id);

CREATE INDEX idx_quote_line_items_delivery ON public.vendor_quote_line_items USING btree (delivery_date);

CREATE INDEX idx_quote_line_items_quote ON public.vendor_quote_line_items USING btree (vendor_quote_id);

CREATE INDEX idx_raw_material_cost_active ON public.raw_material_cost_records USING btree (is_active) WHERE (is_active = true);

CREATE INDEX idx_raw_material_cost_bom_item ON public.raw_material_cost_records USING btree (bom_item_id);

CREATE INDEX idx_raw_material_cost_created ON public.raw_material_cost_records USING btree (created_at DESC);

CREATE INDEX idx_raw_material_cost_material ON public.raw_material_cost_records USING btree (material_id);

CREATE INDEX idx_raw_material_cost_records_organization_id ON public.raw_material_cost_records USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_raw_material_cost_user ON public.raw_material_cost_records USING btree (user_id);

CREATE INDEX idx_raw_materials_astm ON public.raw_materials USING btree (astm_standard);

CREATE INDEX idx_raw_materials_clamping_pressure ON public.raw_materials USING btree (clamping_pressure_mpa) WHERE (clamping_pressure_mpa IS NOT NULL);

CREATE INDEX idx_raw_materials_co2 ON public.raw_materials USING btree (co2_kg_per_kg) WHERE (co2_kg_per_kg IS NOT NULL);

CREATE INDEX idx_raw_materials_cost ON public.raw_materials USING btree (cost) WHERE (cost > (0)::numeric);

CREATE INDEX idx_raw_materials_cost_india ON public.raw_materials USING btree (cost_india) WHERE (cost_india IS NOT NULL);

CREATE INDEX idx_raw_materials_cost_usa ON public.raw_materials USING btree (cost_usa) WHERE (cost_usa IS NOT NULL);

CREATE INDEX idx_raw_materials_country_code ON public.raw_materials USING btree (country_code);

CREATE INDEX idx_raw_materials_currency ON public.raw_materials USING btree (currency);

CREATE INDEX idx_raw_materials_density ON public.raw_materials USING btree (density) WHERE (density IS NOT NULL);

CREATE INDEX idx_raw_materials_grade ON public.raw_materials USING btree (name);

CREATE INDEX idx_raw_materials_group_trgm ON public.raw_materials USING gin (material_group public.gin_trgm_ops);

CREATE INDEX idx_raw_materials_group_type ON public.raw_materials USING btree (material_group, material_type);

CREATE INDEX idx_raw_materials_is_global ON public.raw_materials USING btree (is_global);

CREATE INDEX idx_raw_materials_location ON public.raw_materials USING btree (location);

CREATE INDEX idx_raw_materials_location_new ON public.raw_materials USING btree (location);

CREATE INDEX idx_raw_materials_machinability ON public.raw_materials USING btree (machinability_rating) WHERE (machinability_rating IS NOT NULL);

CREATE INDEX idx_raw_materials_material ON public.raw_materials USING btree (grade);

CREATE INDEX idx_raw_materials_material_class ON public.raw_materials USING btree (material_class);

CREATE INDEX idx_raw_materials_material_group ON public.raw_materials USING btree (material_group);

CREATE INDEX idx_raw_materials_matl_state ON public.raw_materials USING btree (matl_state);

CREATE INDEX idx_raw_materials_melting_temp ON public.raw_materials USING btree (melting_temp_c) WHERE (melting_temp_c IS NOT NULL);

CREATE INDEX idx_raw_materials_organization_id ON public.raw_materials USING btree (organization_id);

CREATE INDEX idx_raw_materials_regrinding ON public.raw_materials USING btree (regrinding);

CREATE INDEX idx_raw_materials_stock_form ON public.raw_materials USING btree (stock_form);

CREATE INDEX idx_raw_materials_type ON public.raw_materials USING btree (material_type);

CREATE INDEX idx_raw_materials_user_id ON public.raw_materials USING btree (user_id);

CREATE INDEX idx_raw_materials_uts ON public.raw_materials USING btree (ultimate_tensile_strength) WHERE (ultimate_tensile_strength IS NOT NULL);

CREATE INDEX idx_remarks_and_issues_lot_id ON public.remarks_and_issues USING btree (lot_id) WHERE (lot_id IS NOT NULL);

CREATE INDEX idx_remarks_bom_part_id ON public.remarks_and_issues USING btree (bom_part_id) WHERE (bom_part_id IS NOT NULL);

CREATE INDEX idx_remarks_comments_author_id ON public.remarks_comments USING btree (author_id);

CREATE INDEX idx_remarks_comments_parent_id ON public.remarks_comments USING btree (parent_comment_id);

CREATE INDEX idx_remarks_comments_remark_id ON public.remarks_comments USING btree (remark_id);

CREATE INDEX idx_remarks_process_id ON public.remarks_and_issues USING btree (process_id);

CREATE INDEX idx_remarks_reported_date ON public.remarks_and_issues USING btree (reported_date);

CREATE INDEX idx_rfq_bom_items ON public.rfq_records USING gin (bom_item_ids);

CREATE INDEX idx_rfq_email_logs_rfq_id ON public.rfq_email_logs USING btree (rfq_id);

CREATE INDEX idx_rfq_email_logs_sent_at ON public.rfq_email_logs USING btree (sent_at);

CREATE INDEX idx_rfq_email_logs_status ON public.rfq_email_logs USING btree (status);

CREATE INDEX idx_rfq_email_logs_vendor_id ON public.rfq_email_logs USING btree (vendor_id);

CREATE INDEX idx_rfq_line_items_bom_item ON public.supplier_evaluation_rfq_line_items USING btree (bom_item_id);

CREATE INDEX idx_rfq_line_items_response ON public.supplier_evaluation_rfq_line_items USING btree (rfq_response_id);

CREATE INDEX idx_rfq_number ON public.rfq_records USING btree (rfq_number);

CREATE INDEX idx_rfq_project ON public.rfq_records USING btree (project_id);

CREATE INDEX idx_rfq_records_organization_id ON public.rfq_records USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_rfq_response_bom_item ON public.rfq_responses USING btree (bom_item_id);

CREATE INDEX idx_rfq_response_rfq ON public.rfq_responses USING btree (rfq_id);

CREATE INDEX idx_rfq_response_status ON public.rfq_responses USING btree (response_status);

CREATE INDEX idx_rfq_response_vendor ON public.rfq_responses USING btree (vendor_id);

CREATE INDEX idx_rfq_responses_evaluation_group ON public.supplier_evaluation_rfq_responses USING btree (evaluation_group_id);

CREATE INDEX idx_rfq_responses_status ON public.supplier_evaluation_rfq_responses USING btree (response_status);

CREATE INDEX idx_rfq_responses_submitted ON public.supplier_evaluation_rfq_responses USING btree (submitted_at) WHERE (submitted_at IS NOT NULL);

CREATE INDEX idx_rfq_responses_vendor_selection ON public.supplier_evaluation_rfq_responses USING btree (vendor_selection_id);

CREATE INDEX idx_rfq_sent_at ON public.rfq_records USING btree (sent_at DESC);

CREATE INDEX idx_rfq_status ON public.rfq_records USING btree (status);

CREATE INDEX idx_rfq_tracking_organization_id ON public.rfq_tracking USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_rfq_tracking_parts_organization_id ON public.rfq_tracking_parts USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_rfq_tracking_parts_rfq_id ON public.rfq_tracking_parts USING btree (rfq_tracking_id);

CREATE INDEX idx_rfq_tracking_project_id ON public.rfq_tracking USING btree (project_id);

CREATE INDEX idx_rfq_tracking_sent_at ON public.rfq_tracking USING btree (sent_at);

CREATE INDEX idx_rfq_tracking_status ON public.rfq_tracking USING btree (status);

CREATE INDEX idx_rfq_tracking_user_id ON public.rfq_tracking USING btree (user_id);

CREATE INDEX idx_rfq_tracking_vendors_organization_id ON public.rfq_tracking_vendors USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_rfq_tracking_vendors_rfq_id ON public.rfq_tracking_vendors USING btree (rfq_tracking_id);

CREATE INDEX idx_rfq_user ON public.rfq_records USING btree (user_id);

CREATE INDEX idx_rfq_vendors ON public.rfq_records USING gin (vendor_ids);

CREATE INDEX idx_sea_organization_id ON public.supplier_evaluation_activities USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_seg_organization_id ON public.supplier_evaluation_groups USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_segbi_organization_id ON public.supplier_evaluation_group_bom_items USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_segp_organization_id ON public.supplier_evaluation_group_processes USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_serli_organization_id ON public.supplier_evaluation_rfq_line_items USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_serr_organization_id ON public.supplier_evaluation_rfq_responses USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_sevs_organization_id ON public.supplier_evaluation_vendor_selections USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_spr_user ON public.supplier_performance_records USING btree (user_id);

CREATE INDEX idx_subtask_bom_requirements_bom_item_id ON public.subtask_bom_requirements USING btree (bom_item_id);

CREATE INDEX idx_subtask_bom_requirements_subtask_id ON public.subtask_bom_requirements USING btree (subtask_id);

CREATE INDEX idx_supplier_eval_bom_item ON public.supplier_evaluation_records USING btree (bom_item_id);

CREATE INDEX idx_supplier_eval_frozen ON public.supplier_evaluation_records USING btree (is_frozen) WHERE (is_frozen = true);

CREATE INDEX idx_supplier_eval_project ON public.supplier_evaluation_records USING btree (project_id);

CREATE INDEX idx_supplier_eval_status ON public.supplier_evaluation_records USING btree (status);

CREATE INDEX idx_supplier_eval_user ON public.supplier_evaluation_records USING btree (user_id);

CREATE INDEX idx_supplier_eval_vendor ON public.supplier_evaluation_records USING btree (vendor_id);

CREATE INDEX idx_supplier_evaluation_groups_status ON public.supplier_evaluation_groups USING btree (status) WHERE ((status)::text = 'active'::text);

CREATE INDEX idx_supplier_evaluation_groups_user_project ON public.supplier_evaluation_groups USING btree (user_id, project_id);

CREATE INDEX idx_supplier_nomination_evaluations_status ON public.supplier_nomination_evaluations USING btree (status);

CREATE INDEX idx_supplier_nomination_evaluations_type ON public.supplier_nomination_evaluations USING btree (nomination_type);

CREATE INDEX idx_supplier_nomination_evaluations_user_project ON public.supplier_nomination_evaluations USING btree (user_id, project_id);

CREATE INDEX idx_supplier_ranking_calculations_nomination ON public.supplier_ranking_calculations USING btree (nomination_evaluation_id);

CREATE INDEX idx_tooling_cost_records_bom_item_id ON public.tooling_cost_records USING btree (bom_item_id);

CREATE INDEX idx_tooling_cost_records_created_at ON public.tooling_cost_records USING btree (created_at DESC);

CREATE INDEX idx_tooling_cost_records_is_active ON public.tooling_cost_records USING btree (is_active);

CREATE INDEX idx_tooling_cost_records_organization_id ON public.tooling_cost_records USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX idx_tooling_cost_records_tooling_type ON public.tooling_cost_records USING btree (tooling_type);

CREATE INDEX idx_tooling_cost_records_user_id ON public.tooling_cost_records USING btree (user_id);

CREATE INDEX idx_user_profiles_user_id ON public.user_profiles USING btree (user_id);

CREATE INDEX idx_vave_bom_project_id ON public.vave_bom USING btree (project_id);

CREATE INDEX idx_vave_ideas_project_id ON public.vave_ideas USING btree (project_id);

CREATE INDEX idx_vave_ideas_status ON public.vave_ideas USING btree (status);

CREATE INDEX idx_vave_should_costs_project_id ON public.vave_should_costs USING btree (project_id);

CREATE INDEX idx_vendor_assignments_quote_line ON public.supplier_nomination_bom_part_vendors USING btree (selected_quote_line_item_id) WHERE (selected_quote_line_item_id IS NOT NULL);

CREATE INDEX idx_vendor_assignments_status ON public.supplier_nomination_bom_part_vendors USING btree (selection_status);

CREATE INDEX idx_vendor_contacts_organization_id ON public.vendor_contacts USING btree (organization_id);

CREATE INDEX idx_vendor_contacts_primary ON public.vendor_contacts USING btree (is_primary);

CREATE INDEX idx_vendor_contacts_vendor_id ON public.vendor_contacts USING btree (vendor_id);

CREATE INDEX idx_vendor_equipment_bed_size ON public.vendor_equipment USING btree (bed_size_length_mm, bed_size_width_mm, bed_size_height_mm);

CREATE INDEX idx_vendor_equipment_organization_id ON public.vendor_equipment USING btree (organization_id);

CREATE INDEX idx_vendor_equipment_process ON public.vendor_equipment USING btree (process);

CREATE INDEX idx_vendor_equipment_subtype ON public.vendor_equipment USING btree (equipment_subtype);

CREATE INDEX idx_vendor_equipment_tonnage ON public.vendor_equipment USING btree (tonnage);

CREATE INDEX idx_vendor_equipment_type ON public.vendor_equipment USING btree (equipment_type);

CREATE INDEX idx_vendor_equipment_vendor_id ON public.vendor_equipment USING btree (vendor_id);

CREATE INDEX idx_vendor_evaluation_scores_criteria ON public.vendor_evaluation_scores USING btree (criteria_id);

CREATE INDEX idx_vendor_evaluation_scores_vendor_eval ON public.vendor_evaluation_scores USING btree (vendor_nomination_evaluation_id);

CREATE INDEX idx_vendor_nomination_evaluations_nomination ON public.vendor_nomination_evaluations USING btree (nomination_evaluation_id);

CREATE INDEX idx_vendor_nomination_evaluations_score ON public.vendor_nomination_evaluations USING btree (overall_score DESC);

CREATE INDEX idx_vendor_nomination_evaluations_vendor ON public.vendor_nomination_evaluations USING btree (vendor_id);

CREATE INDEX idx_vendor_nomination_evaluations_vendor_id ON public.vendor_nomination_evaluations USING btree (vendor_id);

CREATE INDEX idx_vendor_quotes_date ON public.vendor_quotes USING btree (quote_date);

CREATE INDEX idx_vendor_quotes_nomination ON public.vendor_quotes USING btree (nomination_evaluation_id);

CREATE INDEX idx_vendor_quotes_status ON public.vendor_quotes USING btree (status);

CREATE INDEX idx_vendor_quotes_vendor ON public.vendor_quotes USING btree (vendor_id);

CREATE INDEX idx_vendor_rating_matrix_nomination ON public.vendor_rating_matrix USING btree (nomination_evaluation_id, vendor_id);

CREATE INDEX idx_vendor_ratings_created_at ON public.vendor_ratings USING btree (created_at);

CREATE INDEX idx_vendor_ratings_organization_id ON public.vendor_ratings USING btree (organization_id);

CREATE INDEX idx_vendor_ratings_overall_rating ON public.vendor_ratings USING btree (overall_rating);

CREATE INDEX idx_vendor_ratings_project_id ON public.vendor_ratings USING btree (project_id);

CREATE INDEX idx_vendor_ratings_rating_type ON public.vendor_ratings USING btree (rating_type);

CREATE INDEX idx_vendor_ratings_user_email ON public.vendor_ratings USING btree (user_email);

CREATE INDEX idx_vendor_ratings_vendor_date ON public.vendor_ratings USING btree (vendor_id, created_at);

CREATE INDEX idx_vendor_ratings_vendor_id ON public.vendor_ratings USING btree (vendor_id);

CREATE INDEX idx_vendor_ratings_vendor_project ON public.vendor_ratings USING btree (vendor_id, project_id);

CREATE INDEX idx_vendor_selections_evaluation_group ON public.supplier_evaluation_vendor_selections USING btree (evaluation_group_id);

CREATE INDEX idx_vendor_selections_rfq_status ON public.supplier_evaluation_vendor_selections USING btree (rfq_response_status);

CREATE INDEX idx_vendor_selections_status ON public.supplier_evaluation_vendor_selections USING btree (selection_status, final_status);

CREATE INDEX idx_vendor_selections_vendor ON public.supplier_evaluation_vendor_selections USING btree (vendor_id);

CREATE INDEX idx_vendor_services_category ON public.vendor_services USING btree (service_category);

CREATE INDEX idx_vendor_services_organization_id ON public.vendor_services USING btree (organization_id);

CREATE INDEX idx_vendor_services_tonnage ON public.vendor_services USING btree (min_tonnage, max_tonnage);

CREATE INDEX idx_vendor_services_vendor_id ON public.vendor_services USING btree (vendor_id);

CREATE INDEX idx_vendors_active_adaptive ON public.vendors USING btree (is_active) WHERE (is_active = true);

CREATE INDEX idx_vendors_certifications ON public.vendors USING gin (certifications);

CREATE INDEX idx_vendors_city ON public.vendors USING btree (city);

CREATE INDEX idx_vendors_industries ON public.vendors USING gin (industries);

CREATE INDEX idx_vendors_name ON public.vendors USING btree (name);

CREATE INDEX idx_vendors_organization_id ON public.vendors USING btree (organization_id);

CREATE INDEX idx_vendors_process ON public.vendors USING gin (process);

CREATE INDEX idx_vendors_status ON public.vendors USING btree (status);

CREATE INDEX idx_vendors_user_id ON public.vendors USING btree (user_id);

CREATE INDEX idx_vendors_vendor_type ON public.vendors USING btree (vendor_type);

CREATE INDEX idx_workspaces_org_id ON public.workspaces USING btree (organization_id);

CREATE UNIQUE INDEX im_reference_data_key ON public.im_reference_data USING btree (category, source_region, source_version, key);

CREATE UNIQUE INDEX inspection_operation_defaults_feature_method ON public.inspection_operation_defaults USING btree (feature, method);

CREATE UNIQUE INDEX lhr_wage_benchmarks_grade_location ON public.lhr_wage_benchmarks USING btree (grade, location);

CREATE UNIQUE INDEX machining_reference_data_key ON public.machining_reference_data USING btree (category, source_region, source_version, key);

CREATE UNIQUE INDEX material_aliases_normalized_key ON public.material_aliases USING btree (alias_normalized);

CREATE INDEX material_aliases_raw_material_id ON public.material_aliases USING btree (raw_material_id);

CREATE INDEX material_stock_prices_lookup ON public.material_stock_prices USING btree (raw_material_name, stock_form, location);

CREATE INDEX model_previews_mesh ON public.model_previews USING btree (mesh_path) WHERE (mesh_path IS NOT NULL);

CREATE INDEX model_previews_org_served ON public.model_previews USING btree (organization_id, started_at DESC);

CREATE INDEX model_previews_queue ON public.model_previews USING btree (created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));

CREATE INDEX raw_material_properties_source_idx ON public.raw_material_properties USING btree (source_version);

CREATE INDEX raw_materials_price_family_idx ON public.raw_materials USING btree (price_family) WHERE (price_family IS NOT NULL);

CREATE UNIQUE INDEX sm_handling_weight ON public.sm_lookup_handling_time USING btree (weight_max_kg);

CREATE UNIQUE INDEX sm_inspection_time_complexity ON public.sm_lookup_inspection_time USING btree (complexity);

CREATE UNIQUE INDEX sm_laser_cut_key ON public.sm_lookup_laser_cut USING btree (material, thickness_mm, laser_power_w, laser_technology);

CREATE UNIQUE INDEX sm_lookup_tooling_component_costs_key ON public.sm_lookup_tooling_component_costs USING btree (component_name, COALESCE(model, ''::character varying));

CREATE UNIQUE INDEX sm_manual_stroke_key ON public.sm_lookup_manual_stroke USING btree (thickness_mm, tonnage, complexity);

CREATE UNIQUE INDEX sm_op_setup_time_operation ON public.sm_lookup_op_setup_time USING btree (operation);

CREATE UNIQUE INDEX sm_pem_hardware_key ON public.sm_lookup_pem_hardware USING btree (hole_diameter_mm, sheet_thickness_mm);

CREATE UNIQUE INDEX sm_reference_data_key ON public.sm_reference_data USING btree (category, source_region, source_version, key);

CREATE UNIQUE INDEX sm_sampling_plan_key ON public.sm_lookup_sampling_plan USING btree (batch_size_from, batch_size_to);

CREATE UNIQUE INDEX sm_stroke_rate_tonnage ON public.sm_lookup_stroke_rate USING btree (tonnage);

CREATE UNIQUE INDEX sm_tool_setup_key ON public.sm_lookup_tool_setup USING btree (setup_type, key_value);

CREATE UNIQUE INDEX sm_turret_punch_thickness ON public.sm_lookup_turret_punch USING btree (thickness_mm);

CREATE UNIQUE INDEX sm_waterjet_abrasive_rate_tier ON public.sm_lookup_waterjet_abrasive_rate USING btree (pump_tier);

CREATE UNIQUE INDEX sm_waterjet_cut_key ON public.sm_lookup_waterjet_cut USING btree (material, thickness_mm);

CREATE UNIQUE INDEX unique_process_taxonomy_alias_ci ON public.process_taxonomy_aliases USING btree (lower((alias)::text));

CREATE UNIQUE INDEX uq_exchange_rates_active_pair ON public.exchange_rates USING btree (from_currency, to_currency) WHERE (is_active = true);

CREATE UNIQUE INDEX uq_factory_quote_rates_active_default ON public.factory_quote_rates USING btree (location) WHERE (is_active AND (organization_id IS NULL));

CREATE UNIQUE INDEX uq_factory_quote_rates_active_org ON public.factory_quote_rates USING btree (organization_id, location) WHERE (is_active AND (organization_id IS NOT NULL));

CREATE UNIQUE INDEX uq_organization_exchange_rates_active ON public.organization_exchange_rates USING btree (organization_id, currency) WHERE is_active;

CREATE UNIQUE INDEX uq_process_cost_records_active_op ON public.process_cost_records USING btree (bom_item_id, op_nbr) WHERE (is_active = true);

CREATE UNIQUE INDEX uq_raw_material_cost_records_active_item ON public.raw_material_cost_records USING btree (bom_item_id) WHERE (is_active = true);

CREATE INDEX user_session_activity_user_id_idx ON public.user_session_activity USING btree (user_id);

CREATE OR REPLACE VIEW public.vendor_summary WITH (security_invoker='true') AS
 SELECT v.id,
    v.supplier_code,
    v.name,
    v.addresses,
    v.website,
    v.company_phone,
    v.company_email,
    v.major_customers,
    v.countries_served,
    v.company_turnover,
    v.industries,
    v.process,
    v.materials,
    v.certifications,
    v.inspection_options,
    v.qms_metrics,
    v.qms_procedures,
    v.manufacturing_workshop,
    v.warehouse,
    v.packing,
    v.logistics_transportation,
    v.maximum_production_capacity,
    v.average_capacity_utilization,
    v.num_hours_in_shift,
    v.num_shifts_in_day,
    v.num_working_days_per_week,
    v.in_house_material_testing,
    v.num_operators,
    v.num_engineers,
    v.num_production_managers,
    v.city,
    v.state,
    v.country,
    v.company_profile_url,
    v.machine_list_url,
    v.linkedin_url,
    v.status,
    v.vendor_type,
    v.is_active,
    v.overall_rating,
    v.user_id,
    v.created_at,
    v.updated_at,
    (count(DISTINCT ve.id))::integer AS equipment_count,
    (count(DISTINCT vs.id))::integer AS service_count,
    COALESCE(json_agg(json_build_object('id', vc.id, 'name', vc.name, 'designation', vc.designation, 'email', vc.email, 'phone', vc.phone, 'isPrimary', vc.is_primary)) FILTER (WHERE ((vc.id IS NOT NULL) AND (vc.is_primary = true))), '[]'::json) AS primary_contacts
   FROM (((public.vendors v
     LEFT JOIN public.vendor_equipment ve ON ((ve.vendor_id = v.id)))
     LEFT JOIN public.vendor_services vs ON ((vs.vendor_id = v.id)))
     LEFT JOIN public.vendor_contacts vc ON ((vc.vendor_id = v.id)))
  GROUP BY v.id;

CREATE TRIGGER audit_events_no_change BEFORE DELETE OR UPDATE ON public.audit_events FOR EACH ROW EXECUTE FUNCTION public.audit_events_guard();

CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON public.audit_events FOR EACH STATEMENT EXECUTE FUNCTION public.audit_events_guard();

CREATE TRIGGER lhr_records_default_organization BEFORE INSERT ON public.lhr_records FOR EACH ROW EXECUTE FUNCTION public.lhr_records_default_organization();

CREATE TRIGGER log_evaluation_group_activity AFTER UPDATE ON public.supplier_evaluation_groups FOR EACH ROW EXECUTE FUNCTION public.log_evaluation_activity();

CREATE TRIGGER log_rfq_response_activity AFTER UPDATE ON public.supplier_evaluation_rfq_responses FOR EACH ROW EXECUTE FUNCTION public.log_evaluation_activity();

CREATE TRIGGER log_vendor_selection_activity AFTER INSERT OR UPDATE ON public.supplier_evaluation_vendor_selections FOR EACH ROW EXECUTE FUNCTION public.log_evaluation_activity();

CREATE TRIGGER project_team_members_updated_at_trigger BEFORE UPDATE ON public.project_team_members FOR EACH ROW EXECUTE FUNCTION public.update_project_team_members_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.part_wise_cost_analysis FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.part_wise_cost_base_data FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trg_auto_authorize_org_member AFTER INSERT OR UPDATE ON public.organization_members FOR EACH ROW EXECUTE FUNCTION public.auto_authorize_org_member();

CREATE TRIGGER trg_detailed_inspection_reports_updated_at BEFORE UPDATE ON public.detailed_inspection_reports FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trg_quality_approved_items_updated_at BEFORE UPDATE ON public.quality_approved_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trg_quality_inspection_results_updated_at BEFORE UPDATE ON public.quality_inspection_results FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trg_quality_inspections_updated_at BEFORE UPDATE ON public.quality_inspections FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trg_quality_non_conformances_updated_at BEFORE UPDATE ON public.quality_non_conformances FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trg_raw_materials_material_class BEFORE INSERT OR UPDATE OF material_type ON public.raw_materials FOR EACH ROW EXECUTE FUNCTION public.raw_materials_set_material_class();

CREATE TRIGGER trigger_child_part_cost_records_updated_at BEFORE UPDATE ON public.child_part_cost_records FOR EACH ROW EXECUTE FUNCTION public.update_child_part_cost_records_updated_at();

CREATE TRIGGER trigger_organizations_updated_at BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trigger_packaging_logistics_calculate_total BEFORE INSERT OR UPDATE ON public.packaging_logistics_cost_records FOR EACH ROW EXECUTE FUNCTION public.calculate_packaging_logistics_total();

CREATE TRIGGER trigger_packaging_logistics_cost_timestamp BEFORE UPDATE ON public.packaging_logistics_cost_records FOR EACH ROW EXECUTE FUNCTION public.update_packaging_logistics_cost_timestamp();

CREATE TRIGGER trigger_procured_parts_calculate_total BEFORE INSERT OR UPDATE ON public.procured_parts_cost_records FOR EACH ROW EXECUTE FUNCTION public.calculate_procured_parts_total();

CREATE TRIGGER trigger_procured_parts_cost_timestamp BEFORE UPDATE ON public.procured_parts_cost_records FOR EACH ROW EXECUTE FUNCTION public.update_procured_parts_cost_timestamp();

CREATE TRIGGER trigger_raw_material_cost_timestamp BEFORE UPDATE ON public.raw_material_cost_records FOR EACH ROW EXECUTE FUNCTION public.update_raw_material_cost_timestamp();

CREATE TRIGGER trigger_sync_child_part_cost_to_bom_item AFTER INSERT OR UPDATE ON public.child_part_cost_records FOR EACH ROW EXECUTE FUNCTION public.sync_child_part_cost_to_bom_item();

CREATE TRIGGER trigger_sync_machining_mhr_canonical_process_id AFTER INSERT OR UPDATE OF process_group, benchmark_source_key, canonical_process_id ON public.mhr_records FOR EACH ROW EXECUTE FUNCTION public.sync_machining_mhr_canonical_process_id();

CREATE TRIGGER trigger_sync_packaging_logistics_cost AFTER INSERT OR UPDATE ON public.packaging_logistics_cost_records FOR EACH ROW EXECUTE FUNCTION public.sync_packaging_logistics_cost_to_bom_item();

CREATE TRIGGER trigger_sync_process_cost AFTER INSERT OR UPDATE ON public.process_cost_records FOR EACH ROW EXECUTE FUNCTION public.sync_process_cost_to_bom_item();

CREATE TRIGGER trigger_sync_process_taxonomy_machine_class AFTER INSERT OR UPDATE OF machine_class, is_active, canonical_process_id ON public.process_calculator_mappings FOR EACH ROW EXECUTE FUNCTION public.sync_process_taxonomy_machine_class();

CREATE TRIGGER trigger_sync_procured_parts_cost AFTER INSERT OR UPDATE ON public.procured_parts_cost_records FOR EACH ROW EXECUTE FUNCTION public.sync_procured_parts_cost_to_bom_item();

CREATE TRIGGER trigger_sync_raw_material_cost AFTER INSERT OR UPDATE ON public.raw_material_cost_records FOR EACH ROW EXECUTE FUNCTION public.sync_raw_material_cost_to_bom_item();

CREATE TRIGGER trigger_sync_vendor_assignment AFTER UPDATE ON public.vendor_quote_line_items FOR EACH ROW WHEN (((old.unit_price IS DISTINCT FROM new.unit_price) OR (old.total_price IS DISTINCT FROM new.total_price) OR (old.delivery_date IS DISTINCT FROM new.delivery_date) OR (old.lead_time_days IS DISTINCT FROM new.lead_time_days))) EXECUTE FUNCTION public.sync_vendor_assignment_from_quote();

CREATE TRIGGER trigger_tooling_cost_records_updated_at BEFORE UPDATE ON public.tooling_cost_records FOR EACH ROW EXECUTE FUNCTION public.update_tooling_cost_records_updated_at();

CREATE TRIGGER trigger_update_lhr_updated_at BEFORE UPDATE ON public.lhr_records FOR EACH ROW EXECUTE FUNCTION public.update_lhr_updated_at();

CREATE TRIGGER trigger_update_nomination_bom_parts_updated_at BEFORE UPDATE ON public.supplier_nomination_bom_parts FOR EACH ROW EXECUTE FUNCTION public.update_nomination_bom_parts_updated_at();

CREATE TRIGGER trigger_update_process_calculator_mappings_updated_at BEFORE UPDATE ON public.process_calculator_mappings FOR EACH ROW EXECUTE FUNCTION public.update_process_calculator_mappings_updated_at();

CREATE TRIGGER trigger_update_process_taxonomy_updated_at BEFORE UPDATE ON public.process_taxonomy FOR EACH ROW EXECUTE FUNCTION public.update_process_taxonomy_updated_at();

CREATE TRIGGER trigger_update_quote_totals_delete AFTER DELETE ON public.vendor_quote_line_items FOR EACH ROW EXECUTE FUNCTION public.update_quote_totals();

CREATE TRIGGER trigger_update_quote_totals_insert AFTER INSERT ON public.vendor_quote_line_items FOR EACH ROW EXECUTE FUNCTION public.update_quote_totals();

CREATE TRIGGER trigger_update_quote_totals_update AFTER UPDATE ON public.vendor_quote_line_items FOR EACH ROW EXECUTE FUNCTION public.update_quote_totals();

CREATE TRIGGER trigger_update_vendor_nomination_scores AFTER INSERT OR DELETE OR UPDATE ON public.vendor_evaluation_scores FOR EACH ROW EXECUTE FUNCTION public.update_vendor_nomination_evaluation_score();

CREATE TRIGGER trigger_user_profiles_updated_at BEFORE UPDATE ON public.user_profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trigger_vendor_contacts_updated_at BEFORE UPDATE ON public.vendor_contacts FOR EACH ROW EXECUTE FUNCTION public.update_vendors_updated_at();

CREATE TRIGGER trigger_vendor_equipment_updated_at BEFORE UPDATE ON public.vendor_equipment FOR EACH ROW EXECUTE FUNCTION public.update_vendors_updated_at();

CREATE TRIGGER trigger_vendor_services_updated_at BEFORE UPDATE ON public.vendor_services FOR EACH ROW EXECUTE FUNCTION public.update_vendors_updated_at();

CREATE TRIGGER trigger_vendors_lists_hold_each_entry_once BEFORE INSERT OR UPDATE OF process, industries, materials, certifications ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.vendors_lists_hold_each_entry_once();

CREATE TRIGGER trigger_vendors_updated_at BEFORE UPDATE ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.update_vendors_updated_at();

CREATE TRIGGER trigger_workspaces_updated_at BEFORE UPDATE ON public.workspaces FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_authorized_users_updated_at BEFORE UPDATE ON public.authorized_users FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_balloon_diagrams_updated_at BEFORE UPDATE ON public.balloon_diagrams FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_benchmark_sessions_updated_at BEFORE UPDATE ON public.benchmark_sessions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_bom_items_updated_at BEFORE UPDATE ON public.bom_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_boms_updated_at BEFORE UPDATE ON public.boms FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_calculator_fields_updated_at BEFORE UPDATE ON public.calculator_fields FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_calculator_formulas_updated_at BEFORE UPDATE ON public.calculator_formulas FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_calculators_updated_at BEFORE UPDATE ON public.calculators FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_daily_production_entries_updated_at BEFORE UPDATE ON public.daily_production_entries FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_detailed_inspection_reports_updated_at BEFORE UPDATE ON public.detailed_inspection_reports FOR EACH ROW EXECUTE FUNCTION public.update_detailed_inspection_reports_updated_at();

CREATE TRIGGER update_diagram_annotations_updated_at BEFORE UPDATE ON public.diagram_annotations FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_evaluation_timestamp BEFORE UPDATE ON public.supplier_evaluation_records FOR EACH ROW EXECUTE FUNCTION public.update_supplier_evaluation_timestamp();

CREATE TRIGGER update_evaluation_vendor_counts_trigger AFTER INSERT OR DELETE OR UPDATE ON public.supplier_evaluation_vendor_selections FOR EACH ROW EXECUTE FUNCTION public.update_evaluation_vendor_counts();

CREATE TRIGGER update_material_categories_updated_at BEFORE UPDATE ON public.material_categories FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_materials_updated_at BEFORE UPDATE ON public.materials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_production_entries_updated_at BEFORE UPDATE ON public.production_entries FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_production_lot_materials_updated_at BEFORE UPDATE ON public.production_lot_materials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_production_material_alerts_updated_at BEFORE UPDATE ON public.production_material_alerts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_production_monitoring_metrics_updated_at BEFORE UPDATE ON public.production_monitoring_metrics FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_projects_updated_at BEFORE UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_quality_inspection_results_updated_at BEFORE UPDATE ON public.quality_inspection_results FOR EACH ROW EXECUTE FUNCTION public.update_quality_updated_at_column();

CREATE TRIGGER update_quality_inspections_updated_at BEFORE UPDATE ON public.quality_inspections FOR EACH ROW EXECUTE FUNCTION public.update_quality_updated_at_column();

CREATE TRIGGER update_quality_nonconformances_updated_at BEFORE UPDATE ON public.quality_non_conformances FOR EACH ROW EXECUTE FUNCTION public.update_quality_updated_at_column();

CREATE TRIGGER update_raw_materials_updated_at BEFORE UPDATE ON public.raw_materials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_rfq_line_items_updated_at BEFORE UPDATE ON public.supplier_evaluation_rfq_line_items FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_rfq_records_timestamp BEFORE UPDATE ON public.rfq_records FOR EACH ROW EXECUTE FUNCTION public.update_rfq_timestamp();

CREATE TRIGGER update_rfq_responses_timestamp BEFORE UPDATE ON public.rfq_responses FOR EACH ROW EXECUTE FUNCTION public.update_rfq_timestamp();

CREATE TRIGGER update_rfq_responses_updated_at BEFORE UPDATE ON public.supplier_evaluation_rfq_responses FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_rfq_tracking_updated_at BEFORE UPDATE ON public.rfq_tracking FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_rfq_tracking_vendors_updated_at BEFORE UPDATE ON public.rfq_tracking_vendors FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_supplier_evaluation_groups_updated_at BEFORE UPDATE ON public.supplier_evaluation_groups FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_vave_ideas_updated_at BEFORE UPDATE ON public.vave_ideas FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_vave_projects_updated_at BEFORE UPDATE ON public.vave_projects FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_vendor_selections_updated_at BEFORE UPDATE ON public.supplier_evaluation_vendor_selections FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE ONLY auth.external_identities
    ADD CONSTRAINT external_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_usage_calls
    ADD CONSTRAINT ai_usage_calls_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.boms(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ai_usage_calls
    ADD CONSTRAINT ai_usage_calls_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ai_usage_calls
    ADD CONSTRAINT ai_usage_calls_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ai_usage_calls
    ADD CONSTRAINT ai_usage_calls_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ai_usage_calls
    ADD CONSTRAINT ai_usage_calls_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.ai_usage_daily
    ADD CONSTRAINT ai_usage_daily_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_usage_daily
    ADD CONSTRAINT ai_usage_daily_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.balloon_diagrams
    ADD CONSTRAINT balloon_diagrams_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.boms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.balloon_diagrams
    ADD CONSTRAINT balloon_diagrams_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.benchmark_sessions
    ADD CONSTRAINT benchmark_sessions_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bom_item_costs
    ADD CONSTRAINT bom_item_costs_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bom_item_costs
    ADD CONSTRAINT bom_item_costs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.bom_item_costs
    ADD CONSTRAINT bom_item_costs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bom_item_stars
    ADD CONSTRAINT bom_item_stars_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.boms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bom_item_stars
    ADD CONSTRAINT bom_item_stars_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bom_item_stars
    ADD CONSTRAINT bom_item_stars_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bom_items
    ADD CONSTRAINT bom_items_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.boms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bom_items
    ADD CONSTRAINT bom_items_parent_item_id_fkey FOREIGN KEY (parent_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bom_items
    ADD CONSTRAINT bom_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.boms
    ADD CONSTRAINT boms_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.boms
    ADD CONSTRAINT boms_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.boms
    ADD CONSTRAINT boms_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.boms
    ADD CONSTRAINT boms_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cad_upload_drawings
    ADD CONSTRAINT cad_upload_drawings_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.cad_upload_drawings
    ADD CONSTRAINT cad_upload_drawings_upload_id_fkey FOREIGN KEY (upload_id) REFERENCES public.cad_uploads(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cad_uploads
    ADD CONSTRAINT cad_uploads_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.boms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cad_uploads
    ADD CONSTRAINT cad_uploads_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.calculator_fields
    ADD CONSTRAINT calculator_fields_calculator_id_fkey FOREIGN KEY (calculator_id) REFERENCES public.calculators(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.calculator_formulas
    ADD CONSTRAINT calculator_formulas_calculator_id_fkey FOREIGN KEY (calculator_id) REFERENCES public.calculators(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.calculators
    ADD CONSTRAINT calculators_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.calculators
    ADD CONSTRAINT calculators_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.capability_criteria
    ADD CONSTRAINT capability_criteria_nomination_evaluation_id_fkey FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.capability_vendor_scores
    ADD CONSTRAINT capability_vendor_scores_criteria_id_fkey FOREIGN KEY (criteria_id) REFERENCES public.capability_criteria(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.child_part_cost_records
    ADD CONSTRAINT child_part_cost_records_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.child_part_cost_records
    ADD CONSTRAINT child_part_cost_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cost_competency_analysis
    ADD CONSTRAINT cost_competency_analysis_nomination_evaluation_id_fkey FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cost_competency_vendor_values
    ADD CONSTRAINT cost_competency_vendor_values_cost_analysis_id_fkey FOREIGN KEY (cost_analysis_id) REFERENCES public.cost_competency_analysis(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.daily_production_entries
    ADD CONSTRAINT daily_production_entries_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.daily_production_entries
    ADD CONSTRAINT daily_production_entries_production_lot_id_fkey FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.daily_production_entries
    ADD CONSTRAINT daily_production_entries_production_process_id_fkey FOREIGN KEY (production_process_id) REFERENCES public.production_processes(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.detailed_inspection_reports
    ADD CONSTRAINT detailed_inspection_reports_inspection_id_fkey FOREIGN KEY (inspection_id) REFERENCES public.quality_inspections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.detailed_inspection_reports
    ADD CONSTRAINT detailed_inspection_reports_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.diagram_annotations
    ADD CONSTRAINT diagram_annotations_balloon_diagram_id_fkey FOREIGN KEY (balloon_diagram_id) REFERENCES public.balloon_diagrams(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.diagram_annotations
    ADD CONSTRAINT diagram_annotations_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.evaluation_criteria_weights
    ADD CONSTRAINT evaluation_criteria_weights_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.exchange_rates
    ADD CONSTRAINT exchange_rates_set_by_fkey FOREIGN KEY (set_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.factory_quote_rates
    ADD CONSTRAINT factory_quote_rates_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.factory_quote_rates
    ADD CONSTRAINT factory_quote_rates_set_by_fkey FOREIGN KEY (set_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.nomination_evaluation_criteria
    ADD CONSTRAINT fk_criteria_nomination_evaluation FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.lot_vendor_assignments
    ADD CONSTRAINT fk_lot_vendor_assignments_production_lot_id FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_processes
    ADD CONSTRAINT fk_production_processes_production_lot_id FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT fk_projects_user FOREIGN KEY (user_id) REFERENCES auth.users(id);

ALTER TABLE ONLY public.quality_inspection_results
    ADD CONSTRAINT fk_quality_inspection_results_inspection_id FOREIGN KEY (inspection_id) REFERENCES public.quality_inspections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.quality_non_conformances
    ADD CONSTRAINT fk_quality_non_conformances_inspection_id FOREIGN KEY (inspection_id) REFERENCES public.quality_inspections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_evaluation_scores
    ADD CONSTRAINT fk_scores_criteria FOREIGN KEY (criteria_id) REFERENCES public.nomination_evaluation_criteria(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_evaluation_scores
    ADD CONSTRAINT fk_scores_vendor_evaluation FOREIGN KEY (vendor_nomination_evaluation_id) REFERENCES public.vendor_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.subtask_bom_requirements
    ADD CONSTRAINT fk_subtask_bom_requirements_subtask FOREIGN KEY (subtask_id) REFERENCES public.process_subtasks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_contacts
    ADD CONSTRAINT fk_vendor_contacts_vendor FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_equipment
    ADD CONSTRAINT fk_vendor_equipment_vendor FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_nomination_evaluations
    ADD CONSTRAINT fk_vendor_evaluations_nomination FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_nomination_evaluations
    ADD CONSTRAINT fk_vendor_nomination_evaluations_vendor_id FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.vendor_services
    ADD CONSTRAINT fk_vendor_services_vendor FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT fk_vendors_user FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.lhr_records
    ADD CONSTRAINT lhr_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.location_machine_class_economics
    ADD CONSTRAINT location_machine_class_economics_location_fkey FOREIGN KEY (location) REFERENCES public.location_cost_parameters(location) ON DELETE CASCADE;

ALTER TABLE ONLY public.lhr_records
    ADD CONSTRAINT lsr_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.machine_rate_market_bands
    ADD CONSTRAINT machine_rate_market_bands_location_fkey FOREIGN KEY (location) REFERENCES public.location_cost_parameters(location) ON DELETE CASCADE;

ALTER TABLE ONLY public.machine_region_rates
    ADD CONSTRAINT machine_region_rates_machine_id_fkey FOREIGN KEY (machine_id) REFERENCES public.mhr_records(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.material_aliases
    ADD CONSTRAINT material_aliases_raw_material_id_fkey FOREIGN KEY (raw_material_id) REFERENCES public.raw_materials(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.material_price_family_indices
    ADD CONSTRAINT material_price_family_indices_family_location_fkey FOREIGN KEY (family, location) REFERENCES public.material_price_families(family, location) ON DELETE CASCADE;

ALTER TABLE ONLY public.material_price_family_indices
    ADD CONSTRAINT material_price_family_indices_index_code_fkey FOREIGN KEY (index_code) REFERENCES public.price_indices(code);

ALTER TABLE ONLY public.material_tracking_history
    ADD CONSTRAINT material_tracking_history_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.material_tracking_history
    ADD CONSTRAINT material_tracking_history_production_lot_material_id_fkey FOREIGN KEY (production_lot_material_id) REFERENCES public.production_lot_materials(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mhr_records
    ADD CONSTRAINT mhr_records_canonical_process_id_fkey FOREIGN KEY (canonical_process_id) REFERENCES public.process_taxonomy(id);

ALTER TABLE ONLY public.mhr_records
    ADD CONSTRAINT mhr_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.mhr_records
    ADD CONSTRAINT mhr_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.nomination_factor_weights
    ADD CONSTRAINT nomination_factor_weights_nomination_evaluation_id_fkey FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.organization_exchange_rates
    ADD CONSTRAINT organization_exchange_rates_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.organization_exchange_rates
    ADD CONSTRAINT organization_exchange_rates_set_by_fkey FOREIGN KEY (set_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.organization_members
    ADD CONSTRAINT organization_members_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.organization_members
    ADD CONSTRAINT organization_members_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.organization_members
    ADD CONSTRAINT organization_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT organizations_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.packaging_logistics_cost_records
    ADD CONSTRAINT packaging_logistics_cost_records_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.packaging_logistics_cost_records
    ADD CONSTRAINT packaging_logistics_cost_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.packaging_logistics_cost_records
    ADD CONSTRAINT packaging_logistics_cost_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.part_wise_cost_analysis
    ADD CONSTRAINT part_wise_cost_analysis_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.part_wise_cost_analysis
    ADD CONSTRAINT part_wise_cost_analysis_nomination_id_fkey FOREIGN KEY (nomination_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.part_wise_cost_base_data
    ADD CONSTRAINT part_wise_cost_base_data_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.part_wise_cost_base_data
    ADD CONSTRAINT part_wise_cost_base_data_nomination_id_fkey FOREIGN KEY (nomination_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.platform_admins
    ADD CONSTRAINT platform_admins_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.price_index_observations
    ADD CONSTRAINT price_index_observations_index_code_fkey FOREIGN KEY (index_code) REFERENCES public.price_indices(code) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_calculator_mappings
    ADD CONSTRAINT process_calculator_mappings_calculator_id_fkey FOREIGN KEY (calculator_id) REFERENCES public.calculators(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_calculator_mappings
    ADD CONSTRAINT process_calculator_mappings_canonical_process_id_fkey FOREIGN KEY (canonical_process_id) REFERENCES public.process_taxonomy(id);

ALTER TABLE ONLY public.process_calculator_mappings
    ADD CONSTRAINT process_calculator_mappings_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.process_cost_records
    ADD CONSTRAINT process_cost_records_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_cost_records
    ADD CONSTRAINT process_cost_records_calculator_id_fkey FOREIGN KEY (calculator_id) REFERENCES public.calculators(id);

ALTER TABLE ONLY public.process_cost_records
    ADD CONSTRAINT process_cost_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.process_cost_records
    ADD CONSTRAINT process_cost_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_planning_specifications
    ADD CONSTRAINT process_planning_specifications_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_planning_specifications
    ADD CONSTRAINT process_planning_specifications_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.process_planning_specifications
    ADD CONSTRAINT process_planning_specifications_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_planning_specifications
    ADD CONSTRAINT process_planning_specifications_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.process_subtasks
    ADD CONSTRAINT process_subtasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.process_subtasks
    ADD CONSTRAINT process_subtasks_production_lot_id_fkey FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_subtasks
    ADD CONSTRAINT process_subtasks_production_process_id_fkey FOREIGN KEY (production_process_id) REFERENCES public.production_processes(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_subtasks
    ADD CONSTRAINT process_subtasks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_table_rows
    ADD CONSTRAINT process_table_rows_table_id_fkey FOREIGN KEY (table_id) REFERENCES public.process_reference_tables(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_taxonomy_aliases
    ADD CONSTRAINT process_taxonomy_aliases_canonical_process_id_fkey FOREIGN KEY (canonical_process_id) REFERENCES public.process_taxonomy(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_taxonomy_aliases
    ADD CONSTRAINT process_taxonomy_aliases_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.process_taxonomy_operations
    ADD CONSTRAINT process_taxonomy_operations_canonical_process_id_fkey FOREIGN KEY (canonical_process_id) REFERENCES public.process_taxonomy(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.process_taxonomy_operations
    ADD CONSTRAINT process_taxonomy_operations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.process_taxonomy
    ADD CONSTRAINT process_taxonomy_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.processes
    ADD CONSTRAINT processes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.procured_parts_cost_records
    ADD CONSTRAINT procured_parts_cost_records_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.procured_parts_cost_records
    ADD CONSTRAINT procured_parts_cost_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.procured_parts_cost_records
    ADD CONSTRAINT procured_parts_cost_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_entries
    ADD CONSTRAINT production_entries_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.production_entries
    ADD CONSTRAINT production_entries_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_entries
    ADD CONSTRAINT production_entries_process_id_fkey FOREIGN KEY (process_id) REFERENCES public.production_processes(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.production_lot_bom_items
    ADD CONSTRAINT production_lot_bom_items_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_lot_bom_items
    ADD CONSTRAINT production_lot_bom_items_production_lot_id_fkey FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_lot_materials
    ADD CONSTRAINT production_lot_materials_assigned_vendor_id_fkey FOREIGN KEY (assigned_vendor_id) REFERENCES public.vendors(id);

ALTER TABLE ONLY public.production_lot_materials
    ADD CONSTRAINT production_lot_materials_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.production_lot_materials
    ADD CONSTRAINT production_lot_materials_production_lot_id_fkey FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_lots
    ADD CONSTRAINT production_lots_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.boms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_lots
    ADD CONSTRAINT production_lots_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.production_material_alerts
    ADD CONSTRAINT production_material_alerts_production_lot_id_fkey FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_material_alerts
    ADD CONSTRAINT production_material_alerts_production_lot_material_id_fkey FOREIGN KEY (production_lot_material_id) REFERENCES public.production_lot_materials(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_material_alerts
    ADD CONSTRAINT production_material_alerts_production_process_id_fkey FOREIGN KEY (production_process_id) REFERENCES public.production_processes(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_material_alerts
    ADD CONSTRAINT production_material_alerts_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.production_monitoring_metrics
    ADD CONSTRAINT production_monitoring_metrics_production_lot_id_fkey FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_monitoring_metrics
    ADD CONSTRAINT production_monitoring_metrics_production_process_id_fkey FOREIGN KEY (production_process_id) REFERENCES public.production_processes(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_processes
    ADD CONSTRAINT production_processes_depends_on_process_id_fkey FOREIGN KEY (depends_on_process_id) REFERENCES public.production_processes(id);

ALTER TABLE ONLY public.project_team_members
    ADD CONSTRAINT project_team_members_added_by_fkey FOREIGN KEY (added_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.project_team_members
    ADD CONSTRAINT project_team_members_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.quality_approved_items
    ADD CONSTRAINT quality_approved_items_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.quality_approved_items
    ADD CONSTRAINT quality_approved_items_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.quality_approved_items
    ADD CONSTRAINT quality_approved_items_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.quality_approved_items
    ADD CONSTRAINT quality_approved_items_inspection_id_fkey FOREIGN KEY (inspection_id) REFERENCES public.quality_inspections(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.quality_approved_items
    ADD CONSTRAINT quality_approved_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.quality_inspection_results
    ADD CONSTRAINT quality_inspection_results_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.quality_inspections
    ADD CONSTRAINT quality_inspections_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.production_lots(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.quality_inspections
    ADD CONSTRAINT quality_inspections_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.quality_inspections
    ADD CONSTRAINT quality_inspections_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.quality_non_conformances
    ADD CONSTRAINT quality_non_conformances_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.raw_material_cost_records
    ADD CONSTRAINT raw_material_cost_records_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.raw_material_cost_records
    ADD CONSTRAINT raw_material_cost_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.raw_material_cost_records
    ADD CONSTRAINT raw_material_cost_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.raw_material_properties
    ADD CONSTRAINT raw_material_properties_raw_material_id_fkey FOREIGN KEY (raw_material_id) REFERENCES public.raw_materials(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.raw_materials
    ADD CONSTRAINT raw_materials_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.raw_materials
    ADD CONSTRAINT raw_materials_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.region_cost_inputs
    ADD CONSTRAINT region_cost_inputs_location_region_fkey FOREIGN KEY (location, region) REFERENCES public.cost_regions(location, region) ON DELETE CASCADE;

ALTER TABLE ONLY public.region_labour_rates
    ADD CONSTRAINT region_labour_rates_location_region_fkey FOREIGN KEY (location, region) REFERENCES public.cost_regions(location, region) ON DELETE CASCADE;

ALTER TABLE ONLY public.remarks_comments
    ADD CONSTRAINT remark_comments_remark_id_fkey FOREIGN KEY (remark_id) REFERENCES public.remarks_and_issues(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.remarks_comments
    ADD CONSTRAINT remark_comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.remarks_and_issues
    ADD CONSTRAINT remarks_and_issues_bom_part_id_fkey FOREIGN KEY (bom_part_id) REFERENCES public.bom_items(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.remarks_and_issues
    ADD CONSTRAINT remarks_and_issues_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.production_lots(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.remarks_and_issues
    ADD CONSTRAINT remarks_and_issues_process_id_fkey FOREIGN KEY (process_id) REFERENCES public.production_processes(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.remarks_and_issues
    ADD CONSTRAINT remarks_and_issues_production_lot_id_fkey FOREIGN KEY (production_lot_id) REFERENCES public.production_lots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.remarks_and_issues
    ADD CONSTRAINT remarks_and_issues_subtask_id_fkey FOREIGN KEY (subtask_id) REFERENCES public.process_subtasks(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.remarks_and_issues
    ADD CONSTRAINT remarks_and_issues_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.remarks_comments
    ADD CONSTRAINT remarks_comments_parent_comment_id_fkey FOREIGN KEY (parent_comment_id) REFERENCES public.remarks_comments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rfq_email_logs
    ADD CONSTRAINT rfq_email_logs_rfq_id_fkey FOREIGN KEY (rfq_id) REFERENCES public.rfq_records(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rfq_email_logs
    ADD CONSTRAINT rfq_email_logs_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rfq_records
    ADD CONSTRAINT rfq_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.rfq_records
    ADD CONSTRAINT rfq_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rfq_responses
    ADD CONSTRAINT rfq_responses_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id);

ALTER TABLE ONLY public.rfq_responses
    ADD CONSTRAINT rfq_responses_rfq_id_fkey FOREIGN KEY (rfq_id) REFERENCES public.rfq_records(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rfq_tracking
    ADD CONSTRAINT rfq_tracking_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.rfq_tracking_parts
    ADD CONSTRAINT rfq_tracking_parts_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.rfq_tracking_parts
    ADD CONSTRAINT rfq_tracking_parts_rfq_tracking_id_fkey FOREIGN KEY (rfq_tracking_id) REFERENCES public.rfq_tracking(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rfq_tracking
    ADD CONSTRAINT rfq_tracking_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.rfq_tracking
    ADD CONSTRAINT rfq_tracking_rfq_id_fkey FOREIGN KEY (rfq_id) REFERENCES public.rfq_records(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rfq_tracking_vendors
    ADD CONSTRAINT rfq_tracking_vendors_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.rfq_tracking_vendors
    ADD CONSTRAINT rfq_tracking_vendors_rfq_tracking_id_fkey FOREIGN KEY (rfq_tracking_id) REFERENCES public.rfq_tracking(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.subtask_bom_requirements
    ADD CONSTRAINT subtask_bom_requirements_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.subtask_bom_requirements
    ADD CONSTRAINT subtask_bom_requirements_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.supplier_evaluation_activities
    ADD CONSTRAINT supplier_evaluation_activities_evaluation_group_id_fkey FOREIGN KEY (evaluation_group_id) REFERENCES public.supplier_evaluation_groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_activities
    ADD CONSTRAINT supplier_evaluation_activities_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.supplier_evaluation_activities
    ADD CONSTRAINT supplier_evaluation_activities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);

ALTER TABLE ONLY public.supplier_evaluation_group_bom_items
    ADD CONSTRAINT supplier_evaluation_group_bom_items_evaluation_group_id_fkey FOREIGN KEY (evaluation_group_id) REFERENCES public.supplier_evaluation_groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_group_bom_items
    ADD CONSTRAINT supplier_evaluation_group_bom_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.supplier_evaluation_group_processes
    ADD CONSTRAINT supplier_evaluation_group_processes_evaluation_group_id_fkey FOREIGN KEY (evaluation_group_id) REFERENCES public.supplier_evaluation_groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_group_processes
    ADD CONSTRAINT supplier_evaluation_group_processes_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.supplier_evaluation_groups
    ADD CONSTRAINT supplier_evaluation_groups_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.supplier_evaluation_groups
    ADD CONSTRAINT supplier_evaluation_groups_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_records
    ADD CONSTRAINT supplier_evaluation_records_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.supplier_evaluation_records
    ADD CONSTRAINT supplier_evaluation_records_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_records
    ADD CONSTRAINT supplier_evaluation_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_rfq_line_items
    ADD CONSTRAINT supplier_evaluation_rfq_line_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.supplier_evaluation_rfq_line_items
    ADD CONSTRAINT supplier_evaluation_rfq_line_items_rfq_response_id_fkey FOREIGN KEY (rfq_response_id) REFERENCES public.supplier_evaluation_rfq_responses(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_rfq_responses
    ADD CONSTRAINT supplier_evaluation_rfq_responses_evaluation_group_id_fkey FOREIGN KEY (evaluation_group_id) REFERENCES public.supplier_evaluation_groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_rfq_responses
    ADD CONSTRAINT supplier_evaluation_rfq_responses_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.supplier_evaluation_rfq_responses
    ADD CONSTRAINT supplier_evaluation_rfq_responses_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.supplier_evaluation_rfq_responses
    ADD CONSTRAINT supplier_evaluation_rfq_responses_vendor_selection_id_fkey FOREIGN KEY (vendor_selection_id) REFERENCES public.supplier_evaluation_vendor_selections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_snapshots
    ADD CONSTRAINT supplier_evaluation_snapshots_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.supplier_evaluation_snapshots
    ADD CONSTRAINT supplier_evaluation_snapshots_evaluation_id_fkey FOREIGN KEY (evaluation_id) REFERENCES public.supplier_evaluation_records(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_vendor_selections
    ADD CONSTRAINT supplier_evaluation_vendor_selections_evaluation_group_id_fkey FOREIGN KEY (evaluation_group_id) REFERENCES public.supplier_evaluation_groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_evaluation_vendor_selections
    ADD CONSTRAINT supplier_evaluation_vendor_selections_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.supplier_nomination_bom_part_vendors
    ADD CONSTRAINT supplier_nomination_bom_part_v_selected_quote_line_item_id_fkey FOREIGN KEY (selected_quote_line_item_id) REFERENCES public.vendor_quote_line_items(id);

ALTER TABLE ONLY public.supplier_nomination_bom_part_vendors
    ADD CONSTRAINT supplier_nomination_bom_part_vendor_nomination_bom_part_id_fkey FOREIGN KEY (nomination_bom_part_id) REFERENCES public.supplier_nomination_bom_parts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_nomination_bom_part_vendors
    ADD CONSTRAINT supplier_nomination_bom_part_vendors_selected_by_fkey FOREIGN KEY (selected_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.supplier_nomination_bom_parts
    ADD CONSTRAINT supplier_nomination_bom_parts_nomination_evaluation_id_fkey FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_performance_records
    ADD CONSTRAINT supplier_performance_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_ranking_calculations
    ADD CONSTRAINT supplier_ranking_calculations_nomination_evaluation_id_fkey FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tooling_cost_records
    ADD CONSTRAINT tooling_cost_records_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.tooling_cost_records
    ADD CONSTRAINT tooling_cost_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.tooling_cost_records
    ADD CONSTRAINT tooling_cost_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_session_activity
    ADD CONSTRAINT user_session_activity_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vave_bom
    ADD CONSTRAINT vave_bom_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vave_projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vave_ideas
    ADD CONSTRAINT vave_ideas_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vave_projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vave_projects
    ADD CONSTRAINT vave_projects_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id);

ALTER TABLE ONLY public.vave_should_costs
    ADD CONSTRAINT vave_should_costs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.vave_projects(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_contacts
    ADD CONSTRAINT vendor_contacts_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.vendor_equipment
    ADD CONSTRAINT vendor_equipment_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.vendor_quote_line_items
    ADD CONSTRAINT vendor_quote_line_items_bom_item_id_fkey FOREIGN KEY (bom_item_id) REFERENCES public.bom_items(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_quote_line_items
    ADD CONSTRAINT vendor_quote_line_items_vendor_quote_id_fkey FOREIGN KEY (vendor_quote_id) REFERENCES public.vendor_quotes(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_quotes
    ADD CONSTRAINT vendor_quotes_nomination_evaluation_id_fkey FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_quotes
    ADD CONSTRAINT vendor_quotes_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.vendor_quotes
    ADD CONSTRAINT vendor_quotes_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.vendor_quotes
    ADD CONSTRAINT vendor_quotes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_quotes
    ADD CONSTRAINT vendor_quotes_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_rating_matrix
    ADD CONSTRAINT vendor_rating_matrix_nomination_evaluation_id_fkey FOREIGN KEY (nomination_evaluation_id) REFERENCES public.supplier_nomination_evaluations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_ratings
    ADD CONSTRAINT vendor_ratings_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.vendor_ratings
    ADD CONSTRAINT vendor_ratings_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.vendor_ratings
    ADD CONSTRAINT vendor_ratings_user_email_fkey FOREIGN KEY (user_email) REFERENCES public.authorized_users(email) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_ratings
    ADD CONSTRAINT vendor_ratings_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_services
    ADD CONSTRAINT vendor_services_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE auth.external_identities ENABLE ROW LEVEL SECURITY;

ALTER TABLE auth.link_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read material density lookup" ON public.material_density_lookup FOR SELECT TO authenticated USING (true);

CREATE POLICY "Authorized users can delete their own materials" ON public.materials FOR DELETE USING (((auth.uid() = user_id) AND public.is_user_authorized() AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Authorized users can insert their own materials" ON public.materials FOR INSERT WITH CHECK (((auth.uid() = user_id) AND public.is_user_authorized() AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Authorized users can update their own materials" ON public.materials FOR UPDATE USING (((auth.uid() = user_id) AND public.is_user_authorized() AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Authorized users can view their own materials" ON public.materials FOR SELECT USING (((auth.uid() = user_id) AND public.is_user_authorized() AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Project owners can delete team members" ON public.project_team_members FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.projects
  WHERE (((projects.id)::text = (project_team_members.project_id)::text) AND ((projects.user_id)::text = (auth.uid())::text)))));

CREATE POLICY "Project owners can insert team members" ON public.project_team_members FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.projects
  WHERE (((projects.id)::text = (project_team_members.project_id)::text) AND ((projects.user_id)::text = (auth.uid())::text)))));

CREATE POLICY "Project owners can view team members" ON public.project_team_members FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.projects
  WHERE (((projects.id)::text = (project_team_members.project_id)::text) AND ((projects.user_id)::text = (auth.uid())::text)))) OR (user_id = (auth.uid())::text)));

CREATE POLICY "Public read" ON public.freight_rate_benchmarks FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.im_reference_data FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.inspection_operation_defaults FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.lhr_wage_benchmarks FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.machining_reference_data FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.material_aliases FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_handling_time FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_inspection_time FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_laser_cut FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_manual_stroke FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_op_setup_time FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_pem_hardware FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_sampling_plan FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_stroke_rate FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_tool_setup FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_turret_punch FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_waterjet_abrasive_rate FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_lookup_waterjet_cut FOR SELECT USING (true);

CREATE POLICY "Public read" ON public.sm_reference_data FOR SELECT USING (true);

CREATE POLICY "Public read for lhr_benchmark_rates" ON public.lhr_benchmark_rates FOR SELECT USING (true);

CREATE POLICY "Users can create annotations for accessible diagrams" ON public.diagram_annotations FOR INSERT WITH CHECK (((created_by = auth.uid()) AND (balloon_diagram_id IN ( SELECT balloon_diagrams.id
   FROM public.balloon_diagrams
  WHERE (balloon_diagrams.project_id IN ( SELECT projects.id
           FROM public.projects
          WHERE ((projects.user_id = auth.uid()) OR (projects.id IN ( SELECT project_team_members.project_id
                   FROM public.project_team_members
                  WHERE ((project_team_members.user_id)::uuid = auth.uid()))))))))));

CREATE POLICY "Users can create balloon diagrams for their projects" ON public.balloon_diagrams FOR INSERT WITH CHECK (((created_by = auth.uid()) AND (project_id IN ( SELECT projects.id
   FROM public.projects
  WHERE ((projects.user_id = auth.uid()) OR (projects.id IN ( SELECT project_team_members.project_id
           FROM public.project_team_members
          WHERE ((project_team_members.user_id)::uuid = auth.uid()))))))));

CREATE POLICY "Users can create own RFQ records" ON public.rfq_records FOR INSERT WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can create own evaluation records" ON public.supplier_evaluation_records FOR INSERT WITH CHECK (((auth.uid() = user_id) AND ((bom_item_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.bom_items b
  WHERE (b.id = supplier_evaluation_records.bom_item_id))))));

CREATE POLICY "Users can create snapshots of own evaluations" ON public.supplier_evaluation_snapshots FOR INSERT WITH CHECK (((evaluation_id IN ( SELECT supplier_evaluation_records.id
   FROM public.supplier_evaluation_records
  WHERE (supplier_evaluation_records.user_id = auth.uid()))) AND (created_by = auth.uid())));

CREATE POLICY "Users can delete RFQ tracking parts for their RFQs" ON public.rfq_tracking_parts FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.rfq_tracking rt
  WHERE ((rt.id = rfq_tracking_parts.rfq_tracking_id) AND (rt.user_id = auth.uid())))));

CREATE POLICY "Users can delete RFQ tracking vendors for their RFQs" ON public.rfq_tracking_vendors FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.rfq_tracking rt
  WHERE ((rt.id = rfq_tracking_vendors.rfq_tracking_id) AND (rt.user_id = auth.uid())))));

CREATE POLICY "Users can delete annotations for accessible diagrams" ON public.diagram_annotations FOR DELETE USING (((created_by = auth.uid()) OR (balloon_diagram_id IN ( SELECT balloon_diagrams.id
   FROM public.balloon_diagrams
  WHERE (balloon_diagrams.project_id IN ( SELECT projects.id
           FROM public.projects
          WHERE ((projects.user_id = auth.uid()) OR (projects.id IN ( SELECT project_team_members.project_id
                   FROM public.project_team_members
                  WHERE ((project_team_members.user_id)::uuid = auth.uid()))))))))));

CREATE POLICY "Users can delete bom_items for their boms" ON public.bom_items FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.boms
  WHERE ((boms.id = bom_items.bom_id) AND (boms.user_id = auth.uid())))));

CREATE POLICY "Users can delete nomination bom part vendors" ON public.supplier_nomination_bom_part_vendors FOR DELETE USING ((EXISTS ( SELECT 1
   FROM (public.supplier_nomination_bom_parts snbp
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = snbp.nomination_evaluation_id)))
  WHERE ((snbp.id = supplier_nomination_bom_part_vendors.nomination_bom_part_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can delete nomination bom parts" ON public.supplier_nomination_bom_parts FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = supplier_nomination_bom_parts.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can delete nomination criteria" ON public.nomination_evaluation_criteria FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = nomination_evaluation_criteria.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can delete own RFQ records" ON public.rfq_records FOR DELETE USING ((auth.uid() = user_id));

CREATE POLICY "Users can delete own child part cost records" ON public.child_part_cost_records FOR DELETE USING ((auth.uid() = user_id));

CREATE POLICY "Users can delete own unfrozen evaluation records" ON public.supplier_evaluation_records FOR DELETE USING (((auth.uid() = user_id) AND (is_frozen = false) AND ((bom_item_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.bom_items b
  WHERE (b.id = supplier_evaluation_records.bom_item_id))))));

CREATE POLICY "Users can delete part wise cost analysis" ON public.part_wise_cost_analysis FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = part_wise_cost_analysis.nomination_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can delete part wise cost base data" ON public.part_wise_cost_base_data FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = part_wise_cost_base_data.nomination_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can delete their balloon diagrams" ON public.balloon_diagrams FOR DELETE USING (((created_by = auth.uid()) OR (project_id IN ( SELECT projects.id
   FROM public.projects
  WHERE ((projects.user_id = auth.uid()) OR (projects.id IN ( SELECT project_team_members.project_id
           FROM public.project_team_members
          WHERE ((project_team_members.user_id)::uuid = auth.uid()))))))));

CREATE POLICY "Users can delete their own RFQ tracking" ON public.rfq_tracking FOR DELETE USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can delete their own boms" ON public.boms FOR DELETE USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can delete their own materials" ON public.materials FOR DELETE USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can delete their own nomination BOM part vendors" ON public.supplier_nomination_bom_part_vendors FOR DELETE USING ((nomination_bom_part_id IN ( SELECT bp.id
   FROM (public.supplier_nomination_bom_parts bp
     JOIN public.supplier_nomination_evaluations sne ON ((bp.nomination_evaluation_id = sne.id)))
  WHERE (sne.user_id = auth.uid()))));

CREATE POLICY "Users can delete their own nomination BOM parts" ON public.supplier_nomination_bom_parts FOR DELETE USING ((nomination_evaluation_id IN ( SELECT supplier_nomination_evaluations.id
   FROM public.supplier_nomination_evaluations
  WHERE (supplier_nomination_evaluations.user_id = auth.uid()))));

CREATE POLICY "Users can delete their own projects" ON public.projects FOR DELETE USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can delete their own supplier nominations" ON public.supplier_nomination_evaluations FOR DELETE USING ((user_id = auth.uid()));

CREATE POLICY "Users can delete vendor evaluation scores" ON public.vendor_evaluation_scores FOR DELETE USING ((EXISTS ( SELECT 1
   FROM (public.vendor_nomination_evaluations vne
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = vne.nomination_evaluation_id)))
  WHERE ((vne.id = vendor_evaluation_scores.vendor_nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can delete vendor nomination evaluations" ON public.vendor_nomination_evaluations FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = vendor_nomination_evaluations.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can insert RFQ tracking parts for their RFQs" ON public.rfq_tracking_parts FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.rfq_tracking rt
  WHERE ((rt.id = rfq_tracking_parts.rfq_tracking_id) AND (rt.user_id = auth.uid())))));

CREATE POLICY "Users can insert RFQ tracking vendors for their RFQs" ON public.rfq_tracking_vendors FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.rfq_tracking rt
  WHERE ((rt.id = rfq_tracking_vendors.rfq_tracking_id) AND (rt.user_id = auth.uid())))));

CREATE POLICY "Users can insert bom_items for their boms" ON public.bom_items FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.boms
  WHERE ((boms.id = bom_items.bom_id) AND (boms.user_id = auth.uid())))));

CREATE POLICY "Users can insert nomination bom part vendors" ON public.supplier_nomination_bom_part_vendors FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.supplier_nomination_bom_parts snbp
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = snbp.nomination_evaluation_id)))
  WHERE ((snbp.id = supplier_nomination_bom_part_vendors.nomination_bom_part_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can insert nomination bom parts" ON public.supplier_nomination_bom_parts FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = supplier_nomination_bom_parts.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can insert nomination criteria" ON public.nomination_evaluation_criteria FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = nomination_evaluation_criteria.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can insert own child part cost records" ON public.child_part_cost_records FOR INSERT WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can insert own profile" ON public.user_profiles FOR INSERT WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can insert part wise cost analysis" ON public.part_wise_cost_analysis FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = part_wise_cost_analysis.nomination_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can insert part wise cost base data" ON public.part_wise_cost_base_data FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = part_wise_cost_base_data.nomination_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can insert their own RFQ tracking" ON public.rfq_tracking FOR INSERT WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "Users can insert their own boms" ON public.boms FOR INSERT WITH CHECK (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.projects p
  WHERE (p.id = boms.project_id))))));

CREATE POLICY "Users can insert their own materials" ON public.materials FOR INSERT WITH CHECK (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can insert their own nomination BOM part vendors" ON public.supplier_nomination_bom_part_vendors FOR INSERT WITH CHECK ((nomination_bom_part_id IN ( SELECT bp.id
   FROM (public.supplier_nomination_bom_parts bp
     JOIN public.supplier_nomination_evaluations sne ON ((bp.nomination_evaluation_id = sne.id)))
  WHERE (sne.user_id = auth.uid()))));

CREATE POLICY "Users can insert their own nomination BOM parts" ON public.supplier_nomination_bom_parts FOR INSERT WITH CHECK ((nomination_evaluation_id IN ( SELECT supplier_nomination_evaluations.id
   FROM public.supplier_nomination_evaluations
  WHERE (supplier_nomination_evaluations.user_id = auth.uid()))));

CREATE POLICY "Users can insert their own projects" ON public.projects FOR INSERT WITH CHECK (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can insert their own supplier nominations" ON public.supplier_nomination_evaluations FOR INSERT WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "Users can insert vendor evaluation scores" ON public.vendor_evaluation_scores FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.vendor_nomination_evaluations vne
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = vne.nomination_evaluation_id)))
  WHERE ((vne.id = vendor_evaluation_scores.vendor_nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can insert vendor nomination evaluations" ON public.vendor_nomination_evaluations FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = vendor_nomination_evaluations.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can log emails for their own RFQs" ON public.rfq_email_logs FOR INSERT WITH CHECK ((rfq_id IN ( SELECT r.id
   FROM public.rfq_records r
  WHERE (r.user_id = auth.uid()))));

CREATE POLICY "Users can manage alerts for their production lots" ON public.production_material_alerts USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = production_material_alerts.production_lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage daily_production_entries" ON public.daily_production_entries USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = daily_production_entries.production_lot_id) AND (b.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = daily_production_entries.production_lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage lot_vendor_assignments" ON public.lot_vendor_assignments USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = lot_vendor_assignments.production_lot_id) AND (b.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = lot_vendor_assignments.production_lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage materials for their production lots" ON public.production_lot_materials USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = production_lot_materials.production_lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage metrics for their production lots" ON public.production_monitoring_metrics USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = production_monitoring_metrics.production_lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage own criteria weights" ON public.evaluation_criteria_weights USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can manage process_subtasks" ON public.process_subtasks USING ((EXISTS ( SELECT 1
   FROM ((public.production_processes pp
     JOIN public.production_lots pl ON ((pl.id = pp.production_lot_id)))
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pp.id = process_subtasks.production_process_id) AND (b.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM ((public.production_processes pp
     JOIN public.production_lots pl ON ((pl.id = pp.production_lot_id)))
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pp.id = process_subtasks.production_process_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage production entries for their lots" ON public.daily_production_entries USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = daily_production_entries.production_lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage production entries for their lots" ON public.production_entries USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = production_entries.lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage production lot BOM items for their BOMs" ON public.production_lot_bom_items USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((pl.bom_id = b.id)))
  WHERE ((pl.id = production_lot_bom_items.production_lot_id) AND (b.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((pl.bom_id = b.id)))
  WHERE ((pl.id = production_lot_bom_items.production_lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage production_lots for their BOMs" ON public.production_lots USING ((EXISTS ( SELECT 1
   FROM public.boms b
  WHERE ((b.id = production_lots.bom_id) AND (b.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.boms b
  WHERE ((b.id = production_lots.bom_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage production_processes" ON public.production_processes USING ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = production_processes.production_lot_id) AND (b.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.production_lots pl
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((pl.id = production_processes.production_lot_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can manage quote line items for their nominations" ON public.vendor_quote_line_items USING ((EXISTS ( SELECT 1
   FROM (public.vendor_quotes vq
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = vq.nomination_evaluation_id)))
  WHERE ((vq.id = vendor_quote_line_items.vendor_quote_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can manage responses to own RFQs" ON public.rfq_responses USING ((rfq_id IN ( SELECT rfq_records.id
   FROM public.rfq_records
  WHERE (rfq_records.user_id = auth.uid())))) WITH CHECK ((rfq_id IN ( SELECT rfq_records.id
   FROM public.rfq_records
  WHERE (rfq_records.user_id = auth.uid()))));

CREATE POLICY "Users can manage vendor quotes for their nominations" ON public.vendor_quotes USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = vendor_quotes.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can update RFQ tracking vendors for their RFQs" ON public.rfq_tracking_vendors FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.rfq_tracking rt
  WHERE ((rt.id = rfq_tracking_vendors.rfq_tracking_id) AND (rt.user_id = auth.uid())))));

CREATE POLICY "Users can update annotations for accessible diagrams" ON public.diagram_annotations FOR UPDATE USING (((created_by = auth.uid()) OR (balloon_diagram_id IN ( SELECT balloon_diagrams.id
   FROM public.balloon_diagrams
  WHERE (balloon_diagrams.project_id IN ( SELECT projects.id
           FROM public.projects
          WHERE ((projects.user_id = auth.uid()) OR (projects.id IN ( SELECT project_team_members.project_id
                   FROM public.project_team_members
                  WHERE ((project_team_members.user_id)::uuid = auth.uid()))))))))));

CREATE POLICY "Users can update bom_items for their boms" ON public.bom_items FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.boms
  WHERE ((boms.id = bom_items.bom_id) AND (boms.user_id = auth.uid())))));

CREATE POLICY "Users can update logs of their own RFQs" ON public.rfq_email_logs FOR UPDATE USING ((rfq_id IN ( SELECT r.id
   FROM public.rfq_records r
  WHERE (r.user_id = auth.uid())))) WITH CHECK ((rfq_id IN ( SELECT r.id
   FROM public.rfq_records r
  WHERE (r.user_id = auth.uid()))));

CREATE POLICY "Users can update nomination bom parts" ON public.supplier_nomination_bom_parts FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = supplier_nomination_bom_parts.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can update nomination criteria" ON public.nomination_evaluation_criteria FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = nomination_evaluation_criteria.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can update own RFQ records" ON public.rfq_records FOR UPDATE USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can update own child part cost records" ON public.child_part_cost_records FOR UPDATE USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can update own profile" ON public.user_profiles FOR UPDATE USING ((auth.uid() = user_id));

CREATE POLICY "Users can update own unfrozen evaluation records" ON public.supplier_evaluation_records FOR UPDATE USING (((auth.uid() = user_id) AND (is_frozen = false) AND ((bom_item_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.bom_items b
  WHERE (b.id = supplier_evaluation_records.bom_item_id)))))) WITH CHECK (((auth.uid() = user_id) AND (is_frozen = false) AND ((bom_item_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.bom_items b
  WHERE (b.id = supplier_evaluation_records.bom_item_id))))));

CREATE POLICY "Users can update part wise cost analysis" ON public.part_wise_cost_analysis FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = part_wise_cost_analysis.nomination_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can update part wise cost base data" ON public.part_wise_cost_base_data FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = part_wise_cost_base_data.nomination_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can update their balloon diagrams" ON public.balloon_diagrams FOR UPDATE USING (((created_by = auth.uid()) OR (project_id IN ( SELECT projects.id
   FROM public.projects
  WHERE ((projects.user_id = auth.uid()) OR (projects.id IN ( SELECT project_team_members.project_id
           FROM public.project_team_members
          WHERE ((project_team_members.user_id)::uuid = auth.uid()))))))));

CREATE POLICY "Users can update their own RFQ tracking" ON public.rfq_tracking FOR UPDATE USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "Users can update their own boms" ON public.boms FOR UPDATE USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))))) WITH CHECK (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.projects p
  WHERE (p.id = boms.project_id))))));

CREATE POLICY "Users can update their own materials" ON public.materials FOR UPDATE USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can update their own nomination BOM part vendors" ON public.supplier_nomination_bom_part_vendors FOR UPDATE USING ((nomination_bom_part_id IN ( SELECT bp.id
   FROM (public.supplier_nomination_bom_parts bp
     JOIN public.supplier_nomination_evaluations sne ON ((bp.nomination_evaluation_id = sne.id)))
  WHERE (sne.user_id = auth.uid()))));

CREATE POLICY "Users can update their own nomination BOM parts" ON public.supplier_nomination_bom_parts FOR UPDATE USING ((nomination_evaluation_id IN ( SELECT supplier_nomination_evaluations.id
   FROM public.supplier_nomination_evaluations
  WHERE (supplier_nomination_evaluations.user_id = auth.uid()))));

CREATE POLICY "Users can update their own projects" ON public.projects FOR UPDATE USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))))) WITH CHECK (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can update their own supplier nominations" ON public.supplier_nomination_evaluations FOR UPDATE USING ((user_id = auth.uid()));

CREATE POLICY "Users can update vendor evaluation scores" ON public.vendor_evaluation_scores FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM (public.vendor_nomination_evaluations vne
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = vne.nomination_evaluation_id)))
  WHERE ((vne.id = vendor_evaluation_scores.vendor_nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can update vendor nomination evaluations" ON public.vendor_nomination_evaluations FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = vendor_nomination_evaluations.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can view RFQ tracking parts for their RFQs" ON public.rfq_tracking_parts FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.rfq_tracking rt
  WHERE ((rt.id = rfq_tracking_parts.rfq_tracking_id) AND (rt.user_id = auth.uid())))));

CREATE POLICY "Users can view RFQ tracking vendors for their RFQs" ON public.rfq_tracking_vendors FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.rfq_tracking rt
  WHERE ((rt.id = rfq_tracking_vendors.rfq_tracking_id) AND (rt.user_id = auth.uid())))));

CREATE POLICY "Users can view annotations for accessible diagrams" ON public.diagram_annotations FOR SELECT USING ((balloon_diagram_id IN ( SELECT balloon_diagrams.id
   FROM public.balloon_diagrams
  WHERE (balloon_diagrams.project_id IN ( SELECT projects.id
           FROM public.projects
          WHERE ((projects.user_id = auth.uid()) OR (projects.id IN ( SELECT project_team_members.project_id
                   FROM public.project_team_members
                  WHERE ((project_team_members.user_id)::uuid = auth.uid())))))))));

CREATE POLICY "Users can view balloon diagrams for their projects" ON public.balloon_diagrams FOR SELECT USING ((project_id IN ( SELECT projects.id
   FROM public.projects
  WHERE ((projects.user_id = auth.uid()) OR (projects.id IN ( SELECT project_team_members.project_id
           FROM public.project_team_members
          WHERE ((project_team_members.user_id)::uuid = auth.uid())))))));

CREATE POLICY "Users can view bom_items for their boms" ON public.bom_items FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.boms
  WHERE ((boms.id = bom_items.bom_id) AND (boms.user_id = auth.uid())))));

CREATE POLICY "Users can view nomination bom part vendors" ON public.supplier_nomination_bom_part_vendors FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.supplier_nomination_bom_parts snbp
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = snbp.nomination_evaluation_id)))
  WHERE ((snbp.id = supplier_nomination_bom_part_vendors.nomination_bom_part_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can view nomination bom parts" ON public.supplier_nomination_bom_parts FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = supplier_nomination_bom_parts.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can view nomination criteria" ON public.nomination_evaluation_criteria FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = nomination_evaluation_criteria.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can view own RFQ email logs" ON public.rfq_email_logs FOR SELECT USING ((rfq_id IN ( SELECT rfq_records.id
   FROM public.rfq_records
  WHERE (rfq_records.user_id = auth.uid()))));

CREATE POLICY "Users can view own RFQ records" ON public.rfq_records FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own child part cost records" ON public.child_part_cost_records FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own criteria weights" ON public.evaluation_criteria_weights FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own evaluation records" ON public.supplier_evaluation_records FOR SELECT USING (((auth.uid() = user_id) AND ((bom_item_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.bom_items b
  WHERE (b.id = supplier_evaluation_records.bom_item_id))))));

CREATE POLICY "Users can view own profile" ON public.user_profiles FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view part wise cost analysis" ON public.part_wise_cost_analysis FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = part_wise_cost_analysis.nomination_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can view part wise cost base data" ON public.part_wise_cost_base_data FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = part_wise_cost_base_data.nomination_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can view responses to own RFQs" ON public.rfq_responses FOR SELECT USING ((rfq_id IN ( SELECT rfq_records.id
   FROM public.rfq_records
  WHERE (rfq_records.user_id = auth.uid()))));

CREATE POLICY "Users can view snapshots of own evaluations" ON public.supplier_evaluation_snapshots FOR SELECT USING ((evaluation_id IN ( SELECT supplier_evaluation_records.id
   FROM public.supplier_evaluation_records
  WHERE (supplier_evaluation_records.user_id = auth.uid()))));

CREATE POLICY "Users can view their own RFQ tracking" ON public.rfq_tracking FOR SELECT USING ((user_id = auth.uid()));

CREATE POLICY "Users can view their own boms" ON public.boms FOR SELECT USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can view their own materials" ON public.materials FOR SELECT USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can view their own nomination BOM part vendors" ON public.supplier_nomination_bom_part_vendors FOR SELECT USING ((nomination_bom_part_id IN ( SELECT bp.id
   FROM (public.supplier_nomination_bom_parts bp
     JOIN public.supplier_nomination_evaluations sne ON ((bp.nomination_evaluation_id = sne.id)))
  WHERE (sne.user_id = auth.uid()))));

CREATE POLICY "Users can view their own nomination BOM parts" ON public.supplier_nomination_bom_parts FOR SELECT USING ((nomination_evaluation_id IN ( SELECT supplier_nomination_evaluations.id
   FROM public.supplier_nomination_evaluations
  WHERE (supplier_nomination_evaluations.user_id = auth.uid()))));

CREATE POLICY "Users can view their own projects" ON public.projects FOR SELECT USING (((auth.uid() = user_id) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY "Users can view their own supplier nominations" ON public.supplier_nomination_evaluations FOR SELECT USING ((user_id = auth.uid()));

CREATE POLICY "Users can view tracking history for their materials" ON public.material_tracking_history USING ((EXISTS ( SELECT 1
   FROM ((public.production_lot_materials plm
     JOIN public.production_lots pl ON ((pl.id = plm.production_lot_id)))
     JOIN public.boms b ON ((b.id = pl.bom_id)))
  WHERE ((plm.id = material_tracking_history.production_lot_material_id) AND (b.user_id = auth.uid())))));

CREATE POLICY "Users can view vendor evaluation scores" ON public.vendor_evaluation_scores FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.vendor_nomination_evaluations vne
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = vne.nomination_evaluation_id)))
  WHERE ((vne.id = vendor_evaluation_scores.vendor_nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users can view vendor nomination evaluations" ON public.vendor_nomination_evaluations FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = vendor_nomination_evaluations.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users manage own bom costs" ON public.bom_item_costs USING ((user_id = auth.uid()));

CREATE POLICY "Users manage own process costs" ON public.process_cost_records USING ((user_id = auth.uid()));

CREATE POLICY "Users manage own remark comments" ON public.remarks_comments USING ((user_id = auth.uid()));

CREATE POLICY "Users manage own remarks" ON public.remarks_and_issues USING ((user_id = auth.uid()));

CREATE POLICY "Users manage own subtasks" ON public.process_subtasks USING ((user_id = auth.uid()));

CREATE POLICY "Users own capability_criteria" ON public.capability_criteria USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = capability_criteria.nomination_evaluation_id) AND (sne.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = capability_criteria.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users own capability_vendor_scores" ON public.capability_vendor_scores USING ((EXISTS ( SELECT 1
   FROM (public.capability_criteria cc
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = cc.nomination_evaluation_id)))
  WHERE ((cc.id = capability_vendor_scores.criteria_id) AND (sne.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.capability_criteria cc
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = cc.nomination_evaluation_id)))
  WHERE ((cc.id = capability_vendor_scores.criteria_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users own cost_competency_analysis" ON public.cost_competency_analysis USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = cost_competency_analysis.nomination_evaluation_id) AND (sne.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = cost_competency_analysis.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users own cost_competency_vendor_values" ON public.cost_competency_vendor_values USING ((EXISTS ( SELECT 1
   FROM (public.cost_competency_analysis cca
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = cca.nomination_evaluation_id)))
  WHERE ((cca.id = cost_competency_vendor_values.cost_analysis_id) AND (sne.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.cost_competency_analysis cca
     JOIN public.supplier_nomination_evaluations sne ON ((sne.id = cca.nomination_evaluation_id)))
  WHERE ((cca.id = cost_competency_vendor_values.cost_analysis_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users own nomination_factor_weights" ON public.nomination_factor_weights USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = nomination_factor_weights.nomination_evaluation_id) AND (sne.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = nomination_factor_weights.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users own supplier_ranking_calculations" ON public.supplier_ranking_calculations USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = supplier_ranking_calculations.nomination_evaluation_id) AND (sne.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = supplier_ranking_calculations.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY "Users own vendor_rating_matrix" ON public.vendor_rating_matrix USING ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = vendor_rating_matrix.nomination_evaluation_id) AND (sne.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.supplier_nomination_evaluations sne
  WHERE ((sne.id = vendor_rating_matrix.nomination_evaluation_id) AND (sne.user_id = auth.uid())))));

CREATE POLICY add_subtask_bom_requirements ON public.subtask_bom_requirements FOR INSERT TO authenticated WITH CHECK (((created_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.process_subtasks s
  WHERE (s.id = subtask_bom_requirements.subtask_id))) AND (EXISTS ( SELECT 1
   FROM public.bom_items b
  WHERE (b.id = subtask_bom_requirements.bom_item_id)))));

CREATE POLICY admin_select_audit_events ON public.audit_events FOR SELECT USING ((org_id IN ( SELECT public.current_user_admin_org_ids() AS current_user_admin_org_ids)));

ALTER TABLE public.ai_usage_calls ENABLE ROW LEVEL SECURITY;

CREATE POLICY ai_usage_calls_own_select ON public.ai_usage_calls FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.ai_usage_daily ENABLE ROW LEVEL SECURITY;

CREATE POLICY ai_usage_daily_own_select ON public.ai_usage_daily FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.authorized_users ENABLE ROW LEVEL SECURITY;

CREATE POLICY authorized_users_read_self ON public.authorized_users FOR SELECT TO authenticated USING ((lower((email)::text) = lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text))));

ALTER TABLE public.balloon_diagrams ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.benchmark_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY benchmark_sessions_delete ON public.benchmark_sessions FOR DELETE USING (((auth.uid() = owner_id) OR (owner_id IS NULL)));

CREATE POLICY benchmark_sessions_insert ON public.benchmark_sessions FOR INSERT WITH CHECK (((auth.uid() = owner_id) OR (owner_id IS NULL)));

CREATE POLICY benchmark_sessions_select ON public.benchmark_sessions FOR SELECT USING (((auth.uid() = owner_id) OR (owner_id IS NULL)));

CREATE POLICY benchmark_sessions_update ON public.benchmark_sessions FOR UPDATE USING (((auth.uid() = owner_id) OR (owner_id IS NULL)));

ALTER TABLE public.bom_item_costs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.bom_item_stars ENABLE ROW LEVEL SECURITY;

CREATE POLICY bom_item_stars_own_delete ON public.bom_item_stars FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY bom_item_stars_own_insert ON public.bom_item_stars FOR INSERT TO authenticated WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.bom_items i
  WHERE ((i.id = bom_item_stars.bom_item_id) AND (i.bom_id = bom_item_stars.bom_id))))));

CREATE POLICY bom_item_stars_own_select ON public.bom_item_stars FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.bom_items i
  WHERE (i.id = bom_item_stars.bom_item_id)))));

ALTER TABLE public.bom_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.boms ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.cad_upload_drawings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.cad_uploads ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.calculator_fields ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.calculator_formulas ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.calculators ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.capability_criteria ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.capability_vendor_scores ENABLE ROW LEVEL SECURITY;

CREATE POLICY change_subtask_bom_requirements ON public.subtask_bom_requirements FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.process_subtasks s
  WHERE (s.id = subtask_bom_requirements.subtask_id)))) WITH CHECK (((EXISTS ( SELECT 1
   FROM public.process_subtasks s
  WHERE (s.id = subtask_bom_requirements.subtask_id))) AND (EXISTS ( SELECT 1
   FROM public.bom_items b
  WHERE (b.id = subtask_bom_requirements.bom_item_id)))));

ALTER TABLE public.child_part_cost_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.commodity_price_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.cost_competency_analysis ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.cost_competency_vendor_values ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.cost_regions ENABLE ROW LEVEL SECURITY;

CREATE POLICY cost_regions_read ON public.cost_regions FOR SELECT TO authenticated USING (true);

ALTER TABLE public.daily_production_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.detailed_inspection_reports ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.diagram_annotations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.evaluation_criteria_weights ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.exchange_rates ENABLE ROW LEVEL SECURITY;

CREATE POLICY exchange_rates_read_authenticated ON public.exchange_rates FOR SELECT TO authenticated USING (true);

ALTER TABLE public.factory_quote_rates ENABLE ROW LEVEL SECURITY;

CREATE POLICY factory_quote_rates_insert ON public.factory_quote_rates FOR INSERT TO authenticated WITH CHECK (((organization_id IN ( SELECT public.current_user_admin_org_ids() AS current_user_admin_org_ids)) AND (set_by = ( SELECT auth.uid() AS uid)) AND is_active));

CREATE POLICY factory_quote_rates_select ON public.factory_quote_rates FOR SELECT TO authenticated USING (((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY factory_quote_rates_update ON public.factory_quote_rates FOR UPDATE TO authenticated USING ((organization_id IN ( SELECT public.current_user_admin_org_ids() AS current_user_admin_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_admin_org_ids() AS current_user_admin_org_ids)));

ALTER TABLE public.freight_rate_benchmarks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.fx_rate_snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY fx_rate_snapshots_read_authenticated ON public.fx_rate_snapshots FOR SELECT TO authenticated USING (true);

CREATE POLICY global_lookup_select ON public.process_calculator_mappings FOR SELECT USING (true);

CREATE POLICY global_select ON public.commodity_price_history FOR SELECT USING (true);

CREATE POLICY global_select ON public.material_process_compatibility FOR SELECT USING (true);

CREATE POLICY global_select ON public.supplier_capability_benchmarks FOR SELECT USING (true);

CREATE POLICY global_select ON public.supplier_kpi_benchmarks FOR SELECT USING (true);

CREATE POLICY global_select ON public.sustainability_factors FOR SELECT USING (true);

ALTER TABLE public.im_reference_data ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.inspection_operation_defaults ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.lhr_benchmark_rates ENABLE ROW LEVEL SECURITY;

CREATE POLICY lhr_delete_org_or_own ON public.lhr_records FOR DELETE USING (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) OR ((organization_id IS NULL) AND (user_id = auth.uid()))));

CREATE POLICY lhr_insert_org_or_own ON public.lhr_records FOR INSERT WITH CHECK (((user_id = auth.uid()) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

ALTER TABLE public.lhr_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY lhr_select_shared_org_own ON public.lhr_records FOR SELECT USING ((((user_id IS NULL) AND (organization_id IS NULL)) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) OR ((organization_id IS NULL) AND (user_id = auth.uid()))));

CREATE POLICY lhr_update_org_or_own ON public.lhr_records FOR UPDATE USING (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) OR ((organization_id IS NULL) AND (user_id = auth.uid())))) WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) OR ((organization_id IS NULL) AND (user_id = auth.uid()))));

ALTER TABLE public.lhr_wage_benchmarks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.location_cost_parameters ENABLE ROW LEVEL SECURITY;

CREATE POLICY location_cost_parameters_read ON public.location_cost_parameters FOR SELECT TO authenticated USING (true);

ALTER TABLE public.location_machine_class_economics ENABLE ROW LEVEL SECURITY;

CREATE POLICY location_machine_class_economics_read ON public.location_machine_class_economics FOR SELECT TO authenticated USING (true);

ALTER TABLE public.lot_vendor_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY lsr_benchmark_read_authenticated ON public.lhr_benchmark_rates FOR SELECT TO authenticated USING (true);

ALTER TABLE public.machine_rate_market_bands ENABLE ROW LEVEL SECURITY;

CREATE POLICY machine_rate_market_bands_read ON public.machine_rate_market_bands FOR SELECT TO authenticated USING (true);

ALTER TABLE public.machine_region_rates ENABLE ROW LEVEL SECURITY;

CREATE POLICY machine_region_rates_read ON public.machine_region_rates FOR SELECT TO authenticated USING (true);

ALTER TABLE public.machining_reference_data ENABLE ROW LEVEL SECURITY;

CREATE POLICY master_delete_own ON public.processes FOR DELETE USING ((user_id = auth.uid()));

CREATE POLICY master_delete_own ON public.raw_materials FOR DELETE USING (((user_id = auth.uid()) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY master_insert_own ON public.processes FOR INSERT WITH CHECK ((user_id = auth.uid()));

CREATE POLICY master_insert_own ON public.raw_materials FOR INSERT WITH CHECK (((user_id = auth.uid()) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY master_update_own ON public.processes FOR UPDATE USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

CREATE POLICY master_update_own ON public.raw_materials FOR UPDATE USING (((user_id = auth.uid()) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))))) WITH CHECK (((user_id = auth.uid()) AND ((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

ALTER TABLE public.material_aliases ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_categories ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_density_lookup ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_family_price_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_price_families ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_price_family_indices ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_price_refresh ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_process_compatibility ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_stock_prices ENABLE ROW LEVEL SECURITY;

CREATE POLICY material_stock_prices_read ON public.material_stock_prices FOR SELECT TO authenticated USING (true);

ALTER TABLE public.material_tracking_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.material_type_classes ENABLE ROW LEVEL SECURITY;

CREATE POLICY material_type_classes_read ON public.material_type_classes FOR SELECT TO authenticated USING (true);

ALTER TABLE public.materials ENABLE ROW LEVEL SECURITY;

CREATE POLICY member_read_own ON public.organization_members FOR SELECT USING ((user_id = auth.uid()));

CREATE POLICY member_read_workspaces ON public.workspaces FOR SELECT USING ((organization_id IN ( SELECT organization_members.organization_id
   FROM public.organization_members
  WHERE (organization_members.user_id = auth.uid()))));

CREATE POLICY members_read_own_organizations ON public.organization_members FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

ALTER TABLE public.mhr_benchmark_rates ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.mhr_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.model_previews ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.nomination_evaluation_criteria ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.nomination_factor_weights ENABLE ROW LEVEL SECURITY;

CREATE POLICY org_delete_bom_item_costs ON public.bom_item_costs FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_bom_items ON public.bom_items FOR DELETE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_delete_boms ON public.boms FOR DELETE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_delete_calculators ON public.calculators FOR DELETE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_delete_own ON public.mhr_records FOR DELETE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_delete_packaging_logistics_cost_records ON public.packaging_logistics_cost_records FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_process_cost_records ON public.process_cost_records FOR DELETE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_delete_procured_parts_cost_records ON public.procured_parts_cost_records FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_projects ON public.projects FOR DELETE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_delete_raw_material_cost_records ON public.raw_material_cost_records FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_raw_materials ON public.raw_materials FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_seg ON public.supplier_evaluation_groups FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_segbi ON public.supplier_evaluation_group_bom_items FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_segp ON public.supplier_evaluation_group_processes FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_serli ON public.supplier_evaluation_rfq_line_items FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_serr ON public.supplier_evaluation_rfq_responses FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_sevs ON public.supplier_evaluation_vendor_selections FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_tooling_cost_records ON public.tooling_cost_records FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_delete_vendor_contacts ON public.vendor_contacts FOR DELETE USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_contacts.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_delete_vendor_equipment ON public.vendor_equipment FOR DELETE USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_equipment.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_delete_vendor_ratings ON public.vendor_ratings FOR DELETE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_delete_vendor_services ON public.vendor_services FOR DELETE USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_services.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_delete_vendors ON public.vendors FOR DELETE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_exchange_rates_insert ON public.organization_exchange_rates FOR INSERT TO authenticated WITH CHECK (((organization_id IN ( SELECT public.current_user_admin_org_ids() AS current_user_admin_org_ids)) AND (set_by = auth.uid()) AND is_active));

CREATE POLICY org_exchange_rates_select ON public.organization_exchange_rates FOR SELECT TO authenticated USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_exchange_rates_update ON public.organization_exchange_rates FOR UPDATE TO authenticated USING ((organization_id IN ( SELECT public.current_user_admin_org_ids() AS current_user_admin_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_admin_org_ids() AS current_user_admin_org_ids)));

CREATE POLICY org_insert_bom_item_costs ON public.bom_item_costs FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_bom_items ON public.bom_items FOR INSERT WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM public.boms b
  WHERE (b.id = bom_items.bom_id)))));

CREATE POLICY org_insert_boms ON public.boms FOR INSERT WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.projects p
  WHERE (p.id = boms.project_id))))));

CREATE POLICY org_insert_calculators ON public.calculators FOR INSERT WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_insert_own ON public.mhr_records FOR INSERT WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_insert_packaging_logistics_cost_records ON public.packaging_logistics_cost_records FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_process_calculator_mappings ON public.process_calculator_mappings FOR INSERT TO authenticated WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_process_cost_records ON public.process_cost_records FOR INSERT WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_insert_process_taxonomy ON public.process_taxonomy FOR INSERT TO authenticated WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_procured_parts_cost_records ON public.procured_parts_cost_records FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_projects ON public.projects FOR INSERT WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_insert_pt_aliases ON public.process_taxonomy_aliases FOR INSERT TO authenticated WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_pt_operations ON public.process_taxonomy_operations FOR INSERT TO authenticated WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_raw_material_cost_records ON public.raw_material_cost_records FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_raw_materials ON public.raw_materials FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_sea ON public.supplier_evaluation_activities FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_seg ON public.supplier_evaluation_groups FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_segbi ON public.supplier_evaluation_group_bom_items FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_segp ON public.supplier_evaluation_group_processes FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_serli ON public.supplier_evaluation_rfq_line_items FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_serr ON public.supplier_evaluation_rfq_responses FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_sevs ON public.supplier_evaluation_vendor_selections FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_tooling_cost_records ON public.tooling_cost_records FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_insert_vendor_contacts ON public.vendor_contacts FOR INSERT WITH CHECK ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_contacts.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_insert_vendor_equipment ON public.vendor_equipment FOR INSERT WITH CHECK ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_equipment.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_insert_vendor_ratings ON public.vendor_ratings FOR INSERT WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_insert_vendor_services ON public.vendor_services FOR INSERT WITH CHECK ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_services.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_insert_vendors ON public.vendors FOR INSERT WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_manage_calculator_fields ON public.calculator_fields USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.calculators
  WHERE ((calculators.id = calculator_fields.calculator_id) AND (calculators.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))))))) WITH CHECK ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.calculators
  WHERE ((calculators.id = calculator_fields.calculator_id) AND (calculators.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_manage_calculator_formulas ON public.calculator_formulas USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.calculators
  WHERE ((calculators.id = calculator_formulas.calculator_id) AND (calculators.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))))))) WITH CHECK ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.calculators
  WHERE ((calculators.id = calculator_formulas.calculator_id) AND (calculators.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_manage_project_team_members ON public.project_team_members USING (((project_id IN ( SELECT p.id
   FROM public.projects p
  WHERE (p.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) OR (project_id IN ( SELECT public.current_user_managed_team_project_ids() AS current_user_managed_team_project_ids))));

CREATE POLICY org_owner_all ON public.organizations USING ((owner_id = auth.uid())) WITH CHECK ((owner_id = auth.uid()));

CREATE POLICY org_select_bom_item_costs ON public.bom_item_costs FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_bom_items ON public.bom_items FOR SELECT USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_boms ON public.boms FOR SELECT USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_cad_upload_drawings ON public.cad_upload_drawings FOR SELECT TO authenticated USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_cad_uploads ON public.cad_uploads FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_calculator_fields ON public.calculator_fields FOR SELECT USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.calculators
  WHERE ((calculators.id = calculator_fields.calculator_id) AND ((calculators.organization_id IS NULL) OR (calculators.is_public = true) OR (calculators.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))))))));

CREATE POLICY org_select_calculator_formulas ON public.calculator_formulas FOR SELECT USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.calculators
  WHERE ((calculators.id = calculator_formulas.calculator_id) AND ((calculators.organization_id IS NULL) OR (calculators.is_public = true) OR (calculators.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))))))));

CREATE POLICY org_select_calculators ON public.calculators FOR SELECT USING ((public.is_user_authorized() AND ((organization_id IS NULL) OR (is_public = true) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))));

CREATE POLICY org_select_model_previews ON public.model_previews FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_own_and_global ON public.mhr_records FOR SELECT USING ((public.is_user_authorized() AND (((organization_id IS NOT NULL) AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) OR ((organization_id IS NULL) AND (user_id IS NULL)))));

CREATE POLICY org_select_packaging_logistics_cost_records ON public.packaging_logistics_cost_records FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_process_calculator_mappings ON public.process_calculator_mappings FOR SELECT TO authenticated USING (((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_process_cost_records ON public.process_cost_records FOR SELECT USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_process_taxonomy ON public.process_taxonomy FOR SELECT TO authenticated USING (((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_procured_parts_cost_records ON public.procured_parts_cost_records FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_project_team_members ON public.project_team_members FOR SELECT USING (((project_id IN ( SELECT p.id
   FROM public.projects p
  WHERE (p.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) OR (project_id IN ( SELECT public.current_user_team_project_ids() AS current_user_team_project_ids))));

CREATE POLICY org_select_projects ON public.projects FOR SELECT USING ((public.is_user_authorized() AND ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) OR (id IN ( SELECT public.current_user_team_project_ids() AS current_user_team_project_ids)))));

CREATE POLICY org_select_pt_aliases ON public.process_taxonomy_aliases FOR SELECT TO authenticated USING (((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_pt_operations ON public.process_taxonomy_operations FOR SELECT TO authenticated USING (((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_raw_material_cost_records ON public.raw_material_cost_records FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_raw_materials ON public.raw_materials FOR SELECT USING (((organization_id IS NULL) OR (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_sea ON public.supplier_evaluation_activities FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_seg ON public.supplier_evaluation_groups FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_segbi ON public.supplier_evaluation_group_bom_items FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_segp ON public.supplier_evaluation_group_processes FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_serli ON public.supplier_evaluation_rfq_line_items FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_serr ON public.supplier_evaluation_rfq_responses FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_sevs ON public.supplier_evaluation_vendor_selections FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_tooling_cost_records ON public.tooling_cost_records FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_select_vendor_contacts ON public.vendor_contacts FOR SELECT USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_contacts.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_select_vendor_equipment ON public.vendor_equipment FOR SELECT USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_equipment.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_select_vendor_ratings ON public.vendor_ratings FOR SELECT USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_select_vendor_services ON public.vendor_services FOR SELECT USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_services.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_select_vendors ON public.vendors FOR SELECT USING ((public.is_user_authorized() AND ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) OR ((organization_id IS NULL) AND (user_id = auth.uid())))));

CREATE POLICY org_update_bom_item_costs ON public.bom_item_costs FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_bom_items ON public.bom_items FOR UPDATE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM public.boms b
  WHERE (b.id = bom_items.bom_id)))));

CREATE POLICY org_update_boms ON public.boms FOR UPDATE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.projects p
  WHERE (p.id = boms.project_id))))));

CREATE POLICY org_update_calculators ON public.calculators FOR UPDATE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_update_own ON public.mhr_records FOR UPDATE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_update_packaging_logistics_cost_records ON public.packaging_logistics_cost_records FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_process_calculator_mappings ON public.process_calculator_mappings FOR UPDATE TO authenticated USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_process_cost_records ON public.process_cost_records FOR UPDATE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_update_process_taxonomy ON public.process_taxonomy FOR UPDATE TO authenticated USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_procured_parts_cost_records ON public.procured_parts_cost_records FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_projects ON public.projects FOR UPDATE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_update_pt_aliases ON public.process_taxonomy_aliases FOR UPDATE TO authenticated USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_pt_operations ON public.process_taxonomy_operations FOR UPDATE TO authenticated USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_raw_material_cost_records ON public.raw_material_cost_records FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_raw_materials ON public.raw_materials FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_seg ON public.supplier_evaluation_groups FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_segbi ON public.supplier_evaluation_group_bom_items FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_segp ON public.supplier_evaluation_group_processes FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_serli ON public.supplier_evaluation_rfq_line_items FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_serr ON public.supplier_evaluation_rfq_responses FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_sevs ON public.supplier_evaluation_vendor_selections FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_tooling_cost_records ON public.tooling_cost_records FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY org_update_vendor_contacts ON public.vendor_contacts FOR UPDATE USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_contacts.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_update_vendor_equipment ON public.vendor_equipment FOR UPDATE USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_equipment.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_update_vendor_ratings ON public.vendor_ratings FOR UPDATE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

CREATE POLICY org_update_vendor_services ON public.vendor_services FOR UPDATE USING ((public.is_user_authorized() AND (EXISTS ( SELECT 1
   FROM public.vendors
  WHERE ((vendors.id = vendor_services.vendor_id) AND (vendors.organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))))));

CREATE POLICY org_update_vendors ON public.vendors FOR UPDATE USING ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)))) WITH CHECK ((public.is_user_authorized() AND (organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))));

ALTER TABLE public.organization_exchange_rates ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;

CREATE POLICY owner_manage_workspaces ON public.workspaces USING ((organization_id IN ( SELECT organizations.id
   FROM public.organizations
  WHERE (organizations.owner_id = auth.uid())))) WITH CHECK ((organization_id IN ( SELECT organizations.id
   FROM public.organizations
  WHERE (organizations.owner_id = auth.uid()))));

ALTER TABLE public.packaging_logistics_cost_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.part_wise_cost_analysis ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.part_wise_cost_base_data ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.price_index_observations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.price_indices ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_calculator_mappings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_cost_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_material_groups ENABLE ROW LEVEL SECURITY;

CREATE POLICY process_material_groups_read ON public.process_material_groups FOR SELECT TO authenticated USING (true);

ALTER TABLE public.process_planning_specifications ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_reference_tables ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_subtasks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_table_rows ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_taxonomy ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_taxonomy_aliases ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.process_taxonomy_operations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.processes ENABLE ROW LEVEL SECURITY;

CREATE POLICY processes_delete_own ON public.processes FOR DELETE USING ((user_id = auth.uid()));

CREATE POLICY processes_insert_own ON public.processes FOR INSERT WITH CHECK ((user_id = auth.uid()));

CREATE POLICY processes_select_own_and_global ON public.processes FOR SELECT USING (((user_id = auth.uid()) OR (user_id IS NULL) OR (is_global = true)));

CREATE POLICY processes_update_own ON public.processes FOR UPDATE USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

ALTER TABLE public.procured_parts_cost_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.production_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.production_lot_bom_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.production_lot_materials ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.production_lots ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.production_material_alerts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.production_monitoring_metrics ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.production_processes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.project_team_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

CREATE POLICY qc_org_delete ON public.detailed_inspection_reports FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_delete ON public.quality_approved_items FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_delete ON public.quality_inspection_results FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_delete ON public.quality_inspections FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_delete ON public.quality_non_conformances FOR DELETE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_insert ON public.detailed_inspection_reports FOR INSERT WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM public.quality_inspections qi
  WHERE ((qi.id = detailed_inspection_reports.inspection_id) AND (qi.organization_id = detailed_inspection_reports.organization_id))))));

CREATE POLICY qc_org_insert ON public.quality_approved_items FOR INSERT WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_insert ON public.quality_inspection_results FOR INSERT WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM public.quality_inspections qi
  WHERE ((qi.id = quality_inspection_results.inspection_id) AND (qi.organization_id = quality_inspection_results.organization_id))))));

CREATE POLICY qc_org_insert ON public.quality_inspections FOR INSERT WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = quality_inspections.project_id) AND (p.organization_id = quality_inspections.organization_id)))))));

CREATE POLICY qc_org_insert ON public.quality_non_conformances FOR INSERT WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM public.quality_inspections qi
  WHERE ((qi.id = quality_non_conformances.inspection_id) AND (qi.organization_id = quality_non_conformances.organization_id))))));

CREATE POLICY qc_org_select ON public.detailed_inspection_reports FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_select ON public.quality_approved_items FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_select ON public.quality_inspection_results FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_select ON public.quality_inspections FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_select ON public.quality_non_conformances FOR SELECT USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_update ON public.detailed_inspection_reports FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM public.quality_inspections qi
  WHERE ((qi.id = detailed_inspection_reports.inspection_id) AND (qi.organization_id = detailed_inspection_reports.organization_id))))));

CREATE POLICY qc_org_update ON public.quality_approved_items FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)));

CREATE POLICY qc_org_update ON public.quality_inspection_results FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM public.quality_inspections qi
  WHERE ((qi.id = quality_inspection_results.inspection_id) AND (qi.organization_id = quality_inspection_results.organization_id))))));

CREATE POLICY qc_org_update ON public.quality_inspections FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND ((project_id IS NULL) OR (EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.id = quality_inspections.project_id) AND (p.organization_id = quality_inspections.organization_id)))))));

CREATE POLICY qc_org_update ON public.quality_non_conformances FOR UPDATE USING ((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids))) WITH CHECK (((organization_id IN ( SELECT public.current_user_org_ids() AS current_user_org_ids)) AND (EXISTS ( SELECT 1
   FROM public.quality_inspections qi
  WHERE ((qi.id = quality_non_conformances.inspection_id) AND (qi.organization_id = quality_non_conformances.organization_id))))));

CREATE POLICY qp_insert ON public.quality_plans FOR INSERT WITH CHECK ((owner_id = auth.uid()));

CREATE POLICY qp_read ON public.quality_plans FOR SELECT USING (((is_system = true) OR (owner_id = auth.uid())));

CREATE POLICY qp_update ON public.quality_plans FOR UPDATE USING ((owner_id = auth.uid()));

ALTER TABLE public.quality_approved_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.quality_inspection_results ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.quality_inspections ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.quality_non_conformances ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.quality_plans ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.raw_material_cost_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.raw_material_properties ENABLE ROW LEVEL SECURITY;

CREATE POLICY raw_material_properties_read ON public.raw_material_properties FOR SELECT TO authenticated USING (true);

ALTER TABLE public.raw_materials ENABLE ROW LEVEL SECURITY;

CREATE POLICY read_subtask_bom_requirements ON public.subtask_bom_requirements FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.process_subtasks s
  WHERE (s.id = subtask_bom_requirements.subtask_id))));

CREATE POLICY ref_rows_delete_own_table ON public.process_table_rows FOR DELETE USING ((EXISTS ( SELECT 1
   FROM (public.process_reference_tables t
     JOIN public.processes p ON ((p.id = t.process_id)))
  WHERE ((t.id = process_table_rows.table_id) AND (p.user_id = auth.uid())))));

CREATE POLICY ref_rows_insert_own_table ON public.process_table_rows FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.process_reference_tables t
     JOIN public.processes p ON ((p.id = t.process_id)))
  WHERE ((t.id = process_table_rows.table_id) AND (p.user_id = auth.uid())))));

CREATE POLICY ref_rows_select_visible_table ON public.process_table_rows FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.process_reference_tables t
  WHERE (t.id = process_table_rows.table_id))));

CREATE POLICY ref_rows_update_own_table ON public.process_table_rows FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM (public.process_reference_tables t
     JOIN public.processes p ON ((p.id = t.process_id)))
  WHERE ((t.id = process_table_rows.table_id) AND (p.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.process_reference_tables t
     JOIN public.processes p ON ((p.id = t.process_id)))
  WHERE ((t.id = process_table_rows.table_id) AND (p.user_id = auth.uid())))));

CREATE POLICY ref_tables_delete_own_process ON public.process_reference_tables FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.processes p
  WHERE ((p.id = process_reference_tables.process_id) AND (p.user_id = auth.uid())))));

CREATE POLICY ref_tables_insert_own_process ON public.process_reference_tables FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.processes p
  WHERE ((p.id = process_reference_tables.process_id) AND (p.user_id = auth.uid())))));

CREATE POLICY ref_tables_select_visible_process ON public.process_reference_tables FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.processes p
  WHERE (p.id = process_reference_tables.process_id))));

CREATE POLICY ref_tables_update_own_process ON public.process_reference_tables FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.processes p
  WHERE ((p.id = process_reference_tables.process_id) AND (p.user_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.processes p
  WHERE ((p.id = process_reference_tables.process_id) AND (p.user_id = auth.uid())))));

ALTER TABLE public.region_cost_inputs ENABLE ROW LEVEL SECURITY;

CREATE POLICY region_cost_inputs_read ON public.region_cost_inputs FOR SELECT TO authenticated USING (true);

ALTER TABLE public.region_labour_rates ENABLE ROW LEVEL SECURITY;

CREATE POLICY region_labour_rates_read ON public.region_labour_rates FOR SELECT TO authenticated USING (true);

ALTER TABLE public.remarks_and_issues ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.remarks_comments ENABLE ROW LEVEL SECURITY;

CREATE POLICY remove_subtask_bom_requirements ON public.subtask_bom_requirements FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.process_subtasks s
  WHERE (s.id = subtask_bom_requirements.subtask_id))));

ALTER TABLE public.rfq_email_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rfq_email_quota ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rfq_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rfq_responses ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rfq_tracking ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rfq_tracking_parts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rfq_tracking_vendors ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_handling_time ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_inspection_time ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_laser_cut ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_manual_stroke ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_op_setup_time ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_pem_hardware ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_roll_forming ENABLE ROW LEVEL SECURITY;

CREATE POLICY sm_lookup_roll_forming_read ON public.sm_lookup_roll_forming FOR SELECT USING (true);

ALTER TABLE public.sm_lookup_sampling_plan ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_stroke_rate ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_tool_setup ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_tooling_component_costs ENABLE ROW LEVEL SECURITY;

CREATE POLICY sm_lookup_tooling_component_costs_read ON public.sm_lookup_tooling_component_costs FOR SELECT USING (true);

ALTER TABLE public.sm_lookup_turret_punch ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_waterjet_abrasive_rate ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_lookup_waterjet_cut ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sm_reference_data ENABLE ROW LEVEL SECURITY;

CREATE POLICY "specs delete own" ON public.process_planning_specifications FOR DELETE TO authenticated USING ((created_by = auth.uid()));

CREATE POLICY "specs insert own for visible parts" ON public.process_planning_specifications FOR INSERT TO authenticated WITH CHECK (((created_by = auth.uid()) AND (bom_item_id IN ( SELECT bi.id
   FROM public.bom_items bi))));

CREATE POLICY "specs select visible parts" ON public.process_planning_specifications FOR SELECT TO authenticated USING ((bom_item_id IN ( SELECT bi.id
   FROM public.bom_items bi)));

CREATE POLICY "specs update own" ON public.process_planning_specifications FOR UPDATE TO authenticated USING ((created_by = auth.uid())) WITH CHECK (((created_by = auth.uid()) AND (bom_item_id IN ( SELECT bi.id
   FROM public.bom_items bi))));

CREATE POLICY spr_delete_own ON public.supplier_performance_records FOR DELETE USING ((user_id = auth.uid()));

CREATE POLICY spr_insert_own ON public.supplier_performance_records FOR INSERT WITH CHECK ((user_id = auth.uid()));

CREATE POLICY spr_select_own ON public.supplier_performance_records FOR SELECT USING ((user_id = auth.uid()));

CREATE POLICY spr_update_own ON public.supplier_performance_records FOR UPDATE USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

ALTER TABLE public.subtask_bom_requirements ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_capability_benchmarks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_activities ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_group_bom_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_group_processes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_groups ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_rfq_line_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_rfq_responses ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_snapshots ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_evaluation_vendor_selections ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_kpi_benchmarks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_nomination_bom_part_vendors ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_nomination_bom_parts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_nomination_evaluations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_performance_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_ranking_calculations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sustainability_factors ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.tooling_cost_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.user_session_activity ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vave_bom ENABLE ROW LEVEL SECURITY;

CREATE POLICY vave_bom_all ON public.vave_bom USING ((EXISTS ( SELECT 1
   FROM public.vave_projects p
  WHERE ((p.id = vave_bom.project_id) AND (p.owner_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vave_projects p
  WHERE ((p.id = vave_bom.project_id) AND (p.owner_id = auth.uid())))));

ALTER TABLE public.vave_ideas ENABLE ROW LEVEL SECURITY;

CREATE POLICY vave_ideas_all ON public.vave_ideas USING ((EXISTS ( SELECT 1
   FROM public.vave_projects p
  WHERE ((p.id = vave_ideas.project_id) AND (p.owner_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vave_projects p
  WHERE ((p.id = vave_ideas.project_id) AND (p.owner_id = auth.uid())))));

ALTER TABLE public.vave_projects ENABLE ROW LEVEL SECURITY;

CREATE POLICY vave_projects_delete ON public.vave_projects FOR DELETE USING ((owner_id = auth.uid()));

CREATE POLICY vave_projects_insert ON public.vave_projects FOR INSERT WITH CHECK ((owner_id = auth.uid()));

CREATE POLICY vave_projects_select ON public.vave_projects FOR SELECT USING ((owner_id = auth.uid()));

CREATE POLICY vave_projects_update ON public.vave_projects FOR UPDATE USING ((owner_id = auth.uid())) WITH CHECK ((owner_id = auth.uid()));

ALTER TABLE public.vave_should_costs ENABLE ROW LEVEL SECURITY;

CREATE POLICY vave_should_costs_all ON public.vave_should_costs USING ((EXISTS ( SELECT 1
   FROM public.vave_projects p
  WHERE ((p.id = vave_should_costs.project_id) AND (p.owner_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.vave_projects p
  WHERE ((p.id = vave_should_costs.project_id) AND (p.owner_id = auth.uid())))));

ALTER TABLE public.vendor_contacts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_equipment ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_evaluation_scores ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_nomination_evaluations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_quote_line_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_quotes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_rating_matrix ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_ratings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_services ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA auth TO anon;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT USAGE ON SCHEMA auth TO service_role;

GRANT USAGE ON SCHEMA extensions TO anon;
GRANT USAGE ON SCHEMA extensions TO authenticated;
GRANT USAGE ON SCHEMA extensions TO service_role;

REVOKE USAGE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_in(cstring) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_in(cstring) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_in(cstring) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_out(public.gtrgm) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_out(public.gtrgm) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_out(public.gtrgm) TO service_role;

GRANT ALL ON FUNCTION auth.jwt() TO anon;
GRANT ALL ON FUNCTION auth.jwt() TO authenticated;
GRANT ALL ON FUNCTION auth.jwt() TO service_role;

GRANT ALL ON FUNCTION auth.role() TO anon;
GRANT ALL ON FUNCTION auth.role() TO authenticated;
GRANT ALL ON FUNCTION auth.role() TO service_role;

GRANT ALL ON FUNCTION auth.uid() TO anon;
GRANT ALL ON FUNCTION auth.uid() TO authenticated;
GRANT ALL ON FUNCTION auth.uid() TO service_role;

REVOKE ALL ON FUNCTION extensions.armor(bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.armor(bytea) TO anon;
GRANT ALL ON FUNCTION extensions.armor(bytea) TO authenticated;
GRANT ALL ON FUNCTION extensions.armor(bytea) TO service_role;

REVOKE ALL ON FUNCTION extensions.armor(bytea, text[], text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.armor(bytea, text[], text[]) TO anon;
GRANT ALL ON FUNCTION extensions.armor(bytea, text[], text[]) TO authenticated;
GRANT ALL ON FUNCTION extensions.armor(bytea, text[], text[]) TO service_role;

REVOKE ALL ON FUNCTION extensions.crypt(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.crypt(text, text) TO anon;
GRANT ALL ON FUNCTION extensions.crypt(text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.crypt(text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.dearmor(text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.dearmor(text) TO anon;
GRANT ALL ON FUNCTION extensions.dearmor(text) TO authenticated;
GRANT ALL ON FUNCTION extensions.dearmor(text) TO service_role;

REVOKE ALL ON FUNCTION extensions.decrypt(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.decrypt(bytea, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.decrypt(bytea, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.decrypt(bytea, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.decrypt_iv(bytea, bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.decrypt_iv(bytea, bytea, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.decrypt_iv(bytea, bytea, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.decrypt_iv(bytea, bytea, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.digest(bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.digest(bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.digest(bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.digest(bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.digest(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.digest(text, text) TO anon;
GRANT ALL ON FUNCTION extensions.digest(text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.digest(text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.encrypt(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.encrypt(bytea, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.encrypt(bytea, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.encrypt(bytea, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.encrypt_iv(bytea, bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.encrypt_iv(bytea, bytea, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.encrypt_iv(bytea, bytea, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.encrypt_iv(bytea, bytea, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.gen_random_bytes(integer) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.gen_random_bytes(integer) TO anon;
GRANT ALL ON FUNCTION extensions.gen_random_bytes(integer) TO authenticated;
GRANT ALL ON FUNCTION extensions.gen_random_bytes(integer) TO service_role;

REVOKE ALL ON FUNCTION extensions.gen_random_uuid() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.gen_random_uuid() TO anon;
GRANT ALL ON FUNCTION extensions.gen_random_uuid() TO authenticated;
GRANT ALL ON FUNCTION extensions.gen_random_uuid() TO service_role;

REVOKE ALL ON FUNCTION extensions.gen_salt(text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.gen_salt(text) TO anon;
GRANT ALL ON FUNCTION extensions.gen_salt(text) TO authenticated;
GRANT ALL ON FUNCTION extensions.gen_salt(text) TO service_role;

REVOKE ALL ON FUNCTION extensions.gen_salt(text, integer) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.gen_salt(text, integer) TO anon;
GRANT ALL ON FUNCTION extensions.gen_salt(text, integer) TO authenticated;
GRANT ALL ON FUNCTION extensions.gen_salt(text, integer) TO service_role;

REVOKE ALL ON FUNCTION extensions.hmac(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.hmac(bytea, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.hmac(bytea, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.hmac(bytea, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.hmac(text, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.hmac(text, text, text) TO anon;
GRANT ALL ON FUNCTION extensions.hmac(text, text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.hmac(text, text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_armor_headers(text, OUT key text, OUT value text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_armor_headers(text, OUT key text, OUT value text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_armor_headers(text, OUT key text, OUT value text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_armor_headers(text, OUT key text, OUT value text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_key_id(bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_key_id(bytea) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_key_id(bytea) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_key_id(bytea) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt(bytea, bytea, text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_decrypt_bytea(bytea, bytea, text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_encrypt(text, bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt(text, bytea) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt(text, bytea) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt(text, bytea) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_encrypt(text, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt(text, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt(text, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt(text, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_pub_encrypt_bytea(bytea, bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_sym_decrypt(bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt(bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt(bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt(bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_sym_decrypt(bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt(bytea, text, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt(bytea, text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt(bytea, text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_sym_decrypt_bytea(bytea, text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_sym_encrypt(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt(text, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt(text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt(text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_sym_encrypt(text, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt(text, text, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt(text, text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt(text, text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text, text) TO anon;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text, text) TO authenticated;
GRANT ALL ON FUNCTION extensions.pgp_sym_encrypt_bytea(bytea, text, text) TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_generate_v1() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_generate_v1() TO anon;
GRANT ALL ON FUNCTION extensions.uuid_generate_v1() TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_generate_v1() TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_generate_v1mc() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_generate_v1mc() TO anon;
GRANT ALL ON FUNCTION extensions.uuid_generate_v1mc() TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_generate_v1mc() TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_generate_v3(namespace uuid, name text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_generate_v3(namespace uuid, name text) TO anon;
GRANT ALL ON FUNCTION extensions.uuid_generate_v3(namespace uuid, name text) TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_generate_v3(namespace uuid, name text) TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_generate_v4() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_generate_v4() TO anon;
GRANT ALL ON FUNCTION extensions.uuid_generate_v4() TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_generate_v4() TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_generate_v5(namespace uuid, name text) FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_generate_v5(namespace uuid, name text) TO anon;
GRANT ALL ON FUNCTION extensions.uuid_generate_v5(namespace uuid, name text) TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_generate_v5(namespace uuid, name text) TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_nil() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_nil() TO anon;
GRANT ALL ON FUNCTION extensions.uuid_nil() TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_nil() TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_ns_dns() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_ns_dns() TO anon;
GRANT ALL ON FUNCTION extensions.uuid_ns_dns() TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_ns_dns() TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_ns_oid() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_ns_oid() TO anon;
GRANT ALL ON FUNCTION extensions.uuid_ns_oid() TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_ns_oid() TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_ns_url() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_ns_url() TO anon;
GRANT ALL ON FUNCTION extensions.uuid_ns_url() TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_ns_url() TO service_role;

REVOKE ALL ON FUNCTION extensions.uuid_ns_x500() FROM PUBLIC;
GRANT ALL ON FUNCTION extensions.uuid_ns_x500() TO anon;
GRANT ALL ON FUNCTION extensions.uuid_ns_x500() TO authenticated;
GRANT ALL ON FUNCTION extensions.uuid_ns_x500() TO service_role;

REVOKE ALL ON FUNCTION public.add_organization_owner_membership(p_organization_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_organization_owner_membership(p_organization_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.add_organization_owner_membership(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_link_identity(p_user_id uuid, p_provider text, p_sub text, p_actor text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_link_identity(p_user_id uuid, p_provider text, p_sub text, p_actor text) TO service_role;

REVOKE ALL ON FUNCTION public.ai_budget_state(p_organization_id uuid, p_since timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_budget_state(p_organization_id uuid, p_since timestamp with time zone) TO authenticated;
GRANT ALL ON FUNCTION public.ai_budget_state(p_organization_id uuid, p_since timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_bom_steps(p_organization_id uuid, p_bom_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_bom_steps(p_organization_id uuid, p_bom_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_bom_steps(p_organization_id uuid, p_bom_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_calls_since() FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_calls_since() TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_calls_since() TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_link_chat(p_organization_id uuid, p_chat_id uuid, p_bom_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_link_chat(p_organization_id uuid, p_chat_id uuid, p_bom_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_link_chat(p_organization_id uuid, p_chat_id uuid, p_bom_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_project(p_organization_id uuid, p_project_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_project(p_organization_id uuid, p_project_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_project(p_organization_id uuid, p_project_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_input_tokens bigint, p_output_tokens bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_input_tokens bigint, p_output_tokens bigint) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_input_tokens bigint, p_output_tokens bigint) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_input_tokens bigint, p_output_tokens bigint, p_feature text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_input_tokens bigint, p_output_tokens bigint, p_feature text) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_input_tokens bigint, p_output_tokens bigint, p_feature text) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_feature text, p_use_case text, p_model text, p_uncached_input_tokens bigint, p_cache_read_tokens bigint, p_cache_write_tokens bigint, p_output_tokens bigint, p_web_searches integer, p_cost_usd numeric, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid, p_chat_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_feature text, p_use_case text, p_model text, p_uncached_input_tokens bigint, p_cache_read_tokens bigint, p_cache_write_tokens bigint, p_output_tokens bigint, p_web_searches integer, p_cost_usd numeric, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid, p_chat_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_feature text, p_use_case text, p_model text, p_uncached_input_tokens bigint, p_cache_read_tokens bigint, p_cache_write_tokens bigint, p_output_tokens bigint, p_web_searches integer, p_cost_usd numeric, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid, p_chat_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_feature text, p_use_case text, p_model text, p_uncached_input_tokens bigint, p_cache_read_tokens bigint, p_cache_write_tokens bigint, p_output_tokens bigint, p_web_searches integer, p_cost_usd numeric, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid, p_chat_id uuid, p_run_kind text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_feature text, p_use_case text, p_model text, p_uncached_input_tokens bigint, p_cache_read_tokens bigint, p_cache_write_tokens bigint, p_output_tokens bigint, p_web_searches integer, p_cost_usd numeric, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid, p_chat_id uuid, p_run_kind text) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_record(p_organization_id uuid, p_feature text, p_use_case text, p_model text, p_uncached_input_tokens bigint, p_cache_read_tokens bigint, p_cache_write_tokens bigint, p_output_tokens bigint, p_web_searches integer, p_cost_usd numeric, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid, p_chat_id uuid, p_run_kind text) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_subject(p_organization_id uuid, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_subject(p_organization_id uuid, p_project_id uuid, p_bom_id uuid, p_bom_item_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_summary(p_organization_id uuid, p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_summary(p_organization_id uuid, p_days integer) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_summary(p_organization_id uuid, p_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.ai_usage_today(p_organization_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_usage_today(p_organization_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.ai_usage_today(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.analyze_production_performance() FROM PUBLIC;
GRANT ALL ON FUNCTION public.analyze_production_performance() TO service_role;

REVOKE ALL ON FUNCTION public.apply_material_index_prices() FROM PUBLIC;
GRANT ALL ON FUNCTION public.apply_material_index_prices() TO service_role;

REVOKE ALL ON FUNCTION public.apply_region_machine_rates(p_location text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.apply_region_machine_rates(p_location text) TO service_role;

REVOKE ALL ON FUNCTION public.audit_events_guard() FROM PUBLIC;
GRANT ALL ON FUNCTION public.audit_events_guard() TO authenticated;
GRANT ALL ON FUNCTION public.audit_events_guard() TO service_role;

REVOKE ALL ON FUNCTION public.auto_authorize_org_member() FROM PUBLIC;
GRANT ALL ON FUNCTION public.auto_authorize_org_member() TO authenticated;
GRANT ALL ON FUNCTION public.auto_authorize_org_member() TO service_role;

REVOKE ALL ON FUNCTION public.batch_update_capability_scores(p_nomination_evaluation_id uuid, p_updates json) FROM PUBLIC;
GRANT ALL ON FUNCTION public.batch_update_capability_scores(p_nomination_evaluation_id uuid, p_updates json) TO authenticated;
GRANT ALL ON FUNCTION public.batch_update_capability_scores(p_nomination_evaluation_id uuid, p_updates json) TO service_role;

REVOKE ALL ON FUNCTION public.begin_scenario_application(p_id uuid, p_expected_revision integer, p_stale_after_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.begin_scenario_application(p_id uuid, p_expected_revision integer, p_stale_after_seconds integer) TO authenticated;
GRANT ALL ON FUNCTION public.begin_scenario_application(p_id uuid, p_expected_revision integer, p_stale_after_seconds integer) TO service_role;

REVOKE ALL ON FUNCTION public.bom_item_machining_allowances_append_only() FROM PUBLIC;
GRANT ALL ON FUNCTION public.bom_item_machining_allowances_append_only() TO authenticated;
GRANT ALL ON FUNCTION public.bom_item_machining_allowances_append_only() TO service_role;

REVOKE ALL ON FUNCTION public.calculate_packaging_logistics_total() FROM PUBLIC;
GRANT ALL ON FUNCTION public.calculate_packaging_logistics_total() TO authenticated;
GRANT ALL ON FUNCTION public.calculate_packaging_logistics_total() TO service_role;

REVOKE ALL ON FUNCTION public.calculate_part_wise_rankings(p_nomination_id uuid, p_bom_item_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.calculate_part_wise_rankings(p_nomination_id uuid, p_bom_item_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.calculate_part_wise_rankings(p_nomination_id uuid, p_bom_item_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.calculate_procured_parts_total() FROM PUBLIC;
GRANT ALL ON FUNCTION public.calculate_procured_parts_total() TO authenticated;
GRANT ALL ON FUNCTION public.calculate_procured_parts_total() TO service_role;

REVOKE ALL ON FUNCTION public.calculate_supplier_rankings(p_nomination_evaluation_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.calculate_supplier_rankings(p_nomination_evaluation_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.calculate_supplier_rankings(p_nomination_evaluation_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.calculate_vendor_rating_overall_scores(p_nomination_evaluation_id uuid, p_vendor_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.calculate_vendor_rating_overall_scores(p_nomination_evaluation_id uuid, p_vendor_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.calculate_vendor_rating_overall_scores(p_nomination_evaluation_id uuid, p_vendor_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.claim_material_price_refresh() FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_material_price_refresh() TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.cad_uploads TO authenticated;
GRANT ALL ON TABLE public.cad_uploads TO service_role;

REVOKE ALL ON FUNCTION public.claim_next_analysed_upload(p_stale_seconds integer, p_max_attempts integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_next_analysed_upload(p_stale_seconds integer, p_max_attempts integer) TO service_role;

REVOKE ALL ON FUNCTION public.claim_next_cad_upload(p_stale_seconds integer, p_max_attempts integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_next_cad_upload(p_stale_seconds integer, p_max_attempts integer) TO authenticated;
GRANT ALL ON FUNCTION public.claim_next_cad_upload(p_stale_seconds integer, p_max_attempts integer) TO service_role;

GRANT ALL ON TABLE public.model_previews TO service_role;
GRANT SELECT ON TABLE public.model_previews TO authenticated;

REVOKE ALL ON FUNCTION public.claim_next_model_preview(p_stale_seconds integer, p_max_attempts integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_next_model_preview(p_stale_seconds integer, p_max_attempts integer) TO service_role;

REVOKE ALL ON FUNCTION public.clear_factory_quote_rates(p_organization_id uuid, p_location text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_factory_quote_rates(p_organization_id uuid, p_location text) TO authenticated;
GRANT ALL ON FUNCTION public.clear_factory_quote_rates(p_organization_id uuid, p_location text) TO service_role;

REVOKE ALL ON FUNCTION public.close_rfq(p_rfq_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_rfq(p_rfq_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.close_rfq(p_rfq_id uuid, p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.create_evaluation_snapshot(p_evaluation_id uuid, p_user_id uuid, p_reason character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_evaluation_snapshot(p_evaluation_id uuid, p_user_id uuid, p_reason character varying) TO authenticated;
GRANT ALL ON FUNCTION public.create_evaluation_snapshot(p_evaluation_id uuid, p_user_id uuid, p_reason character varying) TO service_role;

REVOKE ALL ON FUNCTION public.current_user_admin_org_ids() FROM PUBLIC;
GRANT ALL ON FUNCTION public.current_user_admin_org_ids() TO authenticated;
GRANT ALL ON FUNCTION public.current_user_admin_org_ids() TO service_role;

REVOKE ALL ON FUNCTION public.current_user_managed_team_project_ids() FROM PUBLIC;
GRANT ALL ON FUNCTION public.current_user_managed_team_project_ids() TO authenticated;
GRANT ALL ON FUNCTION public.current_user_managed_team_project_ids() TO service_role;

REVOKE ALL ON FUNCTION public.current_user_org_ids() FROM PUBLIC;
GRANT ALL ON FUNCTION public.current_user_org_ids() TO authenticated;
GRANT ALL ON FUNCTION public.current_user_org_ids() TO service_role;

REVOKE ALL ON FUNCTION public.current_user_team_project_ids() FROM PUBLIC;
GRANT ALL ON FUNCTION public.current_user_team_project_ids() TO authenticated;
GRANT ALL ON FUNCTION public.current_user_team_project_ids() TO service_role;

REVOKE ALL ON FUNCTION public.delete_bom_item_cascade(p_item_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_bom_item_cascade(p_item_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.delete_bom_item_cascade(p_item_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.directory_find_by_email(p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.directory_find_by_email(p_email text) TO service_role;

REVOKE ALL ON FUNCTION public.directory_set_full_name(p_user_id uuid, p_full_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.directory_set_full_name(p_user_id uuid, p_full_name text) TO service_role;

REVOKE ALL ON FUNCTION public.directory_users(p_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.directory_users(p_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.each_entry_once(p_entries text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.each_entry_once(p_entries text[]) TO authenticated;
GRANT ALL ON FUNCTION public.each_entry_once(p_entries text[]) TO service_role;

REVOKE ALL ON FUNCTION public.fail_model_preview(p_source_path text, p_code text, p_detail text, p_retry_in_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.fail_model_preview(p_source_path text, p_code text, p_detail text, p_retry_in_seconds integer) TO service_role;

REVOKE ALL ON FUNCTION public.file_paths_in_use(p_paths text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.file_paths_in_use(p_paths text[]) TO service_role;

REVOKE ALL ON FUNCTION public.finish_material_price_refresh(p_ok boolean, p_outcome text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_material_price_refresh(p_ok boolean, p_outcome text) TO service_role;

REVOKE ALL ON FUNCTION public.finish_model_preview(p_source_path text, p_mesh_path text, p_poster_path text, p_thumbnail text, p_triangles integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_model_preview(p_source_path text, p_mesh_path text, p_poster_path text, p_thumbnail text, p_triangles integer) TO service_role;

REVOKE ALL ON FUNCTION public.freeze_evaluation(p_evaluation_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.freeze_evaluation(p_evaluation_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.freeze_evaluation(p_evaluation_id uuid, p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_capability_data(p_nomination_evaluation_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_capability_data(p_nomination_evaluation_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_capability_data(p_nomination_evaluation_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_factor_weights(p_nomination_evaluation_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_factor_weights(p_nomination_evaluation_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_factor_weights(p_nomination_evaluation_id uuid) TO service_role;

GRANT ALL ON TABLE public.organization_exchange_rates TO service_role;
GRANT SELECT,INSERT ON TABLE public.organization_exchange_rates TO authenticated;

GRANT UPDATE(is_active) ON TABLE public.organization_exchange_rates TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.organization_exchange_rates TO authenticated;

REVOKE ALL ON FUNCTION public.get_organization_exchange_rates(p_organization_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_organization_exchange_rates(p_organization_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_organization_exchange_rates(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_processes_by_vendor(p_vendor_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_processes_by_vendor(p_vendor_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_processes_by_vendor(p_vendor_id uuid, p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_project_cost_analysis(project_id_input uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_project_cost_analysis(project_id_input uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_project_cost_analysis(project_id_input uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_supplier_evaluation_group(p_group_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_supplier_evaluation_group(p_group_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_supplier_evaluation_group(p_group_id uuid, p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_supplier_evaluation_group_detailed(p_group_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_supplier_evaluation_group_detailed(p_group_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_supplier_evaluation_group_detailed(p_group_id uuid, p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_supplier_evaluation_groups_by_project(p_project_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_supplier_evaluation_groups_by_project(p_project_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_supplier_evaluation_groups_by_project(p_project_id uuid, p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_supplier_evaluation_metrics(p_project_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_supplier_evaluation_metrics(p_project_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_supplier_evaluation_metrics(p_project_id uuid, p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_vendor_rating_overall_scores(p_nomination_evaluation_id uuid, p_vendor_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_vendor_rating_overall_scores(p_nomination_evaluation_id uuid, p_vendor_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_vendor_rating_overall_scores(p_nomination_evaluation_id uuid, p_vendor_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_vendors_by_process(p_process_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_vendors_by_process(p_process_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_vendors_by_process(p_process_id uuid, p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.gin_extract_query_trgm(text, internal, smallint, internal, internal, internal, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gin_extract_query_trgm(text, internal, smallint, internal, internal, internal, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gin_extract_query_trgm(text, internal, smallint, internal, internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gin_extract_value_trgm(text, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gin_extract_value_trgm(text, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gin_extract_value_trgm(text, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gin_trgm_consistent(internal, smallint, text, integer, internal, internal, internal, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gin_trgm_consistent(internal, smallint, text, integer, internal, internal, internal, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gin_trgm_consistent(internal, smallint, text, integer, internal, internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gin_trgm_triconsistent(internal, smallint, text, integer, internal, internal, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gin_trgm_triconsistent(internal, smallint, text, integer, internal, internal, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gin_trgm_triconsistent(internal, smallint, text, integer, internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_compress(internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_compress(internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_consistent(internal, text, smallint, oid, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_consistent(internal, text, smallint, oid, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_consistent(internal, text, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_decompress(internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_decompress(internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_decompress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_distance(internal, text, smallint, oid, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_distance(internal, text, smallint, oid, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_distance(internal, text, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_options(internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_options(internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_options(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_penalty(internal, internal, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_penalty(internal, internal, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_picksplit(internal, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_picksplit(internal, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_same(public.gtrgm, public.gtrgm, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_same(public.gtrgm, public.gtrgm, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_same(public.gtrgm, public.gtrgm, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gtrgm_union(internal, internal) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gtrgm_union(internal, internal) TO authenticated;
GRANT ALL ON FUNCTION public.gtrgm_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.handle_auth_user_delete() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_auth_user_delete() TO authenticated;
GRANT ALL ON FUNCTION public.handle_auth_user_delete() TO service_role;

REVOKE ALL ON FUNCTION public.identity_is_authorized(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.identity_is_authorized(p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.identity_user_email(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.identity_user_email(p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.initialize_capability_criteria(p_nomination_evaluation_id uuid, p_vendor_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.initialize_capability_criteria(p_nomination_evaluation_id uuid, p_vendor_ids uuid[]) TO authenticated;
GRANT ALL ON FUNCTION public.initialize_capability_criteria(p_nomination_evaluation_id uuid, p_vendor_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.initialize_nomination_evaluation_criteria(p_nomination_evaluation_id uuid, p_nomination_type character varying) FROM PUBLIC;
GRANT ALL ON FUNCTION public.initialize_nomination_evaluation_criteria(p_nomination_evaluation_id uuid, p_nomination_type character varying) TO authenticated;
GRANT ALL ON FUNCTION public.initialize_nomination_evaluation_criteria(p_nomination_evaluation_id uuid, p_nomination_type character varying) TO service_role;

REVOKE ALL ON FUNCTION public.initialize_vendor_rating_matrix(p_nomination_evaluation_id uuid, p_vendor_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.initialize_vendor_rating_matrix(p_nomination_evaluation_id uuid, p_vendor_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.initialize_vendor_rating_matrix(p_nomination_evaluation_id uuid, p_vendor_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.invite_organization_member(p_organization_id uuid, p_email text, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_organization_member(p_organization_id uuid, p_email text, p_role text) TO authenticated;
GRANT ALL ON FUNCTION public.invite_organization_member(p_organization_id uuid, p_email text, p_role text) TO service_role;

REVOKE ALL ON FUNCTION public.is_platform_admin(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_platform_admin(p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_platform_admin(p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.is_user_authorized() FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_user_authorized() TO authenticated;
GRANT ALL ON FUNCTION public.is_user_authorized() TO service_role;

REVOKE ALL ON FUNCTION public.lhr_records_default_organization() FROM PUBLIC;
GRANT ALL ON FUNCTION public.lhr_records_default_organization() TO authenticated;
GRANT ALL ON FUNCTION public.lhr_records_default_organization() TO service_role;

REVOKE ALL ON FUNCTION public.link_identity(p_provider text, p_sub text, p_email text, p_email_verified boolean, p_connection text, p_trusted_connections text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.link_identity(p_provider text, p_sub text, p_email text, p_email_verified boolean, p_connection text, p_trusted_connections text[]) TO service_role;

REVOKE ALL ON FUNCTION public.log_evaluation_activity() FROM PUBLIC;
GRANT ALL ON FUNCTION public.log_evaluation_activity() TO authenticated;
GRANT ALL ON FUNCTION public.log_evaluation_activity() TO service_role;

REVOKE ALL ON FUNCTION public.machine_rate_market_check(p_location text, p_region text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.machine_rate_market_check(p_location text, p_region text) TO service_role;
GRANT ALL ON FUNCTION public.machine_rate_market_check(p_location text, p_region text) TO authenticated;

REVOKE ALL ON FUNCTION public.machine_rate_reference_check(p_location text, p_reference text, p_region text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.machine_rate_reference_check(p_location text, p_reference text, p_region text) TO service_role;
GRANT ALL ON FUNCTION public.machine_rate_reference_check(p_location text, p_reference text, p_region text) TO authenticated;

REVOKE ALL ON FUNCTION public.machining_allowance_frozen() FROM PUBLIC;
GRANT ALL ON FUNCTION public.machining_allowance_frozen() TO authenticated;
GRANT ALL ON FUNCTION public.machining_allowance_frozen() TO service_role;

REVOKE ALL ON FUNCTION public.machining_allowance_member_role(p_organization_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.machining_allowance_member_role(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.machining_allowance_profiles_frozen() FROM PUBLIC;
GRANT ALL ON FUNCTION public.machining_allowance_profiles_frozen() TO authenticated;
GRANT ALL ON FUNCTION public.machining_allowance_profiles_frozen() TO service_role;

REVOKE ALL ON FUNCTION public.mark_shapeless_bom_lines(p_source_path text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_shapeless_bom_lines(p_source_path text) TO service_role;

REVOKE ALL ON FUNCTION public.material_stock_coverage(p_keys text[], p_location text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.material_stock_coverage(p_keys text[], p_location text) TO authenticated;
GRANT ALL ON FUNCTION public.material_stock_coverage(p_keys text[], p_location text) TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.bom_items TO authenticated;
GRANT ALL ON TABLE public.bom_items TO service_role;

REVOKE ALL ON FUNCTION public.merge_scenario_overrides(p_id uuid, p_patch jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.merge_scenario_overrides(p_id uuid, p_patch jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.merge_scenario_overrides(p_id uuid, p_patch jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.mhr_distinct_category_sources() FROM PUBLIC;
GRANT ALL ON FUNCTION public.mhr_distinct_category_sources() TO authenticated;
GRANT ALL ON FUNCTION public.mhr_distinct_category_sources() TO service_role;

REVOKE ALL ON FUNCTION public.mhr_distinct_values(p_column text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mhr_distinct_values(p_column text) TO authenticated;
GRANT ALL ON FUNCTION public.mhr_distinct_values(p_column text) TO service_role;

REVOKE ALL ON FUNCTION public.model_preview_kind(p_path text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.model_preview_kind(p_path text) TO authenticated;
GRANT ALL ON FUNCTION public.model_preview_kind(p_path text) TO service_role;

REVOKE ALL ON FUNCTION public.pmi_record_reviews_reviewer_email() FROM PUBLIC;
GRANT ALL ON FUNCTION public.pmi_record_reviews_reviewer_email() TO service_role;

REVOKE ALL ON FUNCTION public.provision_user(p_email text, p_full_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.provision_user(p_email text, p_full_name text) TO service_role;

REVOKE ALL ON FUNCTION public.prune_audit_events() FROM PUBLIC;
GRANT ALL ON FUNCTION public.prune_audit_events() TO service_role;

REVOKE ALL ON FUNCTION public.prune_old_rows() FROM PUBLIC;
GRANT ALL ON FUNCTION public.prune_old_rows() TO service_role;

REVOKE ALL ON FUNCTION public.raw_materials_set_material_class() FROM PUBLIC;
GRANT ALL ON FUNCTION public.raw_materials_set_material_class() TO authenticated;
GRANT ALL ON FUNCTION public.raw_materials_set_material_class() TO service_role;

REVOKE ALL ON FUNCTION public.record_audit_event(p_org uuid, p_actor uuid, p_actor_kind text, p_action text, p_target_type text, p_target_id text, p_outcome text, p_ip inet, p_request_id text, p_meta jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_audit_event(p_org uuid, p_actor uuid, p_actor_kind text, p_action text, p_target_type text, p_target_id text, p_outcome text, p_ip inet, p_request_id text, p_meta jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.reference_data_snapshots_frozen() FROM PUBLIC;
GRANT ALL ON FUNCTION public.reference_data_snapshots_frozen() TO authenticated;
GRANT ALL ON FUNCTION public.reference_data_snapshots_frozen() TO service_role;

REVOKE ALL ON FUNCTION public.refresh_performance_views() FROM PUBLIC;
GRANT ALL ON FUNCTION public.refresh_performance_views() TO service_role;

REVOKE ALL ON FUNCTION public.refresh_production_views() FROM PUBLIC;
GRANT ALL ON FUNCTION public.refresh_production_views() TO service_role;

REVOKE ALL ON FUNCTION public.release_rfq_emails(p_organization_id uuid, p_count integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_rfq_emails(p_organization_id uuid, p_count integer) TO authenticated;
GRANT ALL ON FUNCTION public.release_rfq_emails(p_organization_id uuid, p_count integer) TO service_role;

REVOKE ALL ON FUNCTION public.remove_organization_member(p_organization_id uuid, p_member_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_organization_member(p_organization_id uuid, p_member_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.remove_organization_member(p_organization_id uuid, p_member_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.reorder_bom_items(p_items jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reorder_bom_items(p_items jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.reorder_bom_items(p_items jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.replace_active_process_cost_records(p_bom_item_id uuid, p_rows jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.replace_active_process_cost_records(p_bom_item_id uuid, p_rows jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.replace_active_process_cost_records(p_bom_item_id uuid, p_rows jsonb) TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.calculator_fields TO authenticated;
GRANT ALL ON TABLE public.calculator_fields TO service_role;

REVOKE ALL ON FUNCTION public.replace_calculator_fields(p_calculator_id uuid, p_fields jsonb[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.replace_calculator_fields(p_calculator_id uuid, p_fields jsonb[]) TO authenticated;
GRANT ALL ON FUNCTION public.replace_calculator_fields(p_calculator_id uuid, p_fields jsonb[]) TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.calculator_formulas TO authenticated;
GRANT ALL ON TABLE public.calculator_formulas TO service_role;

REVOKE ALL ON FUNCTION public.replace_calculator_formulas(p_calculator_id uuid, p_formulas jsonb[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.replace_calculator_formulas(p_calculator_id uuid, p_formulas jsonb[]) TO authenticated;
GRANT ALL ON FUNCTION public.replace_calculator_formulas(p_calculator_id uuid, p_formulas jsonb[]) TO service_role;

REVOKE ALL ON FUNCTION public.request_model_preview(p_path text, p_organization_id uuid, p_retry boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_model_preview(p_path text, p_organization_id uuid, p_retry boolean) TO service_role;

REVOKE ALL ON FUNCTION public.reserve_rfq_emails(p_organization_id uuid, p_count integer, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reserve_rfq_emails(p_organization_id uuid, p_count integer, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.reserve_rfq_emails(p_organization_id uuid, p_count integer, p_limit integer) TO service_role;

REVOKE ALL ON FUNCTION public.sand_cost_snapshots_frozen() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sand_cost_snapshots_frozen() TO authenticated;
GRANT ALL ON FUNCTION public.sand_cost_snapshots_frozen() TO service_role;

REVOKE ALL ON FUNCTION public.save_raw_material_editor(p_material_id uuid, p_core jsonb, p_properties jsonb, p_stock_prices jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_raw_material_editor(p_material_id uuid, p_core jsonb, p_properties jsonb, p_stock_prices jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.save_raw_material_editor(p_material_id uuid, p_core jsonb, p_properties jsonb, p_stock_prices jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.send_rfq(p_rfq_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.send_rfq(p_rfq_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.send_rfq(p_rfq_id uuid, p_user_id uuid) TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.exchange_rates TO authenticated;
GRANT ALL ON TABLE public.exchange_rates TO service_role;

REVOKE ALL ON FUNCTION public.set_budget_exchange_rate(p_currency text, p_rate numeric, p_set_by uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_budget_exchange_rate(p_currency text, p_rate numeric, p_set_by uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.set_budget_exchange_rate(p_currency text, p_rate numeric, p_set_by uuid, p_reason text) TO service_role;

GRANT ALL ON TABLE public.factory_quote_rates TO service_role;
GRANT SELECT,INSERT ON TABLE public.factory_quote_rates TO authenticated;

GRANT UPDATE(is_active) ON TABLE public.factory_quote_rates TO authenticated;

GRANT UPDATE(updated_at) ON TABLE public.factory_quote_rates TO authenticated;

REVOKE ALL ON FUNCTION public.set_factory_quote_rates(p_organization_id uuid, p_location text, p_material_overhead_pct numeric, p_process_overhead_pct numeric, p_rejection_pct numeric, p_sga_pct numeric, p_profit_pct numeric, p_packing_pct numeric, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_factory_quote_rates(p_organization_id uuid, p_location text, p_material_overhead_pct numeric, p_process_overhead_pct numeric, p_rejection_pct numeric, p_sga_pct numeric, p_profit_pct numeric, p_packing_pct numeric, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.set_factory_quote_rates(p_organization_id uuid, p_location text, p_material_overhead_pct numeric, p_process_overhead_pct numeric, p_rejection_pct numeric, p_sga_pct numeric, p_profit_pct numeric, p_packing_pct numeric, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.set_limit(real) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_limit(real) TO authenticated;
GRANT ALL ON FUNCTION public.set_limit(real) TO service_role;

REVOKE ALL ON FUNCTION public.set_organization_exchange_rate(p_organization_id uuid, p_currency text, p_rate numeric, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_organization_exchange_rate(p_organization_id uuid, p_currency text, p_rate numeric, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.set_organization_exchange_rate(p_organization_id uuid, p_currency text, p_rate numeric, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.show_limit() FROM PUBLIC;
GRANT ALL ON FUNCTION public.show_limit() TO authenticated;
GRANT ALL ON FUNCTION public.show_limit() TO service_role;

REVOKE ALL ON FUNCTION public.show_trgm(text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.show_trgm(text) TO authenticated;
GRANT ALL ON FUNCTION public.show_trgm(text) TO service_role;

REVOKE ALL ON FUNCTION public.similarity(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.similarity(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.similarity(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.similarity_dist(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.similarity_dist(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.similarity_dist(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.similarity_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.similarity_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.similarity_op(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.store_supplier_rankings(p_nomination_evaluation_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.store_supplier_rankings(p_nomination_evaluation_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.store_supplier_rankings(p_nomination_evaluation_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.strict_word_similarity(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.strict_word_similarity(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.strict_word_similarity(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.strict_word_similarity_commutator_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.strict_word_similarity_commutator_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.strict_word_similarity_commutator_op(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.strict_word_similarity_dist_commutator_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.strict_word_similarity_dist_commutator_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.strict_word_similarity_dist_commutator_op(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.strict_word_similarity_dist_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.strict_word_similarity_dist_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.strict_word_similarity_dist_op(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.strict_word_similarity_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.strict_word_similarity_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.strict_word_similarity_op(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.sync_child_part_cost_to_bom_item() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_child_part_cost_to_bom_item() TO authenticated;
GRANT ALL ON FUNCTION public.sync_child_part_cost_to_bom_item() TO service_role;

REVOKE ALL ON FUNCTION public.sync_machining_mhr_canonical_process_id() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_machining_mhr_canonical_process_id() TO authenticated;
GRANT ALL ON FUNCTION public.sync_machining_mhr_canonical_process_id() TO service_role;

REVOKE ALL ON FUNCTION public.sync_model_previews() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_model_previews() TO service_role;

REVOKE ALL ON FUNCTION public.sync_packaging_logistics_cost_to_bom_item() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_packaging_logistics_cost_to_bom_item() TO authenticated;
GRANT ALL ON FUNCTION public.sync_packaging_logistics_cost_to_bom_item() TO service_role;

REVOKE ALL ON FUNCTION public.sync_process_cost_to_bom_item() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_process_cost_to_bom_item() TO authenticated;
GRANT ALL ON FUNCTION public.sync_process_cost_to_bom_item() TO service_role;

REVOKE ALL ON FUNCTION public.sync_process_taxonomy_machine_class() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_process_taxonomy_machine_class() TO authenticated;
GRANT ALL ON FUNCTION public.sync_process_taxonomy_machine_class() TO service_role;

REVOKE ALL ON FUNCTION public.sync_procured_parts_cost_to_bom_item() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_procured_parts_cost_to_bom_item() TO authenticated;
GRANT ALL ON FUNCTION public.sync_procured_parts_cost_to_bom_item() TO service_role;

REVOKE ALL ON FUNCTION public.sync_raw_material_cost_to_bom_item() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_raw_material_cost_to_bom_item() TO authenticated;
GRANT ALL ON FUNCTION public.sync_raw_material_cost_to_bom_item() TO service_role;

REVOKE ALL ON FUNCTION public.sync_vendor_assignment_from_quote() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_vendor_assignment_from_quote() TO authenticated;
GRANT ALL ON FUNCTION public.sync_vendor_assignment_from_quote() TO service_role;

REVOKE ALL ON FUNCTION public.update_bom_item_tooling_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_bom_item_tooling_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_bom_item_tooling_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_capability_score(p_criteria_id uuid, p_vendor_id uuid, p_score integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_capability_score(p_criteria_id uuid, p_vendor_id uuid, p_score integer) TO authenticated;
GRANT ALL ON FUNCTION public.update_capability_score(p_criteria_id uuid, p_vendor_id uuid, p_score integer) TO service_role;

REVOKE ALL ON FUNCTION public.update_child_part_cost_records_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_child_part_cost_records_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_child_part_cost_records_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_cost_competency_analysis(p_nomination_evaluation_id uuid, p_components jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_cost_competency_analysis(p_nomination_evaluation_id uuid, p_components jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.update_cost_competency_analysis(p_nomination_evaluation_id uuid, p_components jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.update_detailed_inspection_reports_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_detailed_inspection_reports_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_detailed_inspection_reports_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_evaluation_vendor_counts() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_evaluation_vendor_counts() TO authenticated;
GRANT ALL ON FUNCTION public.update_evaluation_vendor_counts() TO service_role;

REVOKE ALL ON FUNCTION public.update_factor_weights(p_nomination_evaluation_id uuid, p_cost_factor numeric, p_development_cost_factor numeric, p_lead_time_factor numeric, p_updated_by uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_factor_weights(p_nomination_evaluation_id uuid, p_cost_factor numeric, p_development_cost_factor numeric, p_lead_time_factor numeric, p_updated_by uuid) TO authenticated;
GRANT ALL ON FUNCTION public.update_factor_weights(p_nomination_evaluation_id uuid, p_cost_factor numeric, p_development_cost_factor numeric, p_lead_time_factor numeric, p_updated_by uuid) TO service_role;

REVOKE ALL ON FUNCTION public.update_lhr_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_lhr_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_lhr_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_nomination_bom_parts_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_nomination_bom_parts_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_nomination_bom_parts_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_packaging_logistics_cost_timestamp() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_packaging_logistics_cost_timestamp() TO authenticated;
GRANT ALL ON FUNCTION public.update_packaging_logistics_cost_timestamp() TO service_role;

REVOKE ALL ON FUNCTION public.update_process_calculator_mappings_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_process_calculator_mappings_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_process_calculator_mappings_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_process_taxonomy_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_process_taxonomy_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_process_taxonomy_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_procured_parts_cost_timestamp() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_procured_parts_cost_timestamp() TO authenticated;
GRANT ALL ON FUNCTION public.update_procured_parts_cost_timestamp() TO service_role;

REVOKE ALL ON FUNCTION public.update_project_team_members_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_project_team_members_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_project_team_members_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_quality_updated_at_column() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_quality_updated_at_column() TO authenticated;
GRANT ALL ON FUNCTION public.update_quality_updated_at_column() TO service_role;

REVOKE ALL ON FUNCTION public.update_quote_totals() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_quote_totals() TO authenticated;
GRANT ALL ON FUNCTION public.update_quote_totals() TO service_role;

REVOKE ALL ON FUNCTION public.update_raw_material_cost_timestamp() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_raw_material_cost_timestamp() TO authenticated;
GRANT ALL ON FUNCTION public.update_raw_material_cost_timestamp() TO service_role;

REVOKE ALL ON FUNCTION public.update_rfq_timestamp() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_rfq_timestamp() TO authenticated;
GRANT ALL ON FUNCTION public.update_rfq_timestamp() TO service_role;

REVOKE ALL ON FUNCTION public.update_supplier_evaluation_timestamp() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_supplier_evaluation_timestamp() TO authenticated;
GRANT ALL ON FUNCTION public.update_supplier_evaluation_timestamp() TO service_role;

REVOKE ALL ON FUNCTION public.update_tooling_cost_records_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_tooling_cost_records_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_tooling_cost_records_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_updated_at_column() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_updated_at_column() TO authenticated;
GRANT ALL ON FUNCTION public.update_updated_at_column() TO service_role;

REVOKE ALL ON FUNCTION public.update_vendor_nomination_evaluation_score() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_vendor_nomination_evaluation_score() TO authenticated;
GRANT ALL ON FUNCTION public.update_vendor_nomination_evaluation_score() TO service_role;

REVOKE ALL ON FUNCTION public.update_vendor_overall_ratings() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_vendor_overall_ratings() TO service_role;

REVOKE ALL ON FUNCTION public.update_vendor_ratings() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_vendor_ratings() TO service_role;

REVOKE ALL ON FUNCTION public.update_vendors_updated_at() FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_vendors_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_vendors_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.vendors_lists_hold_each_entry_once() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendors_lists_hold_each_entry_once() TO authenticated;
GRANT ALL ON FUNCTION public.vendors_lists_hold_each_entry_once() TO service_role;

REVOKE ALL ON FUNCTION public.verify_rfq_tracking_deleted(tracking_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.verify_rfq_tracking_deleted(tracking_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.verify_rfq_tracking_deleted(tracking_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.verify_snapshot_integrity(p_snapshot_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.verify_snapshot_integrity(p_snapshot_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.verify_snapshot_integrity(p_snapshot_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.word_similarity(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.word_similarity(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.word_similarity(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.word_similarity_commutator_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.word_similarity_commutator_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.word_similarity_commutator_op(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.word_similarity_dist_commutator_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.word_similarity_dist_commutator_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.word_similarity_dist_commutator_op(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.word_similarity_dist_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.word_similarity_dist_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.word_similarity_dist_op(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.word_similarity_op(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.word_similarity_op(text, text) TO authenticated;
GRANT ALL ON FUNCTION public.word_similarity_op(text, text) TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE auth.external_identities TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE auth.users TO service_role;

GRANT ALL ON TABLE public.audit_events TO service_role;
GRANT SELECT ON TABLE public.audit_events TO authenticated;

GRANT ALL ON TABLE public.ai_usage_calls TO service_role;
GRANT SELECT ON TABLE public.ai_usage_calls TO authenticated;

GRANT ALL ON TABLE public.ai_usage_daily TO service_role;
GRANT SELECT ON TABLE public.ai_usage_daily TO authenticated;

GRANT SELECT,USAGE ON SEQUENCE public.audit_events_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.audit_events_id_seq TO service_role;

GRANT SELECT ON TABLE public.authorized_users TO authenticated;
GRANT ALL ON TABLE public.authorized_users TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.balloon_diagrams TO authenticated;
GRANT ALL ON TABLE public.balloon_diagrams TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.benchmark_sessions TO authenticated;
GRANT ALL ON TABLE public.benchmark_sessions TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.bom_item_costs TO authenticated;
GRANT ALL ON TABLE public.bom_item_costs TO service_role;

GRANT ALL ON TABLE public.bom_item_stars TO service_role;
GRANT SELECT,DELETE ON TABLE public.bom_item_stars TO authenticated;

GRANT INSERT(bom_item_id) ON TABLE public.bom_item_stars TO authenticated;

GRANT INSERT(bom_id) ON TABLE public.bom_item_stars TO authenticated;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.bom_items_with_cad_analysis TO authenticated;
GRANT ALL ON TABLE public.bom_items_with_cad_analysis TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.boms TO authenticated;
GRANT ALL ON TABLE public.boms TO service_role;

GRANT ALL ON TABLE public.cad_upload_drawings TO service_role;
GRANT SELECT ON TABLE public.cad_upload_drawings TO authenticated;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.calculators TO authenticated;
GRANT ALL ON TABLE public.calculators TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.capability_criteria TO authenticated;
GRANT ALL ON TABLE public.capability_criteria TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.capability_vendor_scores TO authenticated;
GRANT ALL ON TABLE public.capability_vendor_scores TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.child_part_cost_records TO authenticated;
GRANT ALL ON TABLE public.child_part_cost_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.commodity_price_history TO authenticated;
GRANT ALL ON TABLE public.commodity_price_history TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.cost_competency_analysis TO authenticated;
GRANT ALL ON TABLE public.cost_competency_analysis TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.cost_competency_vendor_values TO authenticated;
GRANT ALL ON TABLE public.cost_competency_vendor_values TO service_role;

GRANT ALL ON TABLE public.cost_regions TO service_role;
GRANT SELECT ON TABLE public.cost_regions TO authenticated;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.daily_production_entries TO authenticated;
GRANT ALL ON TABLE public.daily_production_entries TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.detailed_inspection_reports TO authenticated;
GRANT ALL ON TABLE public.detailed_inspection_reports TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.diagram_annotations TO authenticated;
GRANT ALL ON TABLE public.diagram_annotations TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.evaluation_criteria_weights TO authenticated;
GRANT ALL ON TABLE public.evaluation_criteria_weights TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.freight_rate_benchmarks TO authenticated;
GRANT ALL ON TABLE public.freight_rate_benchmarks TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.freight_rate_benchmarks_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.freight_rate_benchmarks_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.fx_rate_snapshots TO authenticated;
GRANT ALL ON TABLE public.fx_rate_snapshots TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.im_reference_data TO authenticated;
GRANT ALL ON TABLE public.im_reference_data TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.im_reference_data_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.im_reference_data_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.inspection_operation_defaults TO authenticated;
GRANT ALL ON TABLE public.inspection_operation_defaults TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.inspection_operation_defaults_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.inspection_operation_defaults_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lhr_benchmark_rates TO authenticated;
GRANT ALL ON TABLE public.lhr_benchmark_rates TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lhr_records TO authenticated;
GRANT ALL ON TABLE public.lhr_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lhr_wage_benchmarks TO authenticated;
GRANT ALL ON TABLE public.lhr_wage_benchmarks TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.lhr_wage_benchmarks_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.lhr_wage_benchmarks_id_seq TO service_role;

GRANT ALL ON TABLE public.location_cost_parameters TO service_role;
GRANT SELECT ON TABLE public.location_cost_parameters TO authenticated;

GRANT ALL ON TABLE public.location_machine_class_economics TO service_role;
GRANT SELECT ON TABLE public.location_machine_class_economics TO authenticated;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.lot_vendor_assignments TO authenticated;
GRANT ALL ON TABLE public.lot_vendor_assignments TO service_role;

GRANT ALL ON TABLE public.machine_rate_market_bands TO service_role;
GRANT SELECT ON TABLE public.machine_rate_market_bands TO authenticated;

GRANT ALL ON TABLE public.machine_region_rates TO service_role;
GRANT SELECT ON TABLE public.machine_region_rates TO authenticated;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.machining_reference_data TO authenticated;
GRANT ALL ON TABLE public.machining_reference_data TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.machining_reference_data_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.machining_reference_data_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.material_aliases TO authenticated;
GRANT ALL ON TABLE public.material_aliases TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.material_categories TO authenticated;
GRANT ALL ON TABLE public.material_categories TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.material_density_lookup TO authenticated;
GRANT ALL ON TABLE public.material_density_lookup TO service_role;

GRANT ALL ON TABLE public.material_family_price_history TO service_role;

GRANT ALL ON TABLE public.material_price_families TO service_role;

GRANT ALL ON TABLE public.material_price_family_indices TO service_role;

GRANT ALL ON TABLE public.material_price_refresh TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.material_process_compatibility TO authenticated;
GRANT ALL ON TABLE public.material_process_compatibility TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.material_stock_prices TO authenticated;
GRANT ALL ON TABLE public.material_stock_prices TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.material_tracking_history TO authenticated;
GRANT ALL ON TABLE public.material_tracking_history TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.material_type_classes TO authenticated;
GRANT ALL ON TABLE public.material_type_classes TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.materials TO authenticated;
GRANT ALL ON TABLE public.materials TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.mhr_benchmark_rates TO authenticated;
GRANT ALL ON TABLE public.mhr_benchmark_rates TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.mhr_benchmark_rates_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.mhr_benchmark_rates_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.mhr_records TO authenticated;
GRANT ALL ON TABLE public.mhr_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.nomination_evaluation_criteria TO authenticated;
GRANT ALL ON TABLE public.nomination_evaluation_criteria TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.nomination_factor_weights TO authenticated;
GRANT ALL ON TABLE public.nomination_factor_weights TO service_role;

GRANT SELECT ON TABLE public.organization_members TO authenticated;
GRANT ALL ON TABLE public.organization_members TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.organizations TO authenticated;
GRANT ALL ON TABLE public.organizations TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.packaging_logistics_cost_records TO authenticated;
GRANT ALL ON TABLE public.packaging_logistics_cost_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.part_wise_cost_analysis TO authenticated;
GRANT ALL ON TABLE public.part_wise_cost_analysis TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.part_wise_cost_base_data TO authenticated;
GRANT ALL ON TABLE public.part_wise_cost_base_data TO service_role;

GRANT ALL ON TABLE public.platform_admins TO service_role;

GRANT ALL ON TABLE public.price_index_observations TO service_role;

GRANT ALL ON TABLE public.price_indices TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_calculator_mappings TO authenticated;
GRANT ALL ON TABLE public.process_calculator_mappings TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_cost_records TO authenticated;
GRANT ALL ON TABLE public.process_cost_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_material_groups TO authenticated;
GRANT ALL ON TABLE public.process_material_groups TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_planning_specifications TO authenticated;
GRANT ALL ON TABLE public.process_planning_specifications TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_planning_with_bom_details TO authenticated;
GRANT ALL ON TABLE public.process_planning_with_bom_details TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_reference_tables TO authenticated;
GRANT ALL ON TABLE public.process_reference_tables TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_subtasks TO authenticated;
GRANT ALL ON TABLE public.process_subtasks TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_table_rows TO authenticated;
GRANT ALL ON TABLE public.process_table_rows TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_taxonomy TO authenticated;
GRANT ALL ON TABLE public.process_taxonomy TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_taxonomy_aliases TO authenticated;
GRANT ALL ON TABLE public.process_taxonomy_aliases TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.process_taxonomy_operations TO authenticated;
GRANT ALL ON TABLE public.process_taxonomy_operations TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.processes TO authenticated;
GRANT ALL ON TABLE public.processes TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.procured_parts_cost_records TO authenticated;
GRANT ALL ON TABLE public.procured_parts_cost_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.production_entries TO authenticated;
GRANT ALL ON TABLE public.production_entries TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.production_lot_bom_items TO authenticated;
GRANT ALL ON TABLE public.production_lot_bom_items TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.production_lot_materials TO authenticated;
GRANT ALL ON TABLE public.production_lot_materials TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.production_lots TO authenticated;
GRANT ALL ON TABLE public.production_lots TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.production_material_alerts TO authenticated;
GRANT ALL ON TABLE public.production_material_alerts TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.production_monitoring_metrics TO authenticated;
GRANT ALL ON TABLE public.production_monitoring_metrics TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.production_processes TO authenticated;
GRANT ALL ON TABLE public.production_processes TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.project_team_members TO authenticated;
GRANT ALL ON TABLE public.project_team_members TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.projects TO authenticated;
GRANT ALL ON TABLE public.projects TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.quality_approved_items TO authenticated;
GRANT ALL ON TABLE public.quality_approved_items TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.quality_inspection_results TO authenticated;
GRANT ALL ON TABLE public.quality_inspection_results TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.quality_inspections TO authenticated;
GRANT ALL ON TABLE public.quality_inspections TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.quality_non_conformances TO authenticated;
GRANT ALL ON TABLE public.quality_non_conformances TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.quality_plans TO authenticated;
GRANT ALL ON TABLE public.quality_plans TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.raw_material_cost_records TO authenticated;
GRANT ALL ON TABLE public.raw_material_cost_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.raw_material_properties TO authenticated;
GRANT ALL ON TABLE public.raw_material_properties TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.raw_materials TO authenticated;
GRANT ALL ON TABLE public.raw_materials TO service_role;

GRANT ALL ON TABLE public.region_cost_inputs TO service_role;
GRANT SELECT ON TABLE public.region_cost_inputs TO authenticated;

GRANT ALL ON TABLE public.region_labour_rates TO service_role;
GRANT SELECT ON TABLE public.region_labour_rates TO authenticated;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.remarks_and_issues TO authenticated;
GRANT ALL ON TABLE public.remarks_and_issues TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.remarks_comments TO authenticated;
GRANT ALL ON TABLE public.remarks_comments TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.rfq_email_logs TO authenticated;
GRANT ALL ON TABLE public.rfq_email_logs TO service_role;

GRANT ALL ON TABLE public.rfq_email_quota TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.rfq_records TO authenticated;
GRANT ALL ON TABLE public.rfq_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.rfq_responses TO authenticated;
GRANT ALL ON TABLE public.rfq_responses TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.rfq_tracking TO authenticated;
GRANT ALL ON TABLE public.rfq_tracking TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.rfq_tracking_parts TO authenticated;
GRANT ALL ON TABLE public.rfq_tracking_parts TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.rfq_tracking_vendors TO authenticated;
GRANT ALL ON TABLE public.rfq_tracking_vendors TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.rfq_tracking_summary TO authenticated;
GRANT ALL ON TABLE public.rfq_tracking_summary TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_handling_time TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_handling_time TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_handling_time_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_handling_time_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_inspection_time TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_inspection_time TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_inspection_time_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_inspection_time_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_laser_cut TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_laser_cut TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_laser_cut_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_laser_cut_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_manual_stroke TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_manual_stroke TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_manual_stroke_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_manual_stroke_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_op_setup_time TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_op_setup_time TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_op_setup_time_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_op_setup_time_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_pem_hardware TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_pem_hardware TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_pem_hardware_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_pem_hardware_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_roll_forming TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_roll_forming TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_roll_forming_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_roll_forming_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_sampling_plan TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_sampling_plan TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_sampling_plan_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_sampling_plan_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_stroke_rate TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_stroke_rate TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_stroke_rate_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_stroke_rate_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_tool_setup TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_tool_setup TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_tool_setup_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_tool_setup_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_tooling_component_costs TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_tooling_component_costs TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_tooling_component_costs_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_tooling_component_costs_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_turret_punch TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_turret_punch TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_turret_punch_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_turret_punch_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_waterjet_abrasive_rate TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_waterjet_abrasive_rate TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_waterjet_abrasive_rate_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_waterjet_abrasive_rate_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_lookup_waterjet_cut TO authenticated;
GRANT ALL ON TABLE public.sm_lookup_waterjet_cut TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_lookup_waterjet_cut_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_lookup_waterjet_cut_id_seq TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_material_usage_reference TO authenticated;
GRANT ALL ON TABLE public.sm_material_usage_reference TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sm_reference_data TO authenticated;
GRANT ALL ON TABLE public.sm_reference_data TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.sm_reference_data_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.sm_reference_data_id_seq TO service_role;

GRANT ALL ON TABLE public.subtask_bom_requirements TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.subtask_bom_requirements TO authenticated;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_capability_benchmarks TO authenticated;
GRANT ALL ON TABLE public.supplier_capability_benchmarks TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_activities TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_activities TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_group_bom_items TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_group_bom_items TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_group_processes TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_group_processes TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_groups TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_groups TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_records TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_rfq_line_items TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_rfq_line_items TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_rfq_responses TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_rfq_responses TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_snapshots TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_snapshots TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_summary TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_summary TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_evaluation_vendor_selections TO authenticated;
GRANT ALL ON TABLE public.supplier_evaluation_vendor_selections TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_kpi_benchmarks TO authenticated;
GRANT ALL ON TABLE public.supplier_kpi_benchmarks TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_nomination_bom_part_vendors TO authenticated;
GRANT ALL ON TABLE public.supplier_nomination_bom_part_vendors TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_nomination_bom_parts TO authenticated;
GRANT ALL ON TABLE public.supplier_nomination_bom_parts TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_nomination_evaluations TO authenticated;
GRANT ALL ON TABLE public.supplier_nomination_evaluations TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_performance_records TO authenticated;
GRANT ALL ON TABLE public.supplier_performance_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.supplier_ranking_calculations TO authenticated;
GRANT ALL ON TABLE public.supplier_ranking_calculations TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.sustainability_factors TO authenticated;
GRANT ALL ON TABLE public.sustainability_factors TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.tooling_cost_records TO authenticated;
GRANT ALL ON TABLE public.tooling_cost_records TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.user_profiles TO authenticated;
GRANT ALL ON TABLE public.user_profiles TO service_role;

GRANT ALL ON TABLE public.user_session_activity TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vave_bom TO authenticated;
GRANT ALL ON TABLE public.vave_bom TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vave_ideas TO authenticated;
GRANT ALL ON TABLE public.vave_ideas TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vave_projects TO authenticated;
GRANT ALL ON TABLE public.vave_projects TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vave_should_costs TO authenticated;
GRANT ALL ON TABLE public.vave_should_costs TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_contacts TO authenticated;
GRANT ALL ON TABLE public.vendor_contacts TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_equipment TO authenticated;
GRANT ALL ON TABLE public.vendor_equipment TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_evaluation_scores TO authenticated;
GRANT ALL ON TABLE public.vendor_evaluation_scores TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_nomination_evaluations TO authenticated;
GRANT ALL ON TABLE public.vendor_nomination_evaluations TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_quote_line_items TO authenticated;
GRANT ALL ON TABLE public.vendor_quote_line_items TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_quotes TO authenticated;
GRANT ALL ON TABLE public.vendor_quotes TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_ratings TO authenticated;
GRANT ALL ON TABLE public.vendor_ratings TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendors TO authenticated;
GRANT ALL ON TABLE public.vendors TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_rating_aggregates TO authenticated;
GRANT ALL ON TABLE public.vendor_rating_aggregates TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_rating_matrix TO authenticated;
GRANT ALL ON TABLE public.vendor_rating_matrix TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_services TO authenticated;
GRANT ALL ON TABLE public.vendor_services TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.vendor_summary TO authenticated;
GRANT ALL ON TABLE public.vendor_summary TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.workspaces TO authenticated;
GRANT ALL ON TABLE public.workspaces TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,USAGE ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES REVOKE ALL ON FUNCTIONS FROM PUBLIC;



CREATE TABLE public.costing_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key text NOT NULL,
    value numeric NOT NULL,
    description text,
    updated_at timestamp with time zone DEFAULT now()
);

ALTER TABLE ONLY public.costing_settings
    ADD CONSTRAINT costing_settings_key_key UNIQUE (key);

ALTER TABLE ONLY public.costing_settings
    ADD CONSTRAINT costing_settings_pkey PRIMARY KEY (id);

ALTER TABLE public.costing_settings ENABLE ROW LEVEL SECURITY;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.costing_settings TO authenticated;
GRANT ALL ON TABLE public.costing_settings TO service_role;

