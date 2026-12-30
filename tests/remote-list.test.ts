import assert from 'node:assert/strict';
import test from 'node:test';
import { md5Hex, sha256Hex } from '../src/hash.ts';
import {
  buildRemoteList,
  downloadSelectedRemoteFiles,
  downloadSingleRemoteFile,
  enumerateFolders,
  filesInFolder,
  type RemoteListLocalFile,
} from '../src/remote-list-core.ts';
import { dec, emptyState, enc, MemoryCloud, MemoryVault } from './helpers.ts';

async function localFiles(vault: MemoryVault): Promise<RemoteListLocalFile[]> {
  return Promise.all(Array.from(vault.files, async ([path, data]) => ({
    path,
    hash: await sha256Hex(data),
    md5: md5Hex(data),
    size: data.byteLength,
  })));
}

test('buildRemoteList classifies cloud files without downloading content', async () => {
  const cloud = new MemoryCloud();
  cloud.files.set('notes/cloud-only.md', enc('CLOUD'));
  cloud.files.set('notes/same.md', enc('SAME'));
  cloud.files.set('notes/differs.md', enc('REMOTE'));
  cloud.files.set('notes/skip (conflict-deadbeef).md', enc('CONFLICT'));
  cloud.files.set('objects/aa/deadbeef.blob', enc('LEGACY'));
  cloud.files.set('events/xx/event.json', enc('EVENT'));
  cloud.files.set('drafts/ignore.md', enc('IGNORE'));
  const local = new MemoryVault();
  local.set('notes/same.md', 'SAME');
  local.set('notes/differs.md', 'LOCAL');
  const state = emptyState();
  state.snapshots['notes/same.md'] = { hash: await sha256Hex(enc('SAME')), size: 4 };

  const entries = buildRemoteList(
    await cloud.listAll(),
    await localFiles(local),
    state.snapshots,
    local.configDir,
    ['drafts/'],
  );
  assert.equal(cloud.readCalls, 0, 'listing must not fetch file bytes');
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  assert.equal(byPath.size, 3);
  assert.equal(byPath.get('notes/cloud-only.md')?.status, 'only-cloud');
  assert.equal(byPath.get('notes/same.md')?.status, 'in-sync');
  assert.equal(byPath.get('notes/differs.md')?.status, 'differs');
  assert.equal(byPath.get('notes/differs.md')?.localHash, await sha256Hex(enc('LOCAL')));
});

test('buildRemoteList accepts a lightweight path/size index without hashing the whole vault', async () => {
  const cloud = new MemoryCloud();
  cloud.files.set('notes/synced.md', enc('SAME'));
  cloud.files.set('notes/modified.md', enc('REMOTE'));
  cloud.files.set('notes/cloud-only.md', enc('CLOUD'));
  const local = new MemoryVault();
  local.set('notes/synced.md', 'SAME');
  local.set('notes/modified.md', 'LOCAL');
  const state = emptyState();
  state.snapshots['notes/synced.md'] = { hash: await sha256Hex(enc('SAME')), size: 4 };

  const index: RemoteListLocalFile[] = [
    { path: 'notes/synced.md', size: 4 },
    { path: 'notes/modified.md', size: 5, hash: await sha256Hex(enc('LOCAL')) },
  ];
  const entries = buildRemoteList(await cloud.listAll(), index, state.snapshots, '.obsidian', []);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  assert.equal(byPath.size, 3);
  assert.equal(byPath.get('notes/synced.md')?.status, 'in-sync');
  assert.equal(byPath.get('notes/synced.md')?.localHash, await sha256Hex(enc('SAME')));
  assert.equal(byPath.get('notes/modified.md')?.status, 'differs');
  assert.equal(byPath.get('notes/cloud-only.md')?.status, 'only-cloud');
  assert.equal(byPath.get('notes/cloud-only.md')?.localHash, undefined);
});

test('downloadSingleRemoteFile writes a cloud-only file and commits its baseline', async () => {
  const cloud = new MemoryCloud();
  cloud.files.set('notes/picked.md', enc('PICKED'));
  const vault = new MemoryVault();
  const state = emptyState();
  const result = await downloadSingleRemoteFile({
    provider: cloud,
    io: vault,
    state,
    path: 'notes/picked.md',
    configDir: vault.configDir,
    excludePatterns: [],
  });
  assert.equal(result, 'downloaded');
  assert.equal(dec(vault.files.get('notes/picked.md')!), 'PICKED');
  assert.deepEqual(state.snapshots['notes/picked.md'], {
    hash: await sha256Hex(enc('PICKED')),
    size: 6,
  });
});

test('downloadSingleRemoteFile preserves differing local content as a conflict copy', async () => {
  const cloud = new MemoryCloud();
  cloud.files.set('notes/conflict.md', enc('CLOUD_VERSION'));
  const vault = new MemoryVault();
  vault.set('notes/conflict.md', 'LOCAL_VERSION');
  const state = emptyState();
  const result = await downloadSingleRemoteFile({
    provider: cloud,
    io: vault,
    state,
    path: 'notes/conflict.md',
    configDir: vault.configDir,
    excludePatterns: [],
    localHash: await sha256Hex(enc('LOCAL_VERSION')),
  });
  assert.equal(result, 'conflict');
  assert.equal(dec(vault.files.get('notes/conflict.md')!), 'LOCAL_VERSION', 'local file is not overwritten');
  const copies = Array.from(vault.files, ([path, data]) => [path, dec(data)] as const)
    .filter(([path]) => path.startsWith('.dual-cloud-sync-conflicts/'));
  assert.equal(copies.length, 1);
  assert.equal(copies[0][1], 'CLOUD_VERSION');
  assert.equal(state.snapshots['notes/conflict.md'], undefined);
});

test('downloadSingleRemoteFile skips rewriting when local bytes already match', async () => {
  const cloud = new MemoryCloud();
  cloud.files.set('notes/same.md', enc('SAME'));
  const vault = new MemoryVault();
  vault.set('notes/same.md', 'SAME');
  const state = emptyState();
  const result = await downloadSingleRemoteFile({
    provider: cloud,
    io: vault,
    state,
    path: 'notes/same.md',
    configDir: vault.configDir,
    excludePatterns: [],
    localHash: await sha256Hex(enc('SAME')),
  });
  assert.equal(result, 'unchanged');
  assert.deepEqual(state.snapshots['notes/same.md'], {
    hash: await sha256Hex(enc('SAME')),
    size: 4,
  });
});

test('enumerateFolders and filesInFolder cover nested folders without prefix collisions', async () => {
  const cloud = new MemoryCloud();
  cloud.files.set('notes/diary/2026-12-29.md', enc('A'));
  cloud.files.set('notes/diary/2026-12-30.md', enc('B'));
  cloud.files.set('notes/plan.md', enc('C'));
  cloud.files.set('notes-archive/old.md', enc('D'));
  const local = new MemoryVault();
  local.set('notes/plan.md', 'C');
  const state = emptyState();
  state.snapshots['notes/plan.md'] = { hash: await sha256Hex(enc('C')), size: 1 };
  const entries = buildRemoteList(await cloud.listAll(), await localFiles(local), state.snapshots, '.obsidian', []);
  const folders = enumerateFolders(entries);
  assert.deepEqual(folders.map((f) => f.path), ['notes', 'notes-archive', 'notes/diary']);
  const notes = folders.find((f) => f.path === 'notes')!;
  assert.equal(notes.fileCount, 3, 'parent folder counts nested files');
  assert.equal(notes.downloadableCount, 2);
  assert.deepEqual(filesInFolder(entries, 'notes/diary'), [
    'notes/diary/2026-12-29.md', 'notes/diary/2026-12-30.md',
  ]);
  assert.equal(filesInFolder(entries, 'notes').length, 3);
  assert.deepEqual(filesInFolder(entries, ''), entries.map((e) => e.path));
});

test('downloadSelectedRemoteFiles downloads multiple folders, skips in-sync files and preserves conflicts', async () => {
  const cloud = new MemoryCloud();
  cloud.files.set('notes/a.md', enc('A_CLOUD'));
  cloud.files.set('notes/sub/b.md', enc('B_CLOUD'));
  cloud.files.set('notes/same.md', enc('SAME'));
  cloud.files.set('archive/c.md', enc('C_CLOUD'));
  const vault = new MemoryVault();
  vault.set('notes/sub/b.md', 'B_LOCAL');
  vault.set('notes/same.md', 'SAME');
  const state = emptyState();
  state.snapshots['notes/same.md'] = { hash: await sha256Hex(enc('SAME')), size: 4 };

  const entries = buildRemoteList(await cloud.listAll(), await localFiles(vault), state.snapshots, '.obsidian', []);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const items = ['notes/a.md', 'notes/sub/b.md', 'notes/same.md', 'archive/c.md'].map((path) => {
    const entry = byPath.get(path)!;
    return {
      path,
      localHash: entry.status === 'only-cloud' ? null : (entry.localHash ?? null),
      inSync: entry.status === 'in-sync',
    };
  });
  const progressSnapshots: number[] = [];
  const summary = await downloadSelectedRemoteFiles({
    provider: cloud,
    io: vault,
    state,
    items,
    configDir: vault.configDir,
    excludePatterns: [],
    now: 5000,
    onProgress: (progress) => progressSnapshots.push(progress.completed),
  });

  assert.equal(summary.total, 4);
  assert.equal(summary.downloaded, 2);
  assert.equal(summary.conflict, 1);
  assert.equal(summary.unchanged, 1);
  assert.equal(summary.failed, 0);
  assert.equal(summary.cancelled, false);
  assert.equal(dec(vault.files.get('notes/a.md')!), 'A_CLOUD');
  assert.equal(dec(vault.files.get('archive/c.md')!), 'C_CLOUD');
  assert.equal(dec(vault.files.get('notes/sub/b.md')!), 'B_LOCAL', 'local version is never overwritten');
  assert.equal(cloud.readCalls, 3, 'in-sync file is skipped without fetching content');
  assert.deepEqual(state.snapshots['notes/a.md'], { hash: await sha256Hex(enc('A_CLOUD')), size: 7 });
  assert.equal(state.snapshots['notes/sub/b.md'], undefined, 'conflict does not claim baseline');
  const copies = Array.from(vault.files.keys()).filter((p) => p.startsWith('.dual-cloud-sync-conflicts/'));
  assert.equal(copies.length, 1);
  assert.equal(dec(vault.files.get(copies[0])!), 'B_CLOUD');
  assert.deepEqual(progressSnapshots, [0, 1, 1, 2, 2, 3, 3, 4, 4]);
});

test('downloadSelectedRemoteFiles continues past a bad file and supports cancellation', async () => {
  const cloud = new MemoryCloud();
  cloud.files.set('a/first.md', enc('FIRST'));
  cloud.files.set('a/missing.md', enc('MISSING'));
  cloud.files.set('b/last.md', enc('LAST'));
  const vault = new MemoryVault();
  const state = emptyState();
  const items = ['a/first.md', 'a/missing.md', 'b/last.md'].map((path) => ({ path }));
  cloud.files.delete('a/missing.md');

  const summary = await downloadSelectedRemoteFiles({
    provider: cloud, io: vault, state, items,
    configDir: vault.configDir, excludePatterns: [],
  });
  assert.equal(summary.downloaded, 2);
  assert.equal(summary.failed, 1);
  assert.match(summary.errors[0].message, /a\/missing\.md/);
  assert.equal(dec(vault.files.get('a/first.md')!), 'FIRST');
  assert.equal(dec(vault.files.get('b/last.md')!), 'LAST');

  const cancelledVault = new MemoryVault();
  const cancelled = await downloadSelectedRemoteFiles({
    provider: cloud, io: cancelledVault, state: emptyState(), items,
    configDir: cancelledVault.configDir, excludePatterns: [],
    shouldCancel: () => cancelledVault.files.has('a/first.md'),
  });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.downloaded, 1);
  assert.equal(cancelledVault.files.has('b/last.md'), false);
});
