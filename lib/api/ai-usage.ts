import { apiClient } from '@/lib/api/client';

export type AiFeature = 'copilot' | 'drawing_reading' | 'vave' | 'other';

export interface AiUsageTotals {
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface AiUsage {
  day: string;
  resetsAt: string;
  organization: AiUsageTotals & { dailyLimit: number };
  user: AiUsageTotals & { tokensEverywhere: number; dailyLimit: number };
  features: (AiUsageTotals & { feature: AiFeature })[];
  history: { date: string; tokens: number; calls: number }[];
}

export interface AiAccountModel {
  model: string;
  tokens: number;
  requests: number;
  spendUsd: number;
}
export type AiAccount =
  | { configured: false }
  | {
      configured: true;
      asOf: string | null;
      month: {
        startsAt: string;
        resetsAt: string;
        spendUsd: number;
        limitUsd: number | null;
        budgetUsd: number | null;
      };
      week: {
        startsAt: string;
        tokens: number;
        uncachedInputTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
        outputTokens: number;
        requests: number;
        spendUsd: number;
        models: AiAccountModel[];
      };
    };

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

export const aiUsageApi = {
  get: () => apiClient.get<AiUsage>('/ai-usage-totals'),
  calls: (limit: number) =>
    apiClient.get<AiCall[]>(`/ai-usage-calls?limit=${limit}`, { retry: false }),
  account: () => apiClient.get<AiAccount>('/ai-account-totals', { retry: false }),
  project: (projectId: string) =>
    apiClient.get<ProjectAiSpend>(`/ai-usage-projects/${projectId}`, { retry: false }),
  linkChat: (chatId: string, bomId: string) =>
    apiClient.put<{ linkedCalls: number }>(
      `/ai-usage-chats/${chatId}`,
      { bomId },
      { retry: false },
    ),
};
