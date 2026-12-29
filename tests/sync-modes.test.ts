import assert from 'node:assert/strict';
import test from 'node:test';
import { runSync } from '../src/sync-engine.ts';
import { getSyncModeDefinition, SYNC_MODES, type SyncMode } from '../src/sync-modes.ts';
import { dec, emptyState, MemoryCloud, MemoryVault } from './helpers.ts';

function sync(
  provider: MemoryCloud,
  state: ReturnType<typeof emptyState>,
  io: MemoryVault,
  deviceId: string,
  mode: SyncMode,
  now: number,
) {
  provider.now = now;
  io.now = now;
  return runSync({
    provider, state, io, deviceId, mode, now,
    excludePatterns: [], maxFileBytes: 1024 * 1024,
  });
}

/** Cloud has notes/a.md=A2; vault B has notes/a.md=B2 with baseline A1. */
async function divergedFixture() {
  const cloud = new MemoryCloud();
  const vaultA = new MemoryVault();
  const vaultB = new MemoryVault();
  const stateA = emptyState();
  const stateB = emptyState();

  vaultA.set('notes/a.md', 'A1', 1000);
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 1000);
  await sync(cloud, stateB, vaultB, 'device-b', 'bidirectional', 2000);

  vaultA.set('notes/a.md', 'A2', 3000);
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 3000);
  vaultB.set('notes/a.md', 'B2', 4000);
  return { cloud, vaultA, vaultB, stateA, stateB };
}

function conflictContents(vault: MemoryVault): string[] {
  return [...vault.files]
    .filter(([path]) => path.startsWith('.dual-cloud-sync-conflicts/'))
    .map(([, data]) => dec(data));
}

test('mode definitions cover all six modes with distinct rules and warnings', () => {
  assert.deepEqual(SYNC_MODES.map((mode) => mode.id), [
    'bidirectional', 'send-only', 'send-overwrite', 'receive-only', 'receive-restore', 'upload-list-only',
  ]);
  for (const mode of SYNC_MODES) {
    assert.ok(mode.rules.length >= 3);
    assert.ok(mode.warning.length > 10);
    assert.equal(getSyncModeDefinition(mode.id).label, mode.label);
  }
  assert.equal(getSyncModeDefinition('unknown' as SyncMode).id, 'bidirectional');
});

test('send-only publishes local edits without downloading or overwriting local files', async () => {
  const { cloud, vaultA, vaultB, stateA, stateB } = await divergedFixture();
  vaultA.set('notes/cloud-only.md', 'CLOUD', 3500);
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 3500);

  vaultB.set('notes/local-only.md', 'LOCAL', 4000);
  const summary = await sync(cloud, stateB, vaultB, 'device-b', 'send-only', 4000);
  assert.equal(summary.errors.length, 0);
  assert.equal(summary.downloaded, 0);
  assert.equal(dec(vaultB.files.get('notes/a.md')!), 'B2', 'send-only must not overwrite local file');
  assert.equal(vaultB.files.has('notes/cloud-only.md'), false, 'send-only must not download cloud-only files');
  assert.equal(dec(cloud.files.get('notes/a.md')!), 'A2', 'cloud version is not overwritten');
  assert.equal(dec(cloud.files.get('notes/local-only.md')!), 'LOCAL', 'new local file uploaded');
  assert.ok([...cloud.files].some(([path, data]) => path.includes('(conflict-') && dec(data) === 'B2'),
    'divergent local edit preserved as cloud conflict copy');
});

test('send-overwrite converges cloud to local while preserving overwritten cloud version', async () => {
  const { cloud, vaultB, stateB } = await divergedFixture();
  const summary = await sync(cloud, stateB, vaultB, 'device-b', 'send-overwrite', 4000);
  assert.equal(summary.errors.length, 0);
  assert.equal(summary.downloaded, 0);
  assert.equal(dec(vaultB.files.get('notes/a.md')!), 'B2');
  assert.ok(conflictContents(vaultB).includes('A2'), 'overwritten cloud version survives as conflict copy');

  const vaultC = new MemoryVault();
  await sync(cloud, emptyState(), vaultC, 'device-c', 'bidirectional', 5000);
  assert.equal(dec(vaultC.files.get('notes/a.md')!), 'B2', 'cloud converged to local version');
});

test('receive-only downloads unambiguous remote files and preserves local divergent edits', async () => {
  const { cloud, vaultA, vaultB, stateA, stateB } = await divergedFixture();
  vaultA.set('notes/cloud-only.md', 'CLOUD', 3500);
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 3500);

  vaultB.set('notes/local-only.md', 'LOCAL', 4000);
  const summary = await sync(cloud, stateB, vaultB, 'device-b', 'receive-only', 4000);
  assert.equal(summary.errors.length, 0);
  assert.equal(summary.uploaded, 0);
  assert.equal(summary.downloaded, 1, 'cloud-only.md downloaded');
  assert.equal(dec(vaultB.files.get('notes/cloud-only.md')!), 'CLOUD');
  assert.equal(dec(vaultB.files.get('notes/a.md')!), 'B2', 'local divergent edit preserved');
  assert.equal(vaultB.files.has('notes/local-only.md'), true);
  assert.ok(conflictContents(vaultB).includes('A2'), 'remote version kept as conflict copy');
});

test('receive-restore applies cloud version while preserving local overwritten version', async () => {
  const { cloud, vaultB, stateB } = await divergedFixture();
  vaultB.set('notes/brand-new.md', 'NEW', 4000);
  const summary = await sync(cloud, stateB, vaultB, 'device-b', 'receive-restore', 4000);
  assert.equal(summary.errors.length, 0);
  assert.equal(summary.uploaded, 0);
  assert.equal(dec(vaultB.files.get('notes/a.md')!), 'A2', 'local overwritten by cloud version');
  assert.ok(conflictContents(vaultB).includes('B2'), 'overwritten local version kept as conflict copy');
  assert.equal(dec(vaultB.files.get('notes/brand-new.md')!), 'NEW', 'never-synced local file not deleted');
});

test('upload-list-only uploads real files but never downloads cloud content during sync', async () => {
  const cloud = new MemoryCloud();
  const vaultA = new MemoryVault();
  const stateA = emptyState();
  vaultA.set('notes/cloud-only.md', 'CLOUD', 1000);
  vaultA.set('notes/shared.md', 'BASE', 1000);
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 1000);

  const vaultB = new MemoryVault();
  const stateB = emptyState();
  vaultB.set('notes/local-new.md', 'LOCAL', 2000);
  cloud.readCalls = 0;
  const summary = await sync(cloud, stateB, vaultB, 'device-b', 'upload-list-only', 2000);
  assert.equal(summary.errors.length, 0);
  assert.equal(summary.uploaded, 1, 'local-only file uploaded as real cloud file');
  assert.equal(summary.downloaded, 0, 'no cloud content downloaded during list-only sync');
  assert.equal(cloud.readCalls, 0, 'planner must not read remote bytes in list-only mode');
  assert.equal(dec(cloud.files.get('notes/local-new.md')!), 'LOCAL');
  assert.equal(vaultB.files.has('notes/cloud-only.md'), false, 'cloud-only file stays in the listing');
  assert.equal(stateB.snapshots['notes/cloud-only.md'], undefined, 'undownloaded file has no local baseline');
  assert.equal(stateB.snapshots['notes/shared.md'], undefined, 'existing untouched cloud file has no baseline');
});

test('bidirectional propagates local deletion and restores a locally deleted file edited in cloud', async () => {
  const cloud = new MemoryCloud();
  const vaultA = new MemoryVault();
  const vaultB = new MemoryVault();
  const stateA = emptyState();
  const stateB = emptyState();

  vaultA.set('notes/del.md', 'v1', 1000);
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 1000);
  await sync(cloud, stateB, vaultB, 'device-b', 'bidirectional', 2000);

  vaultA.files.delete('notes/del.md');
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 3000);
  assert.equal(cloud.files.has('notes/del.md'), false, 'local deletion removed real cloud file');
  await sync(cloud, stateB, vaultB, 'device-b', 'bidirectional', 4000);
  assert.equal(vaultB.files.has('notes/del.md'), false, 'deletion propagated to device B');

  vaultA.set('notes/restore.md', 'base', 5000);
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 5000);
  await sync(cloud, stateB, vaultB, 'device-b', 'bidirectional', 6000);
  vaultB.files.delete('notes/restore.md');
  vaultA.set('notes/restore.md', 'edited', 7000);
  await sync(cloud, stateA, vaultA, 'device-a', 'bidirectional', 7000);
  await sync(cloud, stateB, vaultB, 'device-b', 'bidirectional', 8000);
  assert.equal(dec(vaultB.files.get('notes/restore.md')!), 'edited', 'cloud edit wins over local deletion');
});
