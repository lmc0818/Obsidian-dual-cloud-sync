import assert from 'node:assert/strict';
import test from 'node:test';
import { md5Hex, sha256Hex } from '../src/hash.ts';
import { executeSync, prepareSync, runSync, SyncCancelledError, type ApplyProgress, type SyncTaskItem } from '../src/sync-engine.ts';
import type { CloudProvider } from '../src/types.ts';
import { dec, emptyState, enc, MemoryCloud, MemoryVault } from './helpers.ts';

function engine(provider: MemoryCloud, state: ReturnType<typeof emptyState>, io: MemoryVault, deviceId: string, now = 1000) {
  provider.now = now;
  io.now = now;
  return runSync({
    provider, state, io, deviceId,
    excludePatterns: [], maxFileBytes: 1024 * 1024, now,
  });
}

test('cloud keeps real folders and files; two devices exchange edits without redundant transfers', async () => {
  const cloud = new MemoryCloud();
  const vaultA = new MemoryVault();
  const vaultB = new MemoryVault();
  const stateA = emptyState();
  const stateB = emptyState();

  vaultA.set('notes/hello.md', '# Hello', 1000);
  const first = await engine(cloud, stateA, vaultA, 'device-a', 1000);
  assert.equal(first.errors.length, 0);
  assert.equal(first.uploaded, 1);
  assert.deepEqual([...cloud.files.keys()], ['notes/hello.md'], 'cloud stores the real vault path');
  assert.equal(dec(cloud.files.get('notes/hello.md')!), '# Hello');

  const pull = await engine(cloud, stateB, vaultB, 'device-b', 2000);
  assert.equal(pull.errors.length, 0);
  assert.equal(pull.downloaded, 1);
  assert.equal(dec(vaultB.files.get('notes/hello.md')!), '# Hello');

  const readCallsBefore = cloud.readCalls;
  const idle = await engine(cloud, stateB, vaultB, 'device-b', 3000);
  assert.equal(idle.uploaded + idle.downloaded + idle.deleted, 0);
  assert.equal(cloud.readCalls, readCallsBefore, 'unchanged files are not re-downloaded');

  vaultB.set('notes/hello.md', '# Hello from B', 4000);
  const edit = await engine(cloud, stateB, vaultB, 'device-b', 4000);
  assert.equal(edit.uploaded, 1);
  assert.equal(dec(cloud.files.get('notes/hello.md')!), '# Hello from B');
  const receive = await engine(cloud, stateA, vaultA, 'device-a', 5000);
  assert.equal(receive.errors.length, 0);
  assert.equal(dec(vaultA.files.get('notes/hello.md')!), '# Hello from B');
});

test('concurrent offline edits preserve both versions locally and in cloud', async () => {
  const cloud = new MemoryCloud();
  const vaultA = new MemoryVault();
  const vaultB = new MemoryVault();
  const stateA = emptyState();
  const stateB = emptyState();

  vaultA.set('notes/shared.md', 'base', 1000);
  await engine(cloud, stateA, vaultA, 'device-a', 1000);
  await engine(cloud, stateB, vaultB, 'device-b', 2000);

  vaultA.set('notes/shared.md', 'edit from A', 3000);
  const pushA = await engine(cloud, stateA, vaultA, 'device-a', 3000);
  assert.equal(pushA.errors.length, 0);
  assert.equal(dec(cloud.files.get('notes/shared.md')!), 'edit from A');

  vaultB.set('notes/shared.md', 'edit from B', 4000);
  const syncB = await engine(cloud, stateB, vaultB, 'device-b', 4000);
  assert.equal(syncB.errors.length, 0);
  assert.ok(syncB.conflicts.length >= 1, 'conflict copies must be preserved');
  assert.equal(dec(vaultB.files.get('notes/shared.md')!), 'edit from B', 'later local edit wins');
  assert.ok([...vaultB.files].some(([, data]) => dec(data) === 'edit from A'), 'cloud version survives locally');
  assert.ok([...cloud.files].some(([, data]) => dec(data) === 'edit from B'), 'local version survives in cloud');

  const syncA = await engine(cloud, stateA, vaultA, 'device-a', 5000);
  assert.equal(syncA.errors.length, 0);
  assert.equal(dec(vaultA.files.get('notes/shared.md')!), 'edit from B');
  assert.ok([...cloud.files].some(([path, data]) => path.includes('(conflict-') && dec(data) === 'edit from A'),
    'losing edit survives as a readable cloud conflict copy');
  assert.ok([...vaultB.files].some(([, data]) => dec(data) === 'edit from A'),
    'losing edit also survives locally on device B');
});

test('deletion propagates both ways and conflict/config/cloud-conflict files are ignored', async () => {
  const cloud = new MemoryCloud();
  const vaultA = new MemoryVault();
  const vaultB = new MemoryVault();
  const stateA = emptyState();
  const stateB = emptyState();

  vaultA.set('notes/temp.md', 'bye', 1000);
  await engine(cloud, stateA, vaultA, 'device-a', 1000);
  await engine(cloud, stateB, vaultB, 'device-b', 2000);

  vaultA.files.delete('notes/temp.md');
  const del = await engine(cloud, stateA, vaultA, 'device-a', 3000);
  assert.equal(del.deleted, 1);
  assert.equal(cloud.files.has('notes/temp.md'), false);
  const applied = await engine(cloud, stateB, vaultB, 'device-b', 4000);
  assert.equal(applied.deleted, 1);
  assert.equal(vaultB.files.has('notes/temp.md'), false);

  vaultB.set('.dual-cloud-sync-conflicts/notes/temp.md', 'conflict', 5000);
  vaultB.set('.obsidian/app.json', '{}', 5000);
  cloud.files.set('notes/temp (conflict-deadbeef).md', new TextEncoder().encode('archived'));
  cloud.files.set('objects/aa/deadbeef.blob', new TextEncoder().encode('legacy blob'));
  cloud.files.set('events/aa/deadbeef.json', new TextEncoder().encode('{}'));
  const localOnly = await engine(cloud, stateB, vaultB, 'device-b', 5000);
  assert.equal(localOnly.uploaded, 0);
  assert.equal(localOnly.downloaded, 0);
  assert.equal(vaultB.files.has('notes/temp (conflict-deadbeef).md'), false, 'cloud conflict copies do not round-trip');
  assert.equal(vaultB.files.has('objects/aa/deadbeef.blob'), false, 'legacy objects/events are ignored');
});

test('prepare/execute report real progress and a task list matching apply steps', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  vault.set('notes/one.md', '1', 1000);
  vault.set('notes/two.md', '2', 1000);

  const scanPhases: string[] = [];
  let plannedTasks: SyncTaskItem[] = [];
  const prepared = await prepareSync({
    provider: cloud, state, io: vault, deviceId: 'device-a',
    excludePatterns: [], maxFileBytes: 1024 * 1024, now: 1000,
    onScan: (progress) => scanPhases.push(progress.phase),
    onPlan: (tasks) => { plannedTasks = tasks; },
  });
  assert.ok(scanPhases.includes('local'));
  assert.ok(scanPhases.includes('remote'));
  assert.equal(plannedTasks.length, 2, 'one real upload task per file');
  assert.deepEqual([...cloud.files.keys()], []);

  const applies: ApplyProgress[] = [];
  const summary = await executeSync(prepared, { onApply: (progress) => applies.push(progress) });
  assert.equal(summary.errors.length, 0);
  assert.equal(applies.length, plannedTasks.length, 'apply steps match planned tasks');
  assert.equal(applies.at(-1)?.completed, plannedTasks.length);
  assert.deepEqual([...cloud.files.keys()].sort(), ['notes/one.md', 'notes/two.md']);
});

test('cancellation during apply aborts without committing the sync baseline', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  vault.set('notes/x.md', 'X', 1000);

  const prepared = await prepareSync({
    provider: cloud, state, io: vault, deviceId: 'device-a',
    excludePatterns: [], maxFileBytes: 1024 * 1024, now: 1000,
  });
  let checks = 0;
  await assert.rejects(
    () => executeSync(prepared, { shouldCancel: () => ++checks >= 1 }),
    SyncCancelledError,
  );
  assert.equal(Object.keys(state.snapshots).length, 0, 'cancelled before any file is applied must not claim a baseline');
  assert.equal(state.lastSyncedAt, null);
  assert.equal(dec(vault.files.get('notes/x.md')!), 'X');
});

test('per-file checkpoints survive a mid-pass failure and the retry skips completed files', async () => {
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
      if (writes === 2) throw new Error('百度分片上传超时');
      return cloud.write(path, content, options);
    },
  };
  let checkpoints = 0;
  await assert.rejects(
    () => runSync({
      provider: flaky, state, io: vault, deviceId: 'device-a',
      excludePatterns: [], maxFileBytes: 1024 * 1024, now: 1000,
      onCheckpoint: () => { checkpoints += 1; },
    }),
    /百度分片上传超时/,
  );
  assert.equal(checkpoints, 1, 'only the completed file is checkpointed');
  assert.deepEqual(state.snapshots['notes/a.md'], {
    hash: await sha256Hex(enc('AAA')), size: 3, md5: md5Hex(enc('AAA')),
  });
  assert.equal(state.snapshots['notes/b.md'], undefined, 'failed file must not be claimed');
  assert.equal(state.snapshots['notes/c.md'], undefined, 'untouched file must not be claimed');
  assert.equal(state.lastSyncedAt, null, 'full-pass timestamp is committed only on a complete pass');

  const retries: string[] = [];
  const recovering: CloudProvider = {
    ...flaky,
    write: async (path, content, options) => {
      retries.push(path);
      return cloud.write(path, content, options);
    },
  };
  const resumed = await runSync({
    provider: recovering, state, io: vault, deviceId: 'device-a',
    excludePatterns: [], maxFileBytes: 1024 * 1024, now: 2000,
    onCheckpoint: () => { checkpoints += 1; },
  });
  assert.equal(resumed.errors.length, 0);
  assert.deepEqual(retries, ['notes/b.md', 'notes/c.md'], 'completed file is not uploaded again');
  assert.equal(resumed.uploaded, 2);
  assert.equal(state.lastSyncedAt, 2000);
  assert.equal(Object.keys(state.snapshots).length, 3);
});

test('cancellation keeps checkpoints for files completed before the stop', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  vault.set('notes/a.md', 'AAA', 1000);
  vault.set('notes/b.md', 'BBB', 1000);

  let applies = 0;
  let checkpoints = 0;
  await assert.rejects(
    () => runSync({
      provider: cloud, state, io: vault, deviceId: 'device-a',
      excludePatterns: [], maxFileBytes: 1024 * 1024, now: 1000,
      onApply: () => { applies += 1; },
      shouldCancel: () => applies >= 1,
      onCheckpoint: () => { checkpoints += 1; },
    }),
    SyncCancelledError,
  );
  assert.equal(checkpoints, 1);
  assert.deepEqual(state.snapshots['notes/a.md'], {
    hash: await sha256Hex(enc('AAA')), size: 3, md5: md5Hex(enc('AAA')),
  });
  assert.equal(state.snapshots['notes/b.md'], undefined);
  assert.equal(state.lastSyncedAt, null);
});

test('subsequent syncs reuse the baseline and never re-read unchanged local files', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();

  vault.set('notes/a.md', 'AAAA', 1000);
  vault.set('notes/b.md', 'BBBB', 1000);
  const first = await engine(cloud, state, vault, 'device-a', 1000);
  assert.equal(first.uploaded, 2);
  assert.ok(vault.readCalls >= 2, 'first sync reads and hashes every file');

  const readsBeforeIdle = vault.readCalls;
  const cloudReadsBeforeIdle = cloud.readCalls;
  const idle = await engine(cloud, state, vault, 'device-a', 2000);
  assert.equal(idle.uploaded + idle.downloaded + idle.deleted, 0);
  assert.equal(vault.readCalls - readsBeforeIdle, 0, 'unchanged files must not be read on later syncs');
  assert.equal(cloud.readCalls - cloudReadsBeforeIdle, 0, 'unchanged files must not be re-downloaded');

  // Same-size local edit must still be detected by mtime + hash.
  vault.set('notes/a.md', 'CCCC', 3000);
  const readsBeforeEdit = vault.readCalls;
  const edited = await engine(cloud, state, vault, 'device-a', 3000);
  assert.equal(edited.uploaded, 1);
  assert.equal(vault.readCalls - readsBeforeEdit, 2, 'only the changed file is read (hash + upload payload)');
  assert.equal(dec(cloud.files.get('notes/a.md')!), 'CCCC');
});

test('incremental sync still detects remote edits and deletions', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();

  vault.set('notes/a.md', 'AAAA', 1000);
  vault.set('notes/b.md', 'BBBB', 1000);
  await engine(cloud, state, vault, 'device-a', 1000);

  cloud.files.set('notes/a.md', enc('REMOTE_NEW'));
  cloud.updatedAt.set('notes/a.md', 2500);
  const pulled = await engine(cloud, state, vault, 'device-a', 2500);
  assert.equal(pulled.downloaded, 1);
  assert.equal(dec(vault.files.get('notes/a.md')!), 'REMOTE_NEW');

  cloud.files.delete('notes/b.md');
  cloud.updatedAt.delete('notes/b.md');
  const deleted = await engine(cloud, state, vault, 'device-a', 3000);
  assert.equal(deleted.deleted, 1);
  assert.equal(vault.files.has('notes/b.md'), false);
});

test('incremental sync avoids cloud downloads when the provider omits MD5', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();

  vault.set('notes/a.md', 'AAAA', 1000);
  await engine(cloud, state, vault, 'device-a', 1000);
  cloud.omitHash = true;

  const localReads = vault.readCalls;
  const cloudReads = cloud.readCalls;
  const idle = await engine(cloud, state, vault, 'device-a', 2000);
  assert.equal(idle.uploaded + idle.downloaded + idle.deleted, 0);
  assert.equal(vault.readCalls - localReads, 0);
  assert.equal(cloud.readCalls - cloudReads, 0, 'unchanged baseline files need no remote content fetch');
});

test('persisted baseline MD5 avoids cloud downloads and compare progress uses remote count', async () => {
  const cloud = new MemoryCloud();
  const vault = new MemoryVault();
  const state = emptyState();
  vault.set('notes/a.md', 'AAA', 1000);
  await engine(cloud, state, vault, 'device-a', 1000);
  assert.equal(state.snapshots['notes/a.md']?.md5, md5Hex(enc('AAA')), 'baseline should persist MD5');

  // Simulate Baidu server_mtime drifting ahead of the local lastSyncedAt.
  // Equal provider MD5 must still short-circuit without downloading remote bytes.
  cloud.updatedAt.set('notes/a.md', 9000);
  const scans: Array<{ phase: string; completed: number; total: number }> = [];
  const localReads = vault.readCalls;
  const cloudReads = cloud.readCalls;
  await runSync({
    provider: cloud, state, io: vault, deviceId: 'device-a',
    excludePatterns: [], maxFileBytes: 1024 * 1024, now: 10_000,
    onScan: (progress) => scans.push(progress),
  });
  assert.equal(vault.readCalls - localReads, 0, 'unchanged local file reuses baseline');
  assert.equal(cloud.readCalls - cloudReads, 0, 'equal provider MD5 must avoid cloud download');
  for (const scan of scans) {
    if (scan.phase === 'compare') assert.equal(scan.total, cloud.files.size);
  }
});
