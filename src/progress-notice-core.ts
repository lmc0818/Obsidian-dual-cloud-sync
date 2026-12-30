import type { ApplyProgress, ScanProgress } from './sync-engine.ts';

export type ProgressPhase = 'prepare' | 'scan' | 'apply';

export interface ProgressSnapshot {
  phase: ProgressPhase;
  /** 0-100 */
  percent: number;
  detail: string;
  action?: string;
  completed?: number;
  total?: number;
}

export type RibbonAction = 'reveal-sync' | 'choose-action';

/** While a sync is running, the cloud ribbon reopens the progress modal instead of the chooser. */
export function resolveRibbonAction(syncActive: boolean): RibbonAction {
  return syncActive ? 'reveal-sync' : 'choose-action';
}

/** Clamp to 0-100 and round to two decimal places. */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(100, value)) * 100) / 100;
}

/** Render a clamped percentage with exactly two decimal places, e.g. `42.60`. */
export function formatPercent(value: number): string {
  return clampPercent(value).toFixed(2);
}

export function percentOf(completed: number, total: number): number {
  return total > 0 ? clampPercent((completed / total) * 100) : 0;
}

function progressPrefix(phase: ProgressPhase): string {
  return phase === 'scan' ? '扫描中' : phase === 'apply' ? '同步中' : '准备同步';
}

export function formatProgressLabel(progress: ProgressSnapshot): string {
  const detail = progress.detail ? ` · ${progress.detail}` : '';
  return `${progressPrefix(progress.phase)} ${formatPercent(progress.percent)}%${detail}（点击查看同步进度）`;
}

/** Compact Nutstore-style status bar text in the bottom-right corner. */
export function formatStatusBarLabel(progress: ProgressSnapshot): string {
  return `☁ ${progressPrefix(progress.phase)} ${formatPercent(progress.percent)}%`;
}

export function progressFromScan(value: ScanProgress): ProgressSnapshot {
  const phaseText = value.phase === 'local' ? '本地' : value.phase === 'remote' ? '远端' : '比对';
  return {
    phase: 'scan',
    percent: percentOf(value.completed, value.total),
    detail: `[${phaseText}] ${value.path}`,
    completed: value.completed,
    total: value.total,
  };
}

export function progressFromApply(value: ApplyProgress): ProgressSnapshot {
  return {
    phase: 'apply',
    percent: percentOf(value.completed, value.total),
    detail: value.path,
    action: value.action,
    completed: value.completed,
    total: value.total,
  };
}
