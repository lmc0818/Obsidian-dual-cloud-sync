import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  clampPercent,
  formatPercent,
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
  assert.equal(clampPercent(42.6), 42.6);
  assert.equal(clampPercent(42.666), 42.67);
  assert.equal(clampPercent(123), 100);
  assert.equal(formatPercent(42.6), '42.60');
  assert.equal(formatPercent(Number.NaN), '0.00');
  assert.equal(percentOf(1, 3), 33.33);
});

test('scan progress renders a clickable percentage label', () => {
  const snapshot = progressFromScan({ phase: 'remote', path: 'LMC Notes/a.md', completed: 18, total: 72, discovered: 90 });
  assert.equal(snapshot.percent, 25);
  assert.equal(formatProgressLabel(snapshot), '扫描中 25.00% · [远端] LMC Notes/a.md（点击查看同步进度）');
});

test('compare phase renders a readable progress label', () => {
  const snapshot = progressFromScan({ phase: 'compare', path: 'PMP学习/资料/PMBOK8中文.pdf', completed: 44, total: 156, discovered: 156 });
  assert.equal(snapshot.percent, 28.21);
  const label = formatProgressLabel(snapshot);
  assert.ok(label.includes('[比对] PMP学习/资料/PMBOK8中文.pdf'));
  assert.ok(label.includes('28.21%'));
});

test('apply progress renders a clickable percentage label with two decimals', () => {
  const snapshot = progressFromApply({
    path: 'notes/daily.md',
    action: '上传',
    completed: 5,
    total: 10,
    message: '上传 notes/daily.md',
  });
  assert.equal(snapshot.percent, 50);
  const label = formatProgressLabel(snapshot);
  assert.ok(label.startsWith('同步中 50.00% · notes/daily.md'));
  assert.ok(label.includes('点击查看同步进度'));
  assert.equal(formatStatusBarLabel(snapshot), '☁ 同步中 50.00%');
  const partial = progressFromApply({
    path: 'notes/b.md',
    action: '上传',
    completed: 1,
    total: 3,
    message: '上传 notes/b.md',
  });
  assert.equal(formatStatusBarLabel(partial), '☁ 同步中 33.33%');
});

test('sync modals, batch downloads and previews render percentages with two decimals', () => {
  const modals = readFileSync(new URL('../src/sync-modals.ts', import.meta.url), 'utf8');
  const remoteList = readFileSync(new URL('../src/remote-list.ts', import.meta.url), 'utf8');
  const previewSettings = readFileSync(new URL('../preview/settings-ui.html', import.meta.url), 'utf8');
  const previewRemote = readFileSync(new URL('../preview/remote-list.html', import.meta.url), 'utf8');
  assert.match(modals, /formatPercent\(pct\)/);
  assert.match(modals, /text: '0\.00%'/);
  assert.match(remoteList, /formatPercent\(percentOf\(progress\.completed, progress\.total\)\)/);
  assert.match(previewSettings, /pct\.toFixed\(2\)/);
  assert.match(previewRemote, /\(p\.completed\/p\.total\*100\)\.toFixed\(2\)/);
});

test('progress indicator lives only in the bottom-right status bar, never covering sync buttons', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../src/progress-notice.ts', import.meta.url), 'utf8');
  assert.match(css, /\.status-bar-item\.dcs-status-sync\s*\{/);
  assert.doesNotMatch(css, /\.dcs-progress-toast/);
  assert.doesNotMatch(source, /new Notice\(/);
  assert.doesNotMatch(source, /createDiv\(/);
  assert.match(source, /this\.statusBarEl\.setText\(formatStatusBarLabel\(snapshot\)\)/);
});
