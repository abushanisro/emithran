import {
  ForbiddenException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';

import { AiAccountService } from './ai-account.service';
import {
  AI_FEATURES,
  AI_MAX_TOKENS,
  AiBudgetExceededException,
  AiBudgetService,
  aiFeatureOf,
  withEstimatedOutput,
  type AiCaller,
  type AiUseCase,
} from './ai-budget.service';
import {
  AI_TEST_LIMITS,
  aiBudget,
  configOf,
  fakeAiDatabase,
  fakeAnthropic,
} from '../../test/support/ai-fakes';
import { fakeClient } from '../../test/support/fake-db-client';
import type { DatabaseService } from '../database/database.service';

const caller: AiCaller = {
  userId: 'user-1',
  organizationId: 'org-1',
  accessToken: 'token',
};
const answer = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] };
const ask = {
  model: 'claude-sonnet-5-5',
  messages: [{ role: 'user' as const, content: 'hi' }],
};
const PROJECT = '11111111-1111-4111-8111-111111111111',
  BOM = '22222222-2222-4222-8222-222222222222',
  ITEM = '33333333-3333-4333-8333-333333333333',
  CHAT = '44444444-4444-4444-8444-444444444444';
const NOTHING = {
  p_project_id: null,
  p_bom_id: null,
  p_bom_item_id: null,
  p_chat_id: null,
  p_run_kind: 'production',
};

async function refusal(promise: Promise<unknown>): Promise<AiBudgetExceededException> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AiBudgetExceededException) return error;
    throw error;
  }
  throw new Error('expected a 429');
}

describe('AiBudgetService', () => {
  describe('files sent to the AI service', () => {
    const NO_FILES = { ...AI_TEST_LIMITS, AI_SEND_FILES: 'false' };
    const picture = {
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: 'image/png' as const, data: 'AAAA' },
    };
    const pdf = {
      type: 'document' as const,
      source: {
        type: 'base64' as const,
        media_type: 'application/pdf' as const,
        data: 'AAAA',
      },
    };
    const withFile = (file: typeof picture | typeof pdf) => ({
      model: 'claude-sonnet-5-5',
      messages: [
        {
          role: 'user' as const,
          content: [file, { type: 'text' as const, text: 'Read this drawing.' }],
        },
      ],
    });

    it.each([
      ['a picture', picture],
      ['a PDF', pdf],
    ] as const)(
      'a call that carries %s is refused where files are not sent, and the model is not called',
      async (_what, file) => {
        const db = fakeAiDatabase();
        const model = fakeAnthropic([answer]);
        const session = await aiBudget(db.database, model.client, NO_FILES).open(
          caller,
          'drawing_extraction',
        );
        const refused = session.create(withFile(file));
        await expect(refused).rejects.toThrow(ForbiddenException);
        await expect(refused).rejects.toThrow(
          'does not send drawings or pictures to the AI service',
        );
        await expect(refused).rejects.toMatchObject({
          response: { code: 'AI_FILES_NOT_AUTHORIZED' },
        });
        expect(model.requests).toHaveLength(0);
        expect(db.rpcCalls.filter((call) => call.fn === 'ai_usage_record')).toHaveLength(
          0,
        );
      },
    );

    it('a streamed call that carries a file is refused the same way', async () => {
      const model = fakeAnthropic([answer]);
      const session = await aiBudget(
        fakeAiDatabase().database,
        model.client,
        NO_FILES,
      ).open(caller, 'copilot');
      await expect(
        session.stream(withFile(picture), () => undefined),
      ).rejects.toMatchObject({ response: { code: 'AI_FILES_NOT_AUTHORIZED' } });
      expect(model.requests).toHaveLength(0);
    });

    it('a file inside a tool result is a file too', async () => {
      const model = fakeAnthropic([answer]);
      const session = await aiBudget(
        fakeAiDatabase().database,
        model.client,
        NO_FILES,
      ).open(caller, 'copilot');
      const turn = {
        model: 'claude-sonnet-5-5',
        messages: [
          {
            role: 'user' as const,
            content: [
              { type: 'tool_result' as const, tool_use_id: 't1', content: [picture] },
            ],
          },
        ],
      };
      await expect(session.create(turn)).rejects.toMatchObject({
        response: { code: 'AI_FILES_NOT_AUTHORIZED' },
      });
      expect(model.requests).toHaveLength(0);
    });

    it('text alone still goes to the model where files are not sent', async () => {
      const model = fakeAnthropic([answer]);
      const ai = aiBudget(fakeAiDatabase().database, model.client, NO_FILES);
      expect(ai.filesMaySend()).toBe(false);
      const session = await ai.open(caller, 'copilot');
      await expect(session.create(ask)).resolves.toMatchObject({
        stop_reason: 'end_turn',
      });
      expect(model.requests).toHaveLength(1);
    });

    it('with the setting unset or true a file is sent, as before', async () => {
      const model = fakeAnthropic([answer, answer]);
      for (const limits of [
        AI_TEST_LIMITS,
        { ...AI_TEST_LIMITS, AI_SEND_FILES: 'true' },
      ]) {
        const ai = aiBudget(fakeAiDatabase().database, model.client, limits);
        expect(ai.filesMaySend()).toBe(true);
        await (await ai.open(caller, 'drawing_extraction')).create(withFile(pdf));
      }
      expect(model.requests).toHaveLength(2);
    });
  });

  it('refuses every call with 503 when the kill switch is on, without calling the model', async () => {
    const db = fakeAiDatabase();
    const model = fakeAnthropic([answer]);
    const ai = aiBudget(db.database, model.client, {
      ...AI_TEST_LIMITS,
      AI_DISABLED: 'true',
    });
    await expect(ai.open(caller, 'copilot')).rejects.toThrow(ServiceUnavailableException);
    expect(model.requests).toHaveLength(0);
    expect(db.rpcCalls).toHaveLength(0);
  });

  it('refuses with 503 when no API key is configured', async () => {
    const settings = configOf({ ...AI_TEST_LIMITS, ANTHROPIC_API_KEY: '' });
    const ai = new AiBudgetService(
      settings,
      fakeAiDatabase().database,
      new AiAccountService(settings),
    );
    await expect(ai.open(caller, 'copilot')).rejects.toThrow(ServiceUnavailableException);
  });

  it.each([
    ['user', { user_tokens: 1_000, organization_tokens: 1_000, global_tokens: 1_000 }],
    [
      'organization',
      { user_tokens: 0, organization_tokens: 5_000, global_tokens: 5_000 },
    ],
    ['global', { user_tokens: 0, organization_tokens: 0, global_tokens: 10_000 }],
  ] as const)('refuses with 429 once the %s budget is spent', async (scope, today) => {
    const model = fakeAnthropic([answer]);
    const ai = aiBudget(fakeAiDatabase(undefined, { ...today }).database, model.client);
    const error = await refusal(ai.open(caller, 'vave_ideation'));
    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error.getResponse()).toMatchObject({
      code: 'AI_BUDGET_EXHAUSTED',
      scope,
      message: expect.stringMatching(/00:00 UTC/),
    });
    expect(model.requests).toHaveLength(0);
  });

  it('allows a user only AI_MAX_CONCURRENT_PER_USER requests at once, and frees a slot on close or refusal', async () => {
    const db = fakeAiDatabase();
    const ai = aiBudget(db.database, fakeAnthropic([answer]).client);
    const first = await ai.open(caller, 'copilot');
    await ai.open(caller, 'copilot');
    expect((await refusal(ai.open(caller, 'copilot'))).getResponse()).toMatchObject({
      code: 'AI_TOO_MANY_REQUESTS',
    });
    await ai.open({ ...caller, userId: 'user-2' }, 'copilot');
    first.close();
    first.close();
    const third = await ai.open(caller, 'copilot');
    expect(third).toBeDefined();
    await expect(ai.open(caller, 'copilot')).rejects.toThrow(AiBudgetExceededException);

    db.today.user_tokens = 1_000;
    const ai2 = aiBudget(db.database, fakeAnthropic([answer]).client);
    for (let i = 0; i < 3; i++)
      await expect(ai2.open(caller, 'copilot')).rejects.toMatchObject({ scope: 'user' });
    db.today.user_tokens = 0;
    await ai2.open(caller, 'copilot');
    await ai2.open(caller, 'copilot');
  });

  it('sets max_tokens per use, records the real usage with its price, and re-checks before every further call', async () => {
    const db = fakeAiDatabase();
    const model = fakeAnthropic([
      {
        ...answer,
        usage: {
          input_tokens: 100,
          output_tokens: 40,
          cache_read_input_tokens: 7,
          cache_creation_input_tokens: 3,
        },
      },
    ]);
    const ai = aiBudget(db.database, model.client);
    const session = await ai.open(caller, 'vave_should_cost');
    await session.create({ ...ask, max_tokens: 64_000 } as never);
    expect(model.requests[0].max_tokens).toBe(AI_MAX_TOKENS.vave_should_cost);
    expect(db.rpcCalls).toEqual([
      { fn: 'ai_budget_state', args: { p_organization_id: 'org-1', p_since: null } },
      {
        fn: 'ai_usage_record',
        args: {
          p_organization_id: 'org-1',
          p_feature: 'vave',
          p_use_case: 'vave_should_cost',
          p_model: 'claude-sonnet-5-5',
          p_uncached_input_tokens: 100,
          p_cache_read_tokens: 7,
          p_cache_write_tokens: 3,
          p_output_tokens: 40,
          p_web_searches: 0,
          p_cost_usd: 0.0006082,
          ...NOTHING,
        },
      },
    ]);

    db.today.user_tokens = 1_000;
    await expect(session.create(ask)).rejects.toMatchObject({ scope: 'user' });
    expect(model.requests).toHaveLength(1);
    session.close();
  });

  it('records the usage of a stream that fails midway', async () => {
    const db = fakeAiDatabase();
    const failing = {
      messages: {
        stream: () => ({
          on: () => undefined,
          currentMessage: {
            usage: {
              input_tokens: 50,
              output_tokens: 20,
              cache_read_input_tokens: null,
              cache_creation_input_tokens: null,
            },
          },
          finalMessage: async () => {
            throw new Error('connection reset');
          },
        }),
      },
    };
    const session = await aiBudget(db.database, failing).open(caller, 'copilot');
    await expect(session.stream(ask, () => undefined)).rejects.toThrow(
      'connection reset',
    );
    expect(db.rpcCalls.at(-1)).toMatchObject({
      fn: 'ai_usage_record',
      args: {
        p_organization_id: 'org-1',
        p_feature: 'copilot',
        p_model: 'claude-sonnet-5-5',
        p_uncached_input_tokens: 50,
        p_output_tokens: 20,
        p_cost_usd: 0.0003,
      },
    });
  });

  it('counts the output already streamed when the client closes the stream before the final usage arrives', async () => {
    const db = fakeAiDatabase();
    const handlers: Record<string, (delta: string) => void> = {};
    const aborted = {
      messages: {
        stream: () => ({
          on: (event: string, handler: (delta: string) => void) => {
            handlers[event] = handler;
          },
          currentMessage: {
            usage: {
              input_tokens: 50,
              output_tokens: 1,
              cache_read_input_tokens: null,
              cache_creation_input_tokens: null,
            },
          },
          finalMessage: async () => {
            handlers.text('x'.repeat(3_000));
            handlers.thinking('y'.repeat(300));
            throw new Error('aborted');
          },
        }),
      },
    };
    const session = await aiBudget(db.database, aborted).open(caller, 'copilot');
    await expect(session.stream(ask, () => undefined)).rejects.toThrow('aborted');
    expect(db.rpcCalls.at(-1)).toMatchObject({
      fn: 'ai_usage_record',
      args: { p_uncached_input_tokens: 50, p_output_tokens: 1_100 },
    });
  });

  it('never estimates more output than max_tokens', () => {
    const usage = {
      input_tokens: 5,
      output_tokens: 1,
      cache_read_input_tokens: null,
      cache_creation_input_tokens: null,
    } as never;
    expect(withEstimatedOutput(usage, 1_000_000, 8_192).output_tokens).toBe(8_192);
    expect(
      withEstimatedOutput(
        { ...(usage as object), output_tokens: 400 } as never,
        30,
        8_192,
      ).output_tokens,
    ).toBe(400);
  });

  it('fails the request when usage cannot be recorded, and maps "not a member" to 403', async () => {
    const recordFails = fakeClient(
      () => ({ data: null, error: null }),
      (fn) =>
        fn === 'ai_usage_record'
          ? { data: null, error: { message: 'down' } }
          : {
              data: [{ user_tokens: 0, organization_tokens: 0, global_tokens: 0 }],
              error: null,
            },
    );
    const ai = aiBudget(
      { getUserClient: () => recordFails.client } as unknown as DatabaseService,
      fakeAnthropic([answer]).client,
    );
    const session = await ai.open(caller, 'copilot');
    await expect(session.create(ask)).rejects.toThrow(ServiceUnavailableException);

    const notMember = fakeClient(
      () => ({ data: null, error: null }),
      () => ({ data: null, error: { message: 'not a member', code: '42501' } }),
    );
    const ai2 = aiBudget(
      { getUserClient: () => notMember.client } as unknown as DatabaseService,
      fakeAnthropic([answer]).client,
    );
    await expect(ai2.open(caller, 'copilot')).rejects.toThrow(ForbiddenException);
  });
});

describe('what a call is spent on', () => {
  const recorded = (db: ReturnType<typeof fakeAiDatabase>) =>
    db.rpcCalls
      .filter((call) => call.fn === 'ai_usage_record')
      .map((call) => call.args as Record<string, unknown>);

  it('records the part a request is about, and the chat and BOM a request of the New page names', async () => {
    const db = fakeAiDatabase();
    const ai = aiBudget(db.database, fakeAnthropic([answer]).client);
    const beside = await ai.open(caller, 'copilot_studio', { bomItemId: ITEM });
    await beside.create(ask);
    beside.close();
    const intake = await ai.open(
      { ...caller, spentOn: { chatId: CHAT, bomId: BOM } },
      'drawing_pick',
    );
    await intake.create(ask);
    intake.close();
    expect(recorded(db)).toMatchObject([
      {
        p_use_case: 'copilot_studio',
        p_project_id: null,
        p_bom_id: null,
        p_bom_item_id: ITEM,
        p_chat_id: null,
      },
      {
        p_use_case: 'drawing_pick',
        p_project_id: null,
        p_bom_id: BOM,
        p_bom_item_id: null,
        p_chat_id: CHAT,
      },
    ]);
  });

  it('records a test run as a test, apart from production', async () => {
    const db = fakeAiDatabase();
    const ai = aiBudget(db.database, fakeAnthropic([answer]).client);
    const session = await ai.open(
      { ...caller, spentOn: { bomId: BOM, runKind: 'test' } },
      'drawing_sheet_metal',
    );
    await session.create(ask);
    expect(recorded(db)).toMatchObject([
      { p_use_case: 'drawing_sheet_metal', p_bom_id: BOM, p_run_kind: 'test' },
    ]);
  });

  it('leaves out what is no id, and still records the call: it has been paid for', async () => {
    const db = fakeAiDatabase();
    const ai = aiBudget(db.database, fakeAnthropic([answer]).client);
    const session = await ai.open(
      { ...caller, spentOn: { chatId: 'not-an-id', bomId: "'; drop table boms; --" } },
      'drawing_title',
      { projectId: PROJECT.toUpperCase() },
    );
    await session.create(ask);
    expect(recorded(db)).toMatchObject([
      { p_project_id: PROJECT, p_bom_id: null, p_bom_item_id: null, p_chat_id: null },
    ]);
  });

  it('prices a model that is not listed at the dearest listed prices, never as free', async () => {
    const db = fakeAiDatabase();
    const session = await aiBudget(
      db.database,
      fakeAnthropic([{ ...answer, usage: { input_tokens: 1_000_000, output_tokens: 0 } }])
        .client,
    ).open(caller, 'copilot');
    await session.create({ ...ask, model: 'claude-someday-9' });
    expect(recorded(db)).toMatchObject([{ p_model: 'claude-someday-9', p_cost_usd: 8 }]);
  });
});

describe('the monthly budget', () => {
  const NOW = new Date('2026-11-30T12:00:00Z');
  function read(
    spendUsd: number,
    asOf: string | null,
    settings: Record<string, unknown> = {},
  ): AiAccountService {
    const account = new AiAccountService(
      configOf({ ANTHROPIC_MONTHLY_SPEND_LIMIT_USD: 20, ...settings }),
    );
    const month = {
      startsAt: '2026-11-01T00:00:00.000Z',
      resetsAt: '2026-12-01T00:00:00.000Z',
      spendUsd,
      limitUsd: 20,
      budgetUsd: account.monthBudgetUsd(),
    };
    Object.assign(account as unknown as { client: unknown; kept: unknown }, {
      client: {},
      kept: { until: Number.MAX_SAFE_INTEGER, totals: { asOf, month, week: {} } },
    });
    return account;
  }
  const quiet = { user_tokens: 0, organization_tokens: 0, global_tokens: 0 };

  it('is nine tenths of the account limit, and stops calls once the deployment itself has spent it', async () => {
    const settings = { ...AI_TEST_LIMITS, ANTHROPIC_MONTHLY_SPEND_LIMIT_USD: 20 };
    const db = fakeAiDatabase(undefined, { ...quiet, month_cost_usd: 17.99 });
    const model = fakeAnthropic([answer]);
    const ai = aiBudget(db.database, model.client, settings);
    (await ai.open(caller, 'copilot')).close();

    db.today.month_cost_usd = 18;
    const error = await refusal(ai.open(caller, 'copilot'));
    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error.getResponse()).toMatchObject({
      code: 'AI_MONTH_BUDGET_EXHAUSTED',
      scope: 'month',
      message: expect.stringMatching(/1st of next month/) as string,
    });
    expect(model.requests).toHaveLength(0);
    await ai.open(caller, 'copilot').catch(() => undefined);
    db.today.month_cost_usd = 0;
    (await ai.open(caller, 'copilot')).close();
  });

  it("counts what the account's other keys spent: Anthropic's figure, plus this deployment's calls since that figure was complete", async () => {
    const db = fakeAiDatabase(undefined, {
      ...quiet,
      month_cost_usd: 4,
      cost_since_usd: 2.5,
    });
    const ai = aiBudget(
      db.database,
      fakeAnthropic([answer]).client,
      AI_TEST_LIMITS,
      read(15, '2026-11-30T10:00:00Z'),
    );
    await ai.assertWithinBudget(caller, NOW);
    expect(db.rpcCalls.at(-1)).toEqual({
      fn: 'ai_budget_state',
      args: { p_organization_id: 'org-1', p_since: '2026-11-30T10:00:00.000Z' },
    });

    db.today.cost_since_usd = 3;
    await expect(ai.assertWithinBudget(caller, NOW)).rejects.toMatchObject({
      scope: 'month',
    });
  });

  it("does not hold last month's figure against this month", async () => {
    const db = fakeAiDatabase(undefined, { ...quiet, month_cost_usd: 1 });
    const ai = aiBudget(
      db.database,
      fakeAnthropic([answer]).client,
      AI_TEST_LIMITS,
      read(19.5, '2026-11-30T23:00:00Z'),
    );
    await ai.assertWithinBudget(caller, new Date('2026-12-01T00:05:00Z'));
    expect(db.rpcCalls.at(-1)).toMatchObject({ args: { p_since: null } });
  });

  it('follows AI_MONTHLY_BUDGET_USD when it is set, and is off when neither it nor a limit is known', async () => {
    const db = fakeAiDatabase(undefined, { ...quiet, month_cost_usd: 5 });
    await expect(
      aiBudget(db.database, fakeAnthropic([answer]).client, {
        ...AI_TEST_LIMITS,
        ANTHROPIC_MONTHLY_SPEND_LIMIT_USD: 20,
        AI_MONTHLY_BUDGET_USD: 5,
      }).open(caller, 'copilot'),
    ).rejects.toMatchObject({ scope: 'month' });
    db.today.month_cost_usd = 1_000_000;
    (
      await aiBudget(db.database, fakeAnthropic([answer]).client).open(caller, 'copilot')
    ).close();
  });
});

describe('aiFeatureOf', () => {
  it('counts every use under one of the features the app shows, and none under "other"', () => {
    const features = (Object.keys(AI_MAX_TOKENS) as AiUseCase[]).map((use) => [
      use,
      aiFeatureOf(use),
    ]);
    expect(Object.fromEntries(features)).toMatchObject({
      copilot: 'copilot',
      drawing_extraction: 'drawing_reading',
      vave_bom_analysis: 'vave',
      vave_cost_analysis: 'vave',
      vave_ideation: 'vave',
      vave_should_cost: 'vave',
    });
    for (const [use, feature] of features)
      expect([
        use,
        AI_FEATURES.includes(feature as never) && feature !== 'other',
      ]).toEqual([use, true]);
  });

  it('counts a use it cannot place under "other"', () => {
    expect(aiFeatureOf('summarise_minutes')).toBe('other');
  });
});
