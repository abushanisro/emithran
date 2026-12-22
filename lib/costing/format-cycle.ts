export function formatCycleMin(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min) || min <= 0) return '0.0 min';
  if (min >= 60) {
    const whole = Math.round(min);
    return `${Math.floor(whole / 60).toString()} h ${String(whole % 60).padStart(2, '0')} min`;
  }
  if (min >= 1) return `${min.toFixed(1)} min`;
  const sec = min * 60;
  if (sec >= 0.1) return `${sec.toFixed(1)} s`;
  return `${sec.toLocaleString('en-US', { maximumSignificantDigits: 2, useGrouping: false })} s`;
}

export function formatCycleSec(sec: number): string {
  if (Number.isFinite(sec) && cycleUnitFor(sec) !== 's') return formatDuration(sec);
  if (sec >= 1 || sec <= 0) return `${sec.toFixed(0)} sec`;
  return `${sec.toLocaleString('en-US', { maximumSignificantDigits: 2, useGrouping: false })} sec`;
}

export function storableCycleSec(sec: number): number {
  return Math.round(sec * 10000) / 10000;
}

export function formatStoredCycleSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0 sec';
  if (cycleUnitFor(sec) !== 's') return formatDuration(sec);
  return `${storableCycleSec(sec).toLocaleString('en-US', { maximumFractionDigits: 4, useGrouping: false })} sec`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const shown = (value: number, digits: number) =>
    value.toLocaleString('en-US', { maximumFractionDigits: digits });
  if (Math.round(seconds * 10) / 10 < 60) return `${shown(seconds, 1)} s`;
  const min = seconds / 60;
  if (Math.round(min * 10) / 10 < 60) return `${shown(min, 1)} min`;
  return `${shown(seconds / 3600, 2)} h`;
}

export type CycleUnit = 's' | 'min' | 'h';
export const CYCLE_UNIT_SECONDS: Readonly<Record<CycleUnit, number>> = {
  s: 1,
  min: 60,
  h: 3600,
};
export function cycleUnitFor(seconds: number): CycleUnit {
  if (!Number.isFinite(seconds) || seconds <= 0 || Math.round(seconds * 10) / 10 < 60)
    return 's';
  return Math.round((seconds / 60) * 10) / 10 < 60 ? 'min' : 'h';
}

export function secondsIn(seconds: number, unit: CycleUnit): string {
  return String(Math.round((seconds / CYCLE_UNIT_SECONDS[unit]) * 10000) / 10000);
}
