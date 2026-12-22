export interface AiSpendRow {
  bom_id: string | null;
  calls: number | string;
  uncached_input_tokens: number | string;
  cache_read_tokens: number | string;
  cache_write_tokens: number | string;
  output_tokens: number | string;
  cost_usd: number | string;
}

export interface AiSpend {
  calls: number;
  tokens: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ProjectAiSpend {
  projectId: string;
  countedSince: string | null;
  project: AiSpend;
  boms: (AiSpend & { bomId: string })[];
}

export interface AiCallRow {
  id: string;
  called_at: string;
  feature: string | null;
  use_case: string | null;
  model: string | null;
  uncached_input_tokens: number | string;
  cache_read_tokens: number | string;
  cache_write_tokens: number | string;
  output_tokens: number | string;
  cost_usd: number | string;
}

export interface AiCall {
  id: string;
  calledAt: string;
  feature: string;
  useCase: string | null;
  model: string | null;
  tokens: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number;
}

const count = (value: number | string | null | undefined): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const usd = (value: number): number => Math.round(value * 1e8) / 1e8;
const none = (): AiSpend => ({
  calls: 0,
  tokens: 0,
  uncachedInputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  costUsd: 0,
});
function add(to: AiSpend, row: AiSpendRow): void {
  const uncached = count(row.uncached_input_tokens),
    read = count(row.cache_read_tokens),
    written = count(row.cache_write_tokens),
    output = count(row.output_tokens);
  to.calls += count(row.calls);
  to.uncachedInputTokens += uncached;
  to.cacheReadTokens += read;
  to.cacheWriteTokens += written;
  to.outputTokens += output;
  to.tokens += uncached + read + written + output;
  to.costUsd = usd(to.costUsd + count(row.cost_usd));
}

export function projectAiSpend(
  projectId: string,
  rows: readonly AiSpendRow[],
  countedSince: string | null = null,
): ProjectAiSpend {
  const project = none();
  const boms = new Map<string, AiSpend>();
  for (const row of rows) {
    add(project, row);
    if (row.bom_id === null) continue;
    let bom = boms.get(row.bom_id);
    if (!bom) {
      bom = none();
      boms.set(row.bom_id, bom);
    }
    add(bom, row);
  }
  return {
    projectId,
    countedSince:
      countedSince !== null && Number.isFinite(Date.parse(countedSince))
        ? new Date(countedSince).toISOString()
        : null,
    project,
    boms: [...boms]
      .map(([bomId, spend]) => ({ bomId, ...spend }))
      .sort(
        (a, b) =>
          b.costUsd - a.costUsd || b.tokens - a.tokens || a.bomId.localeCompare(b.bomId),
      ),
  };
}

export function aiCalls(rows: readonly AiCallRow[]): AiCall[] {
  return rows.map((row) => {
    const uncached = count(row.uncached_input_tokens),
      read = count(row.cache_read_tokens),
      written = count(row.cache_write_tokens),
      output = count(row.output_tokens);
    return {
      id: row.id,
      calledAt: new Date(row.called_at).toISOString(),
      feature: row.feature ?? 'other',
      useCase: row.use_case,
      model: row.model,
      tokens: uncached + read + written + output,
      uncachedInputTokens: uncached,
      cacheReadTokens: read,
      cacheWriteTokens: written,
      outputTokens: output,
      costUsd: usd(count(row.cost_usd)),
    };
  });
}
