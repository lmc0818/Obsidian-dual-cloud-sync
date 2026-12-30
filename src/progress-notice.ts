import {
  formatStatusBarLabel,
  progressFromApply,
  progressFromScan,
  type ProgressSnapshot,
} from './progress-notice-core.ts';
import type { ApplyProgress, ScanProgress } from './sync-engine.ts';

/**
 * Nutstore-style bottom-right status bar percentage indicator.
 * Only updates the status bar text — no floating overlay that could cover the
 * sync window's Hide / Stop buttons. Clicking the status bar opens sync progress.
 */
export class SyncProgressNotice {
  private readonly defaultText: string;

  constructor(private readonly statusBarEl: HTMLElement) {
    this.defaultText = statusBarEl.getText();
  }

  show(label = '准备同步…'): void {
    this.statusBarEl.setText(`☁ ${label}`);
  }

  update(snapshot: ProgressSnapshot): void {
    this.statusBarEl.setText(formatStatusBarLabel(snapshot));
  }

  updateScan(progress: ScanProgress): void {
    this.update(progressFromScan(progress));
  }

  updateApply(progress: ApplyProgress): void {
    this.update(progressFromApply(progress));
  }

  hide(): void {
    this.statusBarEl.setText(this.defaultText);
  }
}
