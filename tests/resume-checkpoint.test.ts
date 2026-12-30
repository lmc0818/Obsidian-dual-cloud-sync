import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareResume } from '../src/resume.ts';
import { executeSync, runSync } from '../src/sync-engine.ts';
import type { CloudProvider } from '../src/types.ts';
import { emptyState, MemoryCloud, MemoryVault } from './helpers.ts';

const baseOptions = (provider: CloudProvider, state: ReturnType<typeof emptyState>, io: MemoryVault, now: number) => ({
  provider, state, io, deviceId: 'device-a',
  excludePatterns: [], maxFileBytes: 1024 * 1024, now,
});

test('resume checkpoint persists remaining operations and replays only the interrupted work', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  vault.set('notes/a.md', 'AAA', 1000);
  vault.set('notes/b.md', 'BBB', 1000);
  vault.set('notes/c.md', 'CCC', 1000);

  let writes = 0;
  const flaky: CloudProvider = {
    id: cloud.id,
    checkConnection: () => cloud.checkConnection(),
    ensureRoot: () => cloud.ensureRoot(),
    listAll: () => cloud.listAll(),
    read: (path) => cloud.read(path),
    delete: (path) => cloud.delete(path),
    write: async (path, content, options) => {
      writes += 1;
      if (writes === 2) throw new Error('上传中断');
      return cloud.write(path, content, options);
    },
  };

  await assert.rejects(
    () => runSync({ ...baseOptions(flaky, state, vault, 1000) }),
    /上传中断/,
  );
  const checkpoint = state.resume?.checkpoint;
  assert.ok(checkpoint);
  assert.equal(checkpoint.completed, 1);
  assert.equal(checkpoint.total, 3);
  assert.deepEqual(checkpoint.operations.map((op) => op.path), ['notes/b.md', 'notes/c.md']);
  assert.deepEqual(checkpoint.pendingPaths.map((entry) => entry.path), ['notes/b.md', 'notes/c.md']);
  assert.equal(state.lastSyncedAt, null, 'full-pass timestamp is committed only on success');
  assert.ok(JSON.stringify(checkpoint).length < 5000, 'checkpoint stores only lightweight operation metadata');

  const vaultReads = vault.readCalls;
  const cloudReads = cloud.readCalls;
  const prepared = await prepareResume({ ...baseOptions(cloud, state, vault, 2000) });
  assert.ok(prepared, 'matching directory fingerprint resumes without a full scan');
  assert.equal(prepared.tasks.length, 2);
  assert.equal(vault.readCalls, vaultReads, 'resume does not re-hash unchanged local files');
  assert.equal(cloud.readCalls, cloudReads, 'resume does not download cloud content for comparison');

  const summary = await executeSync(prepared);
  assert.equal(summary.uploaded, 2);
  assert.equal(state.lastSyncedAt, 2000);
  assert.equal(state.resume?.checkpoint, undefined, 'completed pass clears the resume queue');
  assert.deepEqual([...cloud.files.keys()].sort(), ['notes/a.md', 'notes/b.md', 'notes/c.md']);
});

test('stale resume checkpoint is discarded when a pending path changed since interruption', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  vault.set('notes/a.md', 'AAA', 1000);
  vault.set('notes/b.md', 'BBB', 1000);

  let writes = 0;
  const flaky: CloudProvider = {
    id: cloud.id,
    checkConnection: () => cloud.checkConnection(),
    ensureRoot: () => cloud.ensureRoot(),
    listAll: () => cloud.listAll(),
    read: (path) => cloud.read(path),
    delete: (path) => cloud.delete(path),
    write: async (path, content, options) => {
      writes += 1;
      if (writes === 2) throw new Error('上传中断');
      return cloud.write(path, content, options);
    },
  };
  await assert.rejects(() => runSync({ ...baseOptions(flaky, state, vault, 1000) }), /上传中断/);
  assert.equal(state.resume?.checkpoint?.operations.length, 1);

  // The pending file is edited while sync was interrupted.
  vault.set('notes/b.md', 'CHANGED', 1500);
  const resumed = await prepareResume({ ...baseOptions(cloud, state, vault, 2000) });
  assert.equal(resumed, null, 'outdated checkpoint must not be replayed');
  assert.equal(state.resume?.checkpoint, undefined, 'stale checkpoint is cleared');

  const fresh = await runSync({ ...baseOptions(cloud, state, vault, 2000) });
  assert.equal(fresh.uploaded, 1, 'normal full reconciliation uploads the edited file');
  assert.deepEqual([...cloud.files.keys()].sort(), ['notes/a.md', 'notes/b.md']);
});

test('unrelated new files do not block resuming the pending queue', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  vault.set('notes/a.md', 'AAA', 1000);
  vault.set('notes/b.md', 'BBB', 1000);

  let writes = 0;
  const flaky: CloudProvider = {
    id: cloud.id,
    checkConnection: () => cloud.checkConnection(),
    ensureRoot: () => cloud.ensureRoot(),
    listAll: () => cloud.listAll(),
    read: (path) => cloud.read(path),
    delete: (path) => cloud.delete(path),
    write: async (path, content, options) => {
      writes += 1;
      if (writes === 2) throw new Error('上传中断');
      return cloud.write(path, content, options);
    },
  };
  await assert.rejects(() => runSync({ ...baseOptions(flaky, state, vault, 1000) }), /上传中断/);

  // A new unrelated local file appears while the pending path (b.md) is untouched.
  vault.set('notes/new.md', 'NEW', 1500);
  const prepared = await prepareResume({ ...baseOptions(cloud, state, vault, 2000) });
  assert.ok(prepared, 'unrelated additions must not invalidate the pending queue');
  assert.deepEqual(prepared.tasks.map((task) => task.path), ['notes/b.md']);
  const summary = await executeSync(prepared);
  assert.equal(summary.uploaded, 1);

  // The next full pass discovers the newly added file.
  const next = await runSync({ ...baseOptions(cloud, state, vault, 3000) });
  assert.equal(next.uploaded, 1);
  assert.deepEqual([...cloud.files.keys()].sort(), ['notes/a.md', 'notes/b.md', 'notes/new.md']);
});

test('empty checkpoint is discarded instead of producing an empty resume pass', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  state.resume = {
    uploads: {},
    checkpoint: {
      fingerprint: 'any',
      pendingPaths: [],
      operations: [],
      completed: 3,
      total: 3,
      startedAt: 1000,
      updatedAt: 1000,
    },
  };
  assert.equal(await prepareResume({ ...baseOptions(cloud, state, vault, 2000) }), null);
  assert.equal(state.resume.checkpoint, undefined);
});
