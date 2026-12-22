'use client';

import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Coins, Layers, PiggyBank, Target } from '@/components/ui/icons';
import type { CostAnalytics } from '@/lib/api/cost-analytics';
import {
  count,
  ELEMENT_LABEL,
  elementRows,
  money,
  percent,
  plural,
} from '@/lib/dashboard/cost-analytics';
import type { ProjectCostRow, ProjectCostSummary } from '@/lib/dashboard/project-costs';

import { BarList, ELEMENT_COLOUR, Swatch, Tile, type BarRow } from './cost-analytics';

const HEADROOM = 'hsl(var(--success))';
const OVER = 'hsl(var(--destructive))';
const TARGET_MARK = 'hsl(var(--foreground))';

interface Props {
  a: CostAnalytics;
  summary: ProjectCostSummary;
}

const signed = (v: number, currency: string) =>
  `${v >= 0 ? '+' : '−'}${money(Math.abs(v), currency, true)}`;

function SetTarget({ id, label = 'Set target' }: { id: string; label?: string }) {
  return (
    <Button asChild variant="outline" size="sm" className="h-7 px-2.5 text-xs">
      <Link href={`/projects/${id}`}>
        <Target className="mr-1.5 h-3.5 w-3.5" />
        {label}
      </Link>
    </Button>
  );
}

function Headline({ a, summary: s }: Props) {
  const m = (v: number | null) => money(v, a.currency, true);
  const coverage = `${count(a.coverage.costed)} of ${plural(a.coverage.parts, 'part')} costed`;
  return (
    <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 xl:grid-cols-4">
      <Tile
        icon={Coins}
        label="Should-cost, one set"
        value={m(s.shouldCost)}
        note={coverage}
      />
      <Tile
        icon={Layers}
        label="Should-cost a year"
        value={a.coverage.withAnnualVolume > 0 ? m(s.annualSpend) : '—'}
        note={
          a.coverage.withAnnualVolume > 0
            ? 'unit should-cost × annual volume'
            : 'no annual volumes entered'
        }
      />
      <Tile
        icon={Target}
        label="Target BOM cost"
        value={s.target != null ? m(s.target) : 'Not set'}
        tone={s.target != null ? undefined : 'muted'}
        note={
          s.target != null
            ? `${plural(s.targeted, 'project')} with a target${s.withoutTarget > 0 ? `, ${count(s.withoutTarget)} without` : ''}`
            : 'set a target on a project to track the gap'
        }
      />
      <Tile
        icon={PiggyBank}
        label="Gap to target"
        tone={s.gap == null ? 'muted' : s.gap >= 0 ? 'success' : 'destructive'}
        value={s.gap == null ? '—' : signed(s.gap, a.currency)}
        note={
          s.gap == null
            ? 'target less should-cost, once a target is set'
            : `${percent(s.gapShare == null ? null : Math.abs(s.gapShare), 1)} ${s.gap >= 0 ? 'under' : 'over'} target${s.overTarget > 0 ? ` · ${plural(s.overTarget, 'project')} over` : ''}`
        }
      />
    </div>
  );
}

function ProjectRow({
  r,
  scale,
  a,
  keys,
}: {
  r: ProjectCostRow;
  scale: number;
  a: CostAnalytics;
  keys: ReturnType<typeof elementRows>;
}) {
  const m = (v: number) => money(v, a.currency, true);
  const exact = (v: number) => money(v, a.currency);
  const width = scale > 0 ? (r.unitCost / scale) * 100 : 0;
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Link
          href={`/projects/${r.id}`}
          className="min-w-0 break-words font-medium text-foreground hover:underline"
        >
          {r.name}
        </Link>
        <div className="flex shrink-0 items-center gap-3 text-sm tabular-nums">
          <span className="font-semibold" title={exact(r.unitCost)}>
            {m(r.unitCost)}
          </span>
          {r.target != null ? (
            <span className="text-muted-foreground">target {m(r.target)}</span>
          ) : r.targetState === 'unconverted' ? (
            <span className="text-muted-foreground">
              target in {r.targetCurrency}, no rate on file
            </span>
          ) : (
            <SetTarget id={r.id} />
          )}
          {r.gap != null && (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.gap >= 0 ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive'}`}
            >
              {signed(r.gap, a.currency)} ·{' '}
              {percent(r.gapShare == null ? null : Math.abs(r.gapShare), 1)}{' '}
              {r.gap >= 0 ? 'under' : 'over'}
            </span>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {count(r.costed)} of {plural(r.parts, 'part')} costed ·{' '}
        {plural(r.boms.length, 'BOM')}
        {r.annualSpend > 0 && ` · ${m(r.annualSpend)} a year`}
      </p>
      <div
        className="relative mt-2 h-3 w-full rounded bg-muted"
        title={keys
          .map((k) => `${ELEMENT_LABEL[k.key]} ${exact(r.elements[k.key])}`)
          .join(' · ')}
      >
        <div
          className="flex h-3 gap-0.5"
          style={{ width: `${width}%`, minWidth: r.unitCost > 0 ? 2 : 0 }}
        >
          {keys
            .filter((k) => r.elements[k.key] > 0)
            .map((k) => (
              <div
                key={k.key}
                className="h-3 rounded-sm"
                style={{
                  width: `${r.unitCost > 0 ? (r.elements[k.key] / r.unitCost) * 100 : 0}%`,
                  backgroundColor: ELEMENT_COLOUR[k.key],
                }}
              />
            ))}
        </div>
        {r.target != null && scale > 0 && (
          <div
            className="absolute -top-1 h-5 w-0.5 rounded"
            style={{
              left: `calc(${Math.min(100, (r.target / scale) * 100)}% - 1px)`,
              backgroundColor: TARGET_MARK,
            }}
            aria-label={`Target ${exact(r.target)}`}
          />
        )}
      </div>
      {r.boms.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-l-2 border-border pl-3">
          {r.boms.map((b) => (
            <li key={b.id} className="flex items-center gap-3 text-sm">
              <Link
                href={`/projects/${r.id}/bom/${b.id}`}
                className="min-w-0 flex-1 break-words text-muted-foreground hover:text-foreground hover:underline"
              >
                {b.name}
              </Link>
              <div className="hidden h-1.5 w-32 shrink-0 rounded bg-muted sm:block">
                <div
                  className="h-1.5 rounded"
                  style={{
                    width: `${r.unitCost > 0 ? (b.unitCost / r.unitCost) * 100 : 0}%`,
                    backgroundColor: 'hsl(var(--chart-1))',
                    minWidth: b.unitCost > 0 ? 2 : 0,
                  }}
                />
              </div>
              <span
                className="w-20 shrink-0 text-right tabular-nums"
                title={exact(b.unitCost)}
              >
                {m(b.unitCost)}
              </span>
              <span className="hidden w-24 shrink-0 text-right text-xs text-muted-foreground sm:inline">
                {count(b.costed)}/{plural(b.parts, 'part')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function ProjectCostPanel({ a, summary }: Props) {
  const keys = elementRows(a, 'unit');
  const rows = summary.rows;
  const scale = Math.max(0, ...rows.map((r) => Math.max(r.unitCost, r.target ?? 0)));
  return (
    <div className="space-y-6">
      <Headline a={a} summary={summary} />
      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No project has a costed BOM yet. Apply a process route to a part and its cost
          appears here.
        </p>
      ) : (
        <div>
          <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
            {keys.map((k) => (
              <li key={k.key} className="flex items-center gap-2">
                <Swatch colour={ELEMENT_COLOUR[k.key]} />
                {ELEMENT_LABEL[k.key]}
              </li>
            ))}
            {summary.targeted > 0 && (
              <li className="flex items-center gap-2">
                <span
                  className="h-3.5 w-0.5 rounded"
                  style={{ backgroundColor: TARGET_MARK }}
                  aria-hidden="true"
                />
                Target
              </li>
            )}
          </ul>
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <ProjectRow key={r.id} r={r} scale={scale} a={a} keys={keys} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function ProjectSavingsPanel({ a, summary }: Props) {
  const m = (v: number | null) => money(v, a.currency, true);
  const exact = (v: number) => money(v, a.currency);
  const targeted = summary.rows.filter((r) => r.gap != null);
  const untargeted = summary.rows.filter((r) => r.costed > 0 && r.targetState === 'none');
  const gapRows: BarRow[] = targeted.map((r) => ({
    key: r.id,
    name: r.name,
    value: Math.abs(r.gap ?? 0),
    colour: (r.gap ?? 0) >= 0 ? HEADROOM : OVER,
    label: signed(r.gap ?? 0, a.currency),
    detail: `${percent(r.gapShare == null ? null : Math.abs(r.gapShare), 1)} ${(r.gap ?? 0) >= 0 ? 'under' : 'over'}`,
    note: `should-cost ${m(r.unitCost)} against a target of ${m(r.target)}`,
    title: `${r.name}: target ${exact(r.target ?? 0)}, should-cost ${exact(r.unitCost)}`,
  }));
  const sv = a.savings;
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className="rounded-lg border p-5">
        <h3 className="font-semibold">Against project targets</h3>
        <p className="mb-4 text-sm text-muted-foreground">
          Target BOM cost less should-cost: green is headroom, red is over target.
        </p>
        {gapRows.length > 0 ? (
          <BarList rows={gapRows} />
        ) : (
          <p className="text-sm text-muted-foreground">
            No costed project has a target BOM cost yet.
          </p>
        )}
        {untargeted.length > 0 && (
          <div className="mt-5 border-t pt-4">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Costed, no target yet
            </p>
            <ul className="space-y-2">
              {untargeted.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  <span className="min-w-0 break-words">
                    {r.name}{' '}
                    <span className="text-muted-foreground">
                      · should-cost {m(r.unitCost)}
                    </span>
                  </span>
                  <SetTarget id={r.id} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="rounded-lg border p-5">
        <h3 className="font-semibold">Against supplier ask prices</h3>
        <p className="mb-4 text-sm text-muted-foreground">
          Each part's ask price less its should-cost, at its annual volume.
        </p>
        {sv.parts > 0 ? (
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-muted-foreground">Negotiation opportunity a year</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-success">
                {m(sv.opportunityAnnual)}
              </dd>
              <dd className="text-xs text-muted-foreground">
                {plural(sv.partsAboveShouldCost, 'part')} priced above should-cost
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Asked a year</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">
                {m(sv.askAnnual)}
              </dd>
              <dd className="text-xs text-muted-foreground">
                should-cost {m(sv.shouldCostAnnual)} for the same{' '}
                {plural(sv.parts, 'part')}
              </dd>
            </div>
            {sv.partsBelowShouldCost > 0 && (
              <div className="col-span-2 rounded-md bg-destructive/10 p-3 text-xs text-destructive">
                {plural(sv.partsBelowShouldCost, 'part')} asked below should-cost (
                {m(sv.shortfallAnnual)} a year): check the quote's scope or the supplier's
                risk.
              </div>
            )}
          </dl>
        ) : (
          <div className="space-y-3 text-sm text-muted-foreground">
            <p>
              No ask prices entered yet. Enter the price a supplier quotes for a part and
              the opportunity appears here and in the savings charts above.
            </p>
            <Button asChild variant="outline" size="sm">
              <a href="#should-cost-analytics">Enter ask prices</a>
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
