import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  clampPercent,
  formatProgressLabel,
  formatStatusBarLabel,
  percentOf,
  progressFromApply,
  progressFromScan,
  resolveRibbonAction,
} from '../src/progress-notice-core.ts';

test('cloud ribbon routes to sync progress while sync is active, otherwise to the chooser', () => {
  assert.equal(resolveRibbonAction(true), 'reveal-sync');
  assert.equal(resolveRibbonAction(false), 'choose-action');
});

test('progress percentage is clamped and handles zero totals', () => {
  assert.equal(percentOf(3, 4), 75);
  assert.equal(percentOf(0, 0), 0);
  assert.equal(percentOf(9, 4), 100);
  assert.equal(percentOf(-1, 4), 0);
  assert.equal(clampPercent(Number.NaN), 0);
  assert.equal(clampPercent(42.6), 43);
});

test('scan progress renders a clickable percentage label', () => {
  const snapshot = progressFromScan({ phase: 'remote', path: 'LMC Notes/a.md', completed: 18, total: 72, discovered: 90 });
  assert.equal(snapshot.percent, 25);
  assert.equal(formatProgressLabel(snapshot), '扫描中 25% · [远端] LMC Notes/a.md（点击查看同步进度）');
});

test('apply progress renders a clickable percentage label', () => {
  const snapshot = progressFromApply({
    path: 'notes/daily.md',
    action: '上传',
    completed: 5,
    total: 10,
    message: '上传 notes/daily.md',
  });
  assert.equal(snapshot.percent, 50);
  const label = formatProgressLabel(snapshot);
  assert.ok(label.startsWith('同步中 50% · notes/daily.md'));
  assert.ok(label.includes('点击查看同步进度'));
  assert.equal(formatStatusBarLabel(snapshot), '☁ 同步中 50%');
});

test('progress indicator is anchored bottom-right, not inside Obsidian top-right Notice container', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../src/progress-notice.ts', import.meta.url), 'utf8');
  const rule = /\.dcs-progress-toast\s*\{([\s\S]*?)\}/.exec(css)?.[1];
  assert.ok(rule, 'bottom-right progress toast CSS rule is missing');
  assert.match(rule, /position:\s*fixed/);
  assert.match(rule, /bottom:\s*calc\(/);
  assert.match(rule, /right:\s*\d+px/);
  assert.match(css, /\.status-bar-item\.dcs-status-sync\s*\{/);
  assert.doesNotMatch(source, /new Notice\(/);
  assert.match(source, /document\.body\.createDiv\('dcs-progress-toast'\)/);
});
