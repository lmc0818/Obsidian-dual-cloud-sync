import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampPercent,
  formatProgressLabel,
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
});
