import { Notice } from 'obsidian';
import {
  clampPercent,
  formatProgressLabel,
  progressFromApply,
  progressFromScan,
  type ProgressSnapshot,
} from './progress-notice-core.ts';
import type { ApplyProgress, ScanProgress } from './sync-engine.ts';

/**
 * Nutstore-style bottom-right progress toast: shows a live percentage and opens
 * the ongoing sync window when clicked.
 */
export class SyncProgressNotice {
  private notice: Notice | null = null;

  constructor(private readonly onClick: () => void) {}

  show(label = '准备同步…'): void {
    if (this.notice) return;
    const notice = new Notice('', 0);
    notice.containerEl.addClass('dcs-progress-notice');
    const target = notice.messageEl;
    target.addClass('dcs-progress-notice-body');
    target.setAttribute('role', 'button');
    target.setAttribute('tabindex', '0');
    target.setAttribute('title', '点击查看同步进度');
    // Keep Obsidian's dismiss handlers off this interactive toast while preserving the close button.
    target.addEventListener('pointerdown', (event) => event.stopPropagation());
    target.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.onClick();
    });
    target.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.onClick();
      }
    });
    this.notice = notice;
    this.render(label, 0);
  }

  update(snapshot: ProgressSnapshot): void {
    if (!this.notice) this.show();
    this.render(formatProgressLabel(snapshot), snapshot.percent);
  }

  updateScan(progress: ScanProgress): void {
    this.update(progressFromScan(progress));
  }

  updateApply(progress: ApplyProgress): void {
    this.update(progressFromApply(progress));
  }

  hide(): void {
    this.notice?.hide();
    this.notice = null;
  }

  private render(label: string, percent: number): void {
    if (!this.notice) return;
    const el = this.notice.messageEl;
    el.empty();
    el.createSpan({ cls: 'dcs-progress-notice-text', text: label });
    const track = el.createDiv('dcs-progress-notice-track');
    const fill = track.createDiv('dcs-progress-notice-fill');
    fill.setCssStyles({ width: `${clampPercent(percent)}%` });
  }
}
