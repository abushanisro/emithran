import type { AiCall, AiFeature, AiSpend, AiUsage } from '@/lib/api/ai-usage';

export const AI_FEATURE_LABEL: Record<AiFeature, string> = {
  copilot: 'Manufacturing Copilot',
  drawing_reading: 'Drawing reading and Ask',
  vave: 'VAVE and benchmark analysis',
  other: 'Other',
};

export function tokenCount(tokens: number): string {
  return Math.round(tokens).toLocaleString('en-US');
}

export function tokenShort(tokens: number): string {
  const n = Math.round(tokens);
  for (const [size, unit] of [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ] as const) {
    if (n >= size) {
      const scaled = n / size;
      const text =
        scaled >= 100
          ? Math.floor(scaled).toString()
          : (Math.floor(scaled * 10) / 10).toString();
      return `${text}${unit}`;
    }
  }
  return n.toString();
}

export function shareUsed(used: number, limit: number): number {
  if (!(limit > 0)) return used > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, (used / limit) * 100));
}

export function shareLabel(share: number): string {
  if (share <= 0) return '0%';
  if (share < 0.1) return '<0.1%';
  return share < 10 ? `${share.toFixed(1)}%` : `${Math.round(share)}%`;
}

export type UsageLevel = 'ok' | 'high' | 'critical';

export function usageLevel(share: number): UsageLevel {
  return share > 85 ? 'critical' : share > 65 ? 'high' : 'ok';
}

export function resetsIn(resetsAt: string, now: Date): string {
  const minutes = Math.ceil((Date.parse(resetsAt) - now.getTime()) / 60_000);
  if (!(minutes > 0)) return 'now';
  const h = Math.floor(minutes / 60),
    m = minutes % 60;
  return h === 0 ? `in ${m} min` : m === 0 ? `in ${h} h` : `in ${h} h ${m} min`;
}

export function featureRows(
  usage: AiUsage,
): { feature: AiFeature; label: string; tokens: number; calls: number; share: number }[] {
  return usage.features
    .filter((f) => f.feature !== 'other' || f.tokens > 0 || f.calls > 0)
    .map((f) => ({
      feature: f.feature,
      label: AI_FEATURE_LABEL[f.feature],
      tokens: f.tokens,
      calls: f.calls,
      share: shareUsed(f.tokens, usage.organization.tokens),
    }));
}

export function historyTotals(usage: AiUsage): { tokens: number; calls: number } {
  return usage.history.reduce(
    (sum, d) => ({ tokens: sum.tokens + d.tokens, calls: sum.calls + d.calls }),
    { tokens: 0, calls: 0 },
  );
}

export function usd(amount: number): string {
  if (amount > 0 && amount < 0.005) return '<$0.01';
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function usdLimit(amount: number): string {
  return Number.isInteger(amount) ? `$${amount.toLocaleString('en-US')}` : usd(amount);
}

export function wholePercent(share: number): string {
  if (share <= 0) return '0%';
  return share < 1 ? '<1%' : `${Math.floor(share)}%`;
}

export function resetDay(resetsAt: string): string {
  return new Date(resetsAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function cacheReadShare(week: {
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}): number | null {
  const input = week.uncachedInputTokens + week.cacheReadTokens + week.cacheWriteTokens;
  return input > 0 ? (week.cacheReadTokens / input) * 100 : null;
}

export function modelName(model: string): string {
  const parts = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model);
  if (!parts) return model;
  const [, family = '', major = '', minor] = parts;
  return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ''}`;
}

export function completeTo(asOf: string | null, now: Date): string | null {
  if (!asOf) return null;
  const at = new Date(asOf);
  if (Number.isNaN(at.getTime())) return null;
  const time = `${at.toISOString().slice(11, 16)} UTC`;
  return at.toISOString().slice(0, 10) === now.toISOString().slice(0, 10)
    ? `${time} today`
    : `${time}, ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
}

export function spendWords(
  spend: Pick<AiSpend, 'calls' | 'tokens' | 'costUsd'> | null | undefined,
): string {
  if (!spend || spend.calls === 0) return 'none';
  return `${usd(spend.costUsd)} · ${tokenShort(spend.tokens)} tokens`;
}

export function spendDetail(what: string, spend: AiSpend | null | undefined): string {
  if (!spend || spend.calls === 0) return `${what}: no AI call.`;
  const kinds = [
    `${tokenCount(spend.uncachedInputTokens)} new input`,
    `${tokenCount(spend.cacheReadTokens)} read from the cache`,
    `${tokenCount(spend.cacheWriteTokens)} written to the cache`,
    `${tokenCount(spend.outputTokens)} output`,
  ].join(', ');
  const price =
    spend.costUsd > 0 && spend.costUsd < 0.01
      ? `$${spend.costUsd.toFixed(4)}`
      : usd(spend.costUsd);
  return `${what}: ${tokenCount(spend.calls)} AI ${spend.calls === 1 ? 'call' : 'calls'}, ${tokenCount(spend.tokens)} tokens (${kinds}), ${price}.`;
}

export function madeBeforeCount(madeAt: string, countedSince: string | null): boolean {
  if (countedSince === null) return false;
  const made = Date.parse(madeAt),
    counted = Date.parse(countedSince);
  return Number.isFinite(made) && Number.isFinite(counted) && made < counted;
}

export function budgetNote(budgetUsd: number | null): string | null {
  return budgetUsd !== null && budgetUsd > 0
    ? `AI pauses at ${usdLimit(budgetUsd)}`
    : null;
}

const USE_CASE_WORDS: Record<string, string> = {
  copilot_studio: 'Chat beside a part',
  drawing_extraction: 'Reading a drawing',
  drawing_plan: 'Planning in the chat',
  drawing_title: 'Naming the chat',
  drawing_pick: 'Suggesting options',
  drawing_question: 'Answering a question',
  drawing_brief: 'Reading the prompt',
  drawing_processes: 'Reasoning the processes',
};

export function callWhat(call: Pick<AiCall, 'useCase' | 'feature'>): string {
  const name = call.useCase ?? call.feature;
  const said = name.replace(/_/g, ' ').trim();
  return (
    USE_CASE_WORDS[name] ??
    (said === '' ? 'AI call' : `${said.charAt(0).toUpperCase()}${said.slice(1)}`)
  );
}

export function callUsd(amount: number): string {
  if (!(amount > 0)) return '$0';
  return amount < 1 ? `$${amount.toFixed(4)}` : usd(amount);
}

export function callDetail(
  call: Pick<
    AiCall,
    'uncachedInputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'outputTokens'
  >,
): string {
  return [
    `${tokenCount(call.uncachedInputTokens)} new input`,
    `${tokenCount(call.cacheReadTokens)} read from the cache`,
    `${tokenCount(call.cacheWriteTokens)} written to the cache`,
    `${tokenCount(call.outputTokens)} output`,
  ].join(' · ');
}

export function callTime(calledAt: string, now: Date): string {
  const at = new Date(calledAt);
  if (Number.isNaN(at.getTime())) return '';
  const time = at.toLocaleTimeString('en-GB', { hour12: false });
  return at.toDateString() === now.toDateString()
    ? time
    : `${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time.slice(0, 5)}`;
}
