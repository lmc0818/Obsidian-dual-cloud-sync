import assert from 'node:assert/strict';
import test from 'node:test';
import { computeResumeFingerprint, prepareResume } from '../src/resume.ts';
import { executeSync, prepareSync, runSync } from '../src/sync-engine.ts';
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

test('a new note created after interruption falls back to full reconciliation in the same pass', async () => {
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
  assert.deepEqual(state.resume?.checkpoint?.knownPaths?.sort(), ['notes/a.md', 'notes/b.md']);
  assert.equal(state.resume?.verifiedAt, 1000);

  // A new note appears while sync was interrupted; the pending queue must not
  // defer it to another round.
  vault.set('notes/new.md', 'NEW', 1500);
  const stale = await prepareResume({ ...baseOptions(cloud, state, vault, 2000) });
  assert.equal(stale, null, 'new note invalidates the resume checkpoint');
  assert.equal(state.resume?.checkpoint, undefined);
  assert.equal(state.resume?.verifiedAt, 1000, 'verifiedAt stays for hash reuse');

  const vaultReads = vault.readCalls;
  const prepared = await prepareSync({ ...baseOptions(cloud, state, vault, 2000) });
  // b.md failed to commit in the interrupted pass and new.md is new; a.md reuses
  // its checkpoint hash via verifiedAt instead of being re-hashed.
  assert.equal(vault.readCalls, vaultReads + 2, 'a.md reuses its checkpoint hash');
  assert.deepEqual(prepared.tasks.map((task) => task.path), ['notes/b.md', 'notes/new.md']);
  const summary = await executeSync(prepared);
  assert.equal(summary.uploaded, 2, 'remaining file and new note are synced in a single pass');
  assert.deepEqual([...cloud.files.keys()].sort(), ['notes/a.md', 'notes/b.md', 'notes/new.md']);
  assert.equal(state.resume?.verifiedAt, undefined, 'completed pass clears verifiedAt');
});

test('editing an already completed file after interruption also triggers full reconciliation', async () => {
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

  // Same size, different content and newer mtime than the verified checkpoint.
  vault.set('notes/a.md', 'AAB', 1500);
  const stale = await prepareResume({ ...baseOptions(cloud, state, vault, 2000) });
  assert.equal(stale, null, 'same-size edits after interruption must not be missed');

  const vaultReads = vault.readCalls;
  const prepared = await prepareSync({ ...baseOptions(cloud, state, vault, 2000) });
  // Only the edited a.md and the never-committed b.md are hashed.
  assert.equal(vault.readCalls, vaultReads + 2, 'completed baseline files are not re-hashed');
  assert.deepEqual(prepared.tasks.map((task) => task.path).sort(), ['notes/a.md', 'notes/b.md']);
  const fresh = await executeSync(prepared);
  assert.equal(fresh.uploaded, 2);
  assert.equal(new TextDecoder().decode(await cloud.read('notes/a.md')), 'AAB');
});

test('legacy checkpoint without knownPaths or verifiedAt still resumes safely', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  vault.set('notes/b.md', 'BBB', 1000);
  const fingerprint = await computeResumeFingerprint({
    provider: cloud.id, mode: 'bidirectional', deviceId: 'device-a',
    configDir: '.obsidian', excludePatterns: [], maxFileBytes: 1024 * 1024,
  });
  state.resume = {
    uploads: {},
    checkpoint: {
      fingerprint,
      pendingPaths: [{ path: 'notes/b.md', local: { size: 3, mtime: 1000 }, remote: null }],
      operations: [{
        kind: 'upload', path: 'notes/b.md', payload: 'local',
        expectedLocalHash: null, action: '上传', message: '上传 notes/b.md',
      }],
      completed: 0, total: 1, startedAt: 1000, updatedAt: 1000,
    },
  };
  const prepared = await prepareResume({ ...baseOptions(cloud, state, vault, 2000) });
  assert.ok(prepared, 'legacy checkpoint without knownPaths remains resumable');
  assert.equal(prepared.tasks.length, 1);
  const summary = await executeSync(prepared);
  assert.equal(summary.uploaded, 1);
  assert.equal(new TextDecoder().decode(await cloud.read('notes/b.md')), 'BBB');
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
