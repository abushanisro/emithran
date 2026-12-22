import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';

import { aiServiceRefusal } from './ai-service-errors';
import { AiAccountService } from './ai-account.service';
import { monthSpentUsd, reportedSince, type ReportedMonth } from './ai-month-budget';
import { aiCallCostUsd, aiCallUsage, aiModelPriced } from './ai-pricing';
import { DatabaseService } from '../database/database.service';

export const AI_MAX_TOKENS = {
  copilot: 4_096,
  copilot_detailed: 8_192,
  copilot_studio: 6_000,
  drawing_extraction: 16_000,
  drawing_sheet_metal: 8_000,
  drawing_sheets: 32_000,
  drawing_question: 10_000,
  drawing_pick: 2_048,
  drawing_processes: 12_000,
  drawing_title: 512,
  drawing_plan: 12_000,
  drawing_brief: 1_024,
  vave_bom_analysis: 6_000,
  vave_cost_analysis: 6_000,
  vave_ideation: 8_000,
  vave_should_cost: 2_000,
} as const;

export type AiUseCase = keyof typeof AI_MAX_TOKENS;

export const AI_FEATURES = ['copilot', 'drawing_reading', 'vave', 'other'] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export function aiFeatureOf(useCase: string): AiFeature {
  if (useCase.startsWith('copilot')) return 'copilot';
  if (useCase.startsWith('vave')) return 'vave';
  if (useCase.startsWith('drawing')) return 'drawing_reading';
  return 'other';
}

export interface AiCaller {
  userId: string;
  organizationId: string;
  accessToken: string;
  spentOn?: AiSubject;
}

export const AI_RUN_KINDS = ['production', 'test'] as const;
export type AiRunKind = (typeof AI_RUN_KINDS)[number];

export interface AiSubject {
  projectId?: string | null;
  bomId?: string | null;
  bomItemId?: string | null;
  chatId?: string | null;
  runKind?: AiRunKind;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOrNull = (value: string | null | undefined): string | null =>
  typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;

export interface AiLimits {
  disabled: boolean;
  sendFiles: boolean;
  userDailyTokens: number;
  orgDailyTokens: number;
  globalDailyTokens: number;
  maxConcurrentPerUser: number;
}

export function aiLimitsFrom(config: ConfigService): AiLimits {
  return {
    disabled: config.get<string>('AI_DISABLED') === 'true',
    sendFiles: config.get<string>('AI_SEND_FILES') !== 'false',
    userDailyTokens: Number(config.get('AI_USER_DAILY_TOKENS')),
    orgDailyTokens: Number(config.get('AI_ORG_DAILY_TOKENS')),
    globalDailyTokens: Number(config.get('AI_GLOBAL_DAILY_TOKENS')),
    maxConcurrentPerUser: Number(config.get('AI_MAX_CONCURRENT_PER_USER')),
  };
}

export type AiBudgetScope = 'user' | 'organization' | 'global' | 'month' | 'concurrency';

const RESETS = 'It resets at 00:00 UTC.';
const BUDGET_MESSAGES: Record<AiBudgetScope, string> = {
  user: `You have used your daily AI allowance. ${RESETS}`,
  organization: `Your organization has used its daily AI allowance. ${RESETS}`,
  global: `The platform's daily AI allowance is used up. ${RESETS}`,
  month:
    "This month's AI budget is used up. It starts again on the 1st of next month at 00:00 UTC.",
  concurrency:
    'You already have the maximum number of AI requests running. Wait for one to finish and try again.',
};

const BUDGET_CODES: Record<AiBudgetScope, string> = {
  user: 'AI_BUDGET_EXHAUSTED',
  organization: 'AI_BUDGET_EXHAUSTED',
  global: 'AI_BUDGET_EXHAUSTED',
  month: 'AI_MONTH_BUDGET_EXHAUSTED',
  concurrency: 'AI_TOO_MANY_REQUESTS',
};

export class AiBudgetExceededException extends HttpException {
  constructor(readonly scope: AiBudgetScope) {
    super(
      { message: BUDGET_MESSAGES[scope], code: BUDGET_CODES[scope], scope },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

type CreateParams = Omit<
  Anthropic.MessageCreateParamsNonStreaming,
  'max_tokens' | 'stream'
>;
type StreamParams = Omit<Anthropic.MessageStreamParams, 'max_tokens' | 'stream'>;

export const AI_FILES_NOT_SENT =
  'This server does not send drawings or pictures to the AI service: its operator has not authorized it.';

interface AnyBlock {
  type: string;
  content?: unknown;
}

function blocksOf(content: Anthropic.MessageParam['content']): readonly AnyBlock[] {
  return typeof content === 'string' ? [] : content;
}

export function carriesFile(messages: readonly Anthropic.MessageParam[]): boolean {
  const isFile = (block: AnyBlock): boolean =>
    block.type === 'image' || block.type === 'document';
  const inToolResult = (block: AnyBlock): boolean =>
    block.type === 'tool_result' &&
    Array.isArray(block.content) &&
    (block.content as readonly AnyBlock[]).some(isFile);
  return messages.some((message) =>
    blocksOf(message.content).some((block) => isFile(block) || inToolResult(block)),
  );
}

interface BudgetState {
  user_tokens: number | string;
  organization_tokens: number | string;
  global_tokens: number | string;
  month_cost_usd: number | string;
  cost_since_usd: number | string | null;
}

@Injectable()
export class AiBudgetService {
  private readonly logger = new Logger(AiBudgetService.name);
  private readonly limits: AiLimits;
  private readonly client: Anthropic | null;
  private readonly running = new Map<string, number>();
  private globalWarnedFor: string | null = null;
  private monthWarnedFor: string | null = null;
  private readonly unpricedWarned = new Set<string>();

  constructor(
    config: ConfigService,
    private readonly database: DatabaseService,
    private readonly account: AiAccountService,
  ) {
    this.limits = aiLimitsFrom(config);
    const apiKey = config.get<string>('ANTHROPIC_API_KEY');
    this.client = apiKey
      ? new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 })
      : null;
    if (this.limits.disabled)
      this.logger.warn('AI_DISABLED=true: every AI call is refused');
    if (!this.limits.sendFiles)
      this.logger.log(
        'AI_SEND_FILES=false: no drawing or picture is sent to the AI service',
      );
  }

  filesMaySend(): boolean {
    return this.limits.sendFiles;
  }

  assertFilesMaySend(messages: readonly Anthropic.MessageParam[]): void {
    if (this.limits.sendFiles || !carriesFile(messages)) return;
    throw new ForbiddenException({
      message: AI_FILES_NOT_SENT,
      code: 'AI_FILES_NOT_AUTHORIZED',
    });
  }

  async open(
    caller: AiCaller,
    useCase: AiUseCase,
    subject: AiSubject = {},
  ): Promise<AiSession> {
    if (this.limits.disabled) {
      throw new ServiceUnavailableException({
        message: 'AI features are switched off by the operator.',
        code: 'AI_DISABLED',
      });
    }
    if (!this.client) {
      throw new ServiceUnavailableException({
        message: 'AI is not configured on this server.',
        code: 'AI_NOT_CONFIGURED',
      });
    }
    const running = this.running.get(caller.userId) ?? 0;
    if (running >= this.limits.maxConcurrentPerUser)
      throw new AiBudgetExceededException('concurrency');
    this.running.set(caller.userId, running + 1);
    try {
      await this.assertWithinBudget(caller);
    } catch (error) {
      this.release(caller.userId);
      throw error;
    }
    return new AiSession(this, this.client, caller, useCase, {
      ...caller.spentOn,
      ...subject,
    });
  }

  dailyLimits(): { userTokens: number; organizationTokens: number } {
    return {
      userTokens: this.limits.userDailyTokens,
      organizationTokens: this.limits.orgDailyTokens,
    };
  }

  release(userId: string): void {
    const running = (this.running.get(userId) ?? 1) - 1;
    if (running > 0) this.running.set(userId, running);
    else this.running.delete(userId);
  }

  async assertWithinBudget(caller: AiCaller, now: Date = new Date()): Promise<void> {
    const read = this.account.latest(now);
    const reported: ReportedMonth | null = read
      ? { startsAt: read.month.startsAt, spendUsd: read.month.spendUsd, asOf: read.asOf }
      : null;
    const { data, error } = await this.database
      .getUserClient(caller.accessToken)
      .rpc('ai_budget_state', {
        p_organization_id: caller.organizationId,
        p_since: reportedSince(reported, now),
      });
    if (error) {
      if (error.code === '42501')
        throw new ForbiddenException('You are not a member of this organization.');
      this.logger.error(`AI usage read failed user=${caller.userId}: ${error.message}`);
      throw new ServiceUnavailableException({
        message: 'AI usage could not be checked. Try again shortly.',
        code: 'AI_USAGE_UNAVAILABLE',
      });
    }
    const row = (Array.isArray(data) ? data[0] : data) as BudgetState | undefined;
    const used = {
      user: Number(row?.user_tokens ?? 0),
      organization: Number(row?.organization_tokens ?? 0),
      global: Number(row?.global_tokens ?? 0),
    };
    this.warnNearGlobalCeiling(used.global);
    if (used.global >= this.limits.globalDailyTokens)
      throw new AiBudgetExceededException('global');
    const budget = this.account.monthBudgetUsd();
    if (budget !== null) {
      const spent = monthSpentUsd({
        now,
        reported,
        ownMonthUsd: Number(row?.month_cost_usd ?? 0),
        ownSinceReportUsd:
          row?.cost_since_usd === null || row?.cost_since_usd === undefined
            ? null
            : Number(row.cost_since_usd),
      });
      this.warnNearMonthBudget(spent, budget, now);
      if (spent >= budget) throw new AiBudgetExceededException('month');
    }
    if (used.organization >= this.limits.orgDailyTokens)
      throw new AiBudgetExceededException('organization');
    if (used.user >= this.limits.userDailyTokens)
      throw new AiBudgetExceededException('user');
  }

  async record(
    caller: AiCaller,
    useCase: AiUseCase,
    model: string,
    usage: Anthropic.Usage,
    subject: AiSubject = {},
  ): Promise<void> {
    const used = aiCallUsage(usage);
    const costUsd = aiCallCostUsd(model, used);
    if (!aiModelPriced(model) && !this.unpricedWarned.has(model)) {
      this.unpricedWarned.add(model);
      this.logger.warn(
        `AI model ${model} has no listed price (common/ai/ai-pricing.ts): its calls are priced at the dearest listed prices until it is added`,
      );
    }
    const input =
      used.uncachedInputTokens +
      used.cacheReadTokens +
      used.cacheWrite5mTokens +
      used.cacheWrite1hTokens;
    const output = used.outputTokens;
    const { error } = await this.database
      .getUserClient(caller.accessToken)
      .rpc('ai_usage_record', {
        p_organization_id: caller.organizationId,
        p_feature: aiFeatureOf(useCase),
        p_use_case: useCase,
        p_model: model,
        p_uncached_input_tokens: used.uncachedInputTokens,
        p_cache_read_tokens: used.cacheReadTokens,
        p_cache_write_tokens: used.cacheWrite5mTokens + used.cacheWrite1hTokens,
        p_output_tokens: output,
        p_web_searches: used.webSearches,
        p_cost_usd: costUsd,
        p_project_id: idOrNull(subject.projectId),
        p_bom_id: idOrNull(subject.bomId),
        p_bom_item_id: idOrNull(subject.bomItemId),
        p_chat_id: idOrNull(subject.chatId),
        p_run_kind: subject.runKind ?? 'production',
      });
    this.logger.log(
      `ai usage user=${caller.userId} org=${caller.organizationId} use=${useCase} model=${model} in=${input} out=${output} usd=${costUsd}`,
    );
    if (error) {
      this.logger.error(
        `AI usage write failed user=${caller.userId} use=${useCase} in=${input} out=${output}: ${error.message}`,
      );
      throw new ServiceUnavailableException({
        message: 'AI usage could not be recorded. Try again shortly.',
        code: 'AI_USAGE_UNAVAILABLE',
      });
    }
  }

  private warnNearGlobalCeiling(globalTokens: number): void {
    const day = new Date().toISOString().slice(0, 10);
    if (
      globalTokens < this.limits.globalDailyTokens * 0.8 ||
      this.globalWarnedFor === day
    )
      return;
    this.globalWarnedFor = day;
    this.logger.warn(
      `AI spend at ${globalTokens} of ${this.limits.globalDailyTokens} tokens today (AI_GLOBAL_DAILY_TOKENS): 80% reached`,
    );
  }

  private warnNearMonthBudget(spentUsd: number, budgetUsd: number, now: Date): void {
    const month = now.toISOString().slice(0, 7);
    if (spentUsd < budgetUsd * 0.8 || this.monthWarnedFor === month) return;
    this.monthWarnedFor = month;
    this.logger.warn(
      `AI spend at $${spentUsd.toFixed(2)} of this month's $${budgetUsd.toFixed(2)} budget: 80% reached`,
    );
  }
}

const CHARS_PER_TOKEN = 3;

export function withEstimatedOutput(
  partial: Anthropic.Usage,
  streamedChars: number,
  maxTokens: number,
): Anthropic.Usage {
  const estimate = Math.min(maxTokens, Math.ceil(streamedChars / CHARS_PER_TOKEN));
  return { ...partial, output_tokens: Math.max(partial.output_tokens ?? 0, estimate) };
}

export class AiSession {
  private closed = false;
  private budgetChecked = true;

  constructor(
    private readonly budget: AiBudgetService,
    private readonly client: Anthropic,
    readonly caller: AiCaller,
    readonly useCase: AiUseCase,
    readonly subject: AiSubject = {},
  ) {}

  get maxTokens(): number {
    return AI_MAX_TOKENS[this.useCase];
  }

  async create(
    params: CreateParams,
    options?: Anthropic.RequestOptions,
  ): Promise<Anthropic.Message> {
    this.budget.assertFilesMaySend(params.messages);
    await this.beforeCall();
    const message = await this.client.messages
      .create({ ...params, max_tokens: this.maxTokens }, options)
      .catch((error: unknown) => {
        throw aiServiceRefusal(error) ?? error;
      });
    await this.budget.record(
      this.caller,
      this.useCase,
      params.model,
      message.usage,
      this.subject,
    );
    return message;
  }

  async stream(
    params: StreamParams,
    onText: (delta: string) => void,
    options?: Anthropic.RequestOptions,
    onThinking?: (delta: string) => void,
  ): Promise<Anthropic.Message> {
    this.budget.assertFilesMaySend(params.messages);
    await this.beforeCall();
    const stream = this.client.messages.stream(
      { ...params, max_tokens: this.maxTokens },
      options,
    );
    let streamedChars = 0;
    stream.on('text', (delta) => {
      streamedChars += delta.length;
      onText(delta);
    });
    stream.on('thinking', (delta) => {
      streamedChars += delta.length;
      onThinking?.(delta);
    });
    let message: Anthropic.Message;
    try {
      message = await stream.finalMessage();
    } catch (error) {
      const partial = stream.currentMessage?.usage;
      if (partial) {
        const usage = withEstimatedOutput(partial, streamedChars, this.maxTokens);
        await this.budget
          .record(this.caller, this.useCase, params.model, usage, this.subject)
          .catch(() => undefined);
      }
      throw aiServiceRefusal(error) ?? error;
    }
    await this.budget.record(
      this.caller,
      this.useCase,
      params.model,
      message.usage,
      this.subject,
    );
    return message;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.budget.release(this.caller.userId);
  }

  private async beforeCall(): Promise<void> {
    if (this.closed) throw new Error('AI session already closed');
    if (this.budgetChecked) {
      this.budgetChecked = false;
      return;
    }
    await this.budget.assertWithinBudget(this.caller);
  }
}
