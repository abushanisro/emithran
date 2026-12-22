import type { ProcessCalculatorMapping } from '@/lib/api/hooks/useProcessCalculatorMappings';

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

export function hasOperationDetail(
  op: Pick<ProcessCalculatorMapping, 'isActive' | 'operation' | 'taxonomy'>,
): boolean {
  const t = op.taxonomy;
  if (!t) return false;
  const hasContent =
    t.operations.length > 0 || t.aliases.length > 0 || !!t.defaultMachineName;
  if (!hasContent) return false;
  if (op.isActive !== false) return true;
  return !!t.processName && norm(t.processName) === norm(op.operation);
}
