import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLocalFileIndex, buildRemoteList } from '../src/remote-list-core.ts';
import {
  fingerprint,
  freshRemoteListCache,
  makeRemoteListCacheKey,
} from '../src/remote-list-cache.ts';
import { md5Hex } from '../src/hash.ts';
import type { CloudObject } from '../src/types.ts';

const enc = (text: string) => new TextEncoder().encode(text);

test('remote list cache key isolates provider, root and credential without plaintext', () => {
  const a = makeRemoteListCacheKey('quark', 'LMC Notes', '__pus=secret-a');
  const b = makeRemoteListCacheKey('quark', 'LMC Notes', '__pus=secret-b');
  const c = makeRemoteListCacheKey('baidu', 'LMC Notes', '__pus=secret-a');
  const d = makeRemoteListCacheKey('quark', 'LMT Notes', '__pus=secret-a');
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
  assert.equal(a, makeRemoteListCacheKey('quark', 'LMC Notes', '__pus=secret-a'));
  assert.equal(a.includes('secret-a'), false, 'credential must not appear in plaintext');
  assert.match(fingerprint('abc'), /^[a-f\d]{8}$/);
});

test('freshRemoteListCache respects key, TTL and clock', () => {
  const cache = { key: 'quark:1:2', at: 1000, value: ['a.md'] };
  assert.deepEqual(freshRemoteListCache(cache, 'quark:1:2', 1000), cache);
  assert.deepEqual(freshRemoteListCache(cache, 'quark:1:2', 1000 + 179_999), cache);
  assert.equal(freshRemoteListCache(cache, 'quark:1:2', 1000 + 180_000), null);
  assert.equal(freshRemoteListCache(cache, 'baidu:1:2', 1000), null);
  assert.equal(freshRemoteListCache(null, 'quark:1:2', 1000), null);
  assert.equal(freshRemoteListCache(cache, 'quark:1:2', 999), null);
});

test('buildLocalFileIndex hashes only changed candidates and respects the byte budget', async () => {
  const remote: CloudObject[] = [
    { path: 'same.md', size: 5, hash: md5Hex(enc('LOCAL')) },
    { path: 'changed.md', size: 6, hash: md5Hex(enc('REMOTE')) },
    { path: 'large.md', size: 40, hash: md5Hex(enc('R')) },
  ];
  const baseline = {
    'same.md': { hash: await sha256HexLocal(enc('LOCAL')), size: 5 },
    'changed.md': { hash: await sha256HexLocal(enc('OLD!!!')), size: 6 },
  };
  const stats = [
    { path: 'same.md', size: 5, mtime: 1000 },
    { path: 'changed.md', size: 6, mtime: 2000 },
    { path: 'large.md', size: 40, mtime: 2000 },
    { path: 'cloud-only-never-read.md', size: 6, mtime: 2000 },
  ];
  const reads: string[] = [];
  const files: Record<string, Uint8Array> = {
    'same.md': enc('LOCAL'),
    'changed.md': enc('LOCAL2'),
    'large.md': enc('X'.repeat(40)),
  };
  const index = await buildLocalFileIndex(stats, remote, baseline, 1500, {
    maxHashBytes: 20,
    read: async (path) => {
      reads.push(path);
      return files[path];
    },
  });
  assert.deepEqual(reads, ['changed.md'], 'unchanged baseline and over-budget files are not read');
  const byPath = new Map(index.map((entry) => [entry.path, entry]));
  assert.equal(byPath.get('same.md')?.hash, undefined, 'unchanged file reuses baseline in buildRemoteList');
  assert.ok(byPath.get('changed.md')?.hash, 'changed candidate is hashed');
  assert.equal(byPath.get('large.md')?.hash, undefined, 'over-budget file falls back to stat-only');

  const entries = buildRemoteList(remote, index, baseline, '.obsidian', []);
  const statusByPath = new Map(entries.map((entry) => [entry.path, entry.status]));
  assert.equal(statusByPath.get('same.md'), 'in-sync');
  assert.equal(statusByPath.get('changed.md'), 'differs');
  assert.equal(statusByPath.get('large.md'), 'differs', 'unhashed candidate must not be marked in-sync');
});

async function sha256HexLocal(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
