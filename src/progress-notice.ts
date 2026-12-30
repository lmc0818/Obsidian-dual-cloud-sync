import {
  clampPercent,
  formatProgressLabel,
  formatStatusBarLabel,
  progressFromApply,
  progressFromScan,
  type ProgressSnapshot,
} from './progress-notice-core.ts';
import type { ApplyProgress, ScanProgress } from './sync-engine.ts';

export interface SyncProgressNoticeOptions {
  /** Nutstore-style status bar item in the bottom-right corner. */
  statusBarEl?: HTMLElement | null;
}

/**
 * Nutstore-style bottom-right progress indicator: a bottom-right status bar
 * percentage plus a clickable floating toast that opens the ongoing sync window.
 * Uses its own fixed overlay instead of Obsidian's Notice, whose container is
 * anchored to the top-right corner.
 */
export class SyncProgressNotice {
  private root: HTMLElement | null = null;
  private textEl: HTMLElement | null = null;
  private fillEl: HTMLElement | null = null;
  private readonly statusBarEl: HTMLElement | null;
  private readonly statusBarDefault: string;

  constructor(
    private readonly onClick: () => void,
    options: SyncProgressNoticeOptions = {},
  ) {
    this.statusBarEl = options.statusBarEl ?? null;
    this.statusBarDefault = this.statusBarEl?.getText() ?? '';
  }

  show(label = '准备同步…'): void {
    if (this.root) return;
    const root = document.body.createDiv('dcs-progress-toast');
    root.setAttribute('role', 'button');
    root.setAttribute('tabindex', '0');
    root.setAttribute('title', '点击查看同步进度');
    root.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.onClick();
    });
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.onClick();
      }
    });
    this.root = root;
    this.textEl = root.createDiv('dcs-progress-toast-text');
    const track = root.createDiv('dcs-progress-toast-track');
    this.fillEl = track.createDiv('dcs-progress-toast-fill');
    this.render(label, 0);
  }

  update(snapshot: ProgressSnapshot): void {
    if (!this.root) this.show();
    this.render(formatProgressLabel(snapshot), snapshot.percent);
    this.statusBarEl?.setText(formatStatusBarLabel(snapshot));
  }

  updateScan(progress: ScanProgress): void {
    this.update(progressFromScan(progress));
  }

  updateApply(progress: ApplyProgress): void {
    this.update(progressFromApply(progress));
  }

  hide(): void {
    this.root?.remove();
    this.root = null;
    this.textEl = null;
    this.fillEl = null;
    this.statusBarEl?.setText(this.statusBarDefault);
  }

  private render(label: string, percent: number): void {
    this.textEl?.setText(label);
    this.fillEl?.setCssStyles({ width: `${clampPercent(percent)}%` });
  }
}
