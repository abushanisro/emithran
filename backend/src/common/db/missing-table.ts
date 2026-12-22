const CODES = new Set(['PGRST205', '42P01']);

export function isMissingTable(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    CODES.has(error.code ?? '') ||
    /could not find the table .+ in the schema cache/i.test(error.message ?? '')
  );
}
