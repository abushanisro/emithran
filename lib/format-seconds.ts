export function formatSeconds(s: number): string {
  if (!Number.isFinite(s) || s < 0) return '—';
  if (s < 60) return `${(Math.round(s * 10) / 10).toString()} s`;
  const whole = Math.round(s);
  if (whole >= 3600) {
    const minutes = Math.round(whole / 60);
    return `${Math.floor(minutes / 60).toString()} h ${String(minutes % 60).padStart(2, '0')} min`;
  }
  return `${Math.floor(whole / 60).toString()} min ${String(whole % 60).padStart(2, '0')} s`;
}
