export type AnalysisKindStatus =
  'none' | 'running' | 'ready' | 'stale' | 'failed' | 'not_required';
export type MissingAnalysis =
  'cad_features' | 'casting_analysis' | 'cam_programs' | 'applied_cost';

export function blocksApply(missing: readonly MissingAnalysis[]): MissingAnalysis[] {
  return missing.filter((m) => m !== 'cam_programs' && m !== 'applied_cost');
}

export interface AnalysisProgress {
  step: string;
  percent: number | null;
  elapsedSeconds: number;
  remainingSeconds: number | null;
}

export interface AnalysisStatus {
  cad: AnalysisKindStatus;
  drawing: AnalysisKindStatus;
  casting: AnalysisKindStatus;
  cam?: AnalysisKindStatus;
  cost?: AnalysisKindStatus;
  ready: boolean;
  missing: MissingAnalysis[];
  running?: boolean;
  progress?: AnalysisProgress | null;
  failure?: string | null;
  retryable?: boolean;
}

export interface AnalysisRunResult {
  ran: (
    'cad_features' | 'drawing' | 'casting_analysis' | 'cam_programs' | 'applied_cost'
  )[];
  status: AnalysisStatus;
}

export type AnalysisPhase =
  'loading' | 'none_needed' | 'ready' | 'needed' | 'running' | 'waiting' | 'failed';

export const WAITING_FOR_ENGINE = 'Waiting for the CAD engine…';

export function analysisPhase(status: AnalysisStatus | undefined): AnalysisPhase {
  if (!status) return 'loading';
  if (status.running || status.casting === 'running') return 'running';
  if (status.ready) return status.cad === 'not_required' ? 'none_needed' : 'ready';
  if (status.failure && status.retryable) return 'waiting';
  if (
    status.failure ||
    (status.casting === 'failed' && !status.missing.includes('cad_features'))
  )
    return 'failed';
  return 'needed';
}

export function analysisFailure(status: AnalysisStatus | undefined): string | null {
  if (status?.failure) return status.failure;
  return status?.casting === 'failed' ? 'The casting analysis failed.' : null;
}

export function analysisActivity(status: AnalysisStatus | undefined): string {
  if (status?.progress) return `${status.progress.step}…`;
  if (analysisPhase(status) === 'waiting') return WAITING_FOR_ENGINE;
  if (status?.missing.includes('cad_features')) return 'Analysing the model…';
  if (status?.missing.includes('casting_analysis')) return 'Casting analysis…';
  if (status?.missing.includes('cam_programs')) return 'Generating the CAM programs…';
  if (status?.missing.includes('applied_cost')) return 'Working out the cost again…';
  return 'Reading the drawing…';
}

export function spokenDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (!minutes) return `${rest} s`;
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
}

export function timeLeft(seconds: number): string {
  if (seconds <= 5) return 'almost done';
  return `about ${spokenDuration(seconds < 60 ? Math.ceil(seconds / 5) * 5 : Math.round(seconds / 30) * 30)} left`;
}

export function analysisProgressText(progress: AnalysisProgress): string {
  return [
    progress.percent === null ? null : `${progress.percent}%`,
    `${spokenDuration(progress.elapsedSeconds)} so far`,
    progress.remainingSeconds === null ? null : timeLeft(progress.remainingSeconds),
  ]
    .filter(Boolean)
    .join(' · ');
}

export type ApplyGate =
  { kind: 'ok' } | { kind: 'wait'; reason: string } | { kind: 'blocked'; reason: string };

export function applyGate(status: AnalysisStatus | undefined): ApplyGate {
  if (!status || status.ready) return { kind: 'ok' };
  if (blocksApply(status.missing).length === 0 && analysisPhase(status) !== 'running')
    return { kind: 'ok' };
  if (analysisPhase(status) === 'failed') {
    return {
      kind: 'blocked',
      reason: `This part could not be analysed: ${analysisFailure(status) ?? 'the analysis did not finish'} Retry at the top of the page.`,
    };
  }
  return {
    kind: 'wait',
    reason: 'The part is being analysed: Apply is available when it finishes.',
  };
}
