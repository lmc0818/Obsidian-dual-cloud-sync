import assert from 'node:assert/strict';
import test from 'node:test';
import type { DataAdapter } from 'obsidian';
import { TEMP_DIR, tempWritePath } from '../src/paths.ts';
import { createVaultIO } from '../src/vault-io.ts';
import { dec, enc } from './helpers.ts';

/** Mimics Obsidian's filesystem adapter: writing requires an existing parent directory. */
class StrictAdapter {
  readonly dirs = new Set<string>(['']);
  readonly files = new Map<string, Uint8Array>();
  mkdirFailure: string | null = null;

  private assertParent(path: string): void {
    const index = path.lastIndexOf('/');
    const parent = index < 0 ? '' : path.slice(0, index);
    if (!this.dirs.has(parent)) {
      throw new Error(`ENOENT: no such file or directory, open '${path}'`);
    }
  }

  async exists(path: string): Promise<boolean> {
    return this.dirs.has(path) || this.files.has(path);
  }

  async mkdir(path: string): Promise<void> {
    if (this.mkdirFailure && path === this.mkdirFailure) {
      throw new Error(`EACCES: permission denied, mkdir '${path}'`);
    }
    this.assertParent(path);
    if (this.dirs.has(path)) throw new Error(`Folder already exists: ${path}`);
    this.dirs.add(path);
  }

  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    this.assertParent(path);
    this.files.set(path, new Uint8Array(data));
  }

  async readBinary(path: string): Promise<ArrayBuffer> {
    const data = this.files.get(path);
    if (!data) throw new Error(`ENOENT: no such file or directory, open '${path}'`);
    return data.slice().buffer;
  }

  async remove(path: string): Promise<void> {
    if (this.dirs.has(path)) throw new Error(`Is a directory: ${path}`);
    this.files.delete(path);
  }

  async rename(from: string, to: string): Promise<void> {
    this.assertParent(to);
    const data = this.files.get(from);
    if (!data) throw new Error(`ENOENT: no such file or directory, rename '${from}'`);
    this.files.delete(from);
    this.files.set(to, data);
  }
}

function adapterIO(adapter: StrictAdapter) {
  return createVaultIO(adapter as unknown as DataAdapter, '.obsidian', async () => []);
}

test('atomic write creates missing nested parent directories before rename', async () => {
  const adapter = new StrictAdapter();
  const io = adapterIO(adapter);
  const applied = await io.writeAtomic('笔记/嵌入式/指针.md', enc('正文'), null);
  assert.equal(applied, true);
  assert.equal(dec(adapter.files.get('笔记/嵌入式/指针.md')!), '正文');
  assert.equal([...adapter.files.keys()].filter((path) => path.startsWith(`${TEMP_DIR}/`)).length, 0);
});

test('conflict copies in nested local folders can be written', async () => {
  const adapter = new StrictAdapter();
  const io = adapterIO(adapter);
  const applied = await io.writeAtomic(
    '.dual-cloud-sync-conflicts/笔记/指针 (conflict-abcdef12).md',
    enc('冲突旧版'),
    null,
  );
  assert.equal(applied, true);
  assert.equal(dec(adapter.files.get('.dual-cloud-sync-conflicts/笔记/指针 (conflict-abcdef12).md')!), '冲突旧版');
});

test('staging path stays flat in the temp directory without nested folders', () => {
  const staged = tempWritePath('同步插件测试/你好.md', 'abcd1234');
  assert.equal(staged.split('/').length, 2, 'staged file must sit directly inside TEMP_DIR');
  assert.equal(staged.startsWith(`${TEMP_DIR}/`), true);
  assert.match(staged, /^\.dual-cloud-sync-tmp\/[a-f\d]{16}-abcd1234\.tmp$/);
  assert.notEqual(tempWritePath('笔记/a.md', 'abcd1234'), tempWritePath('日记/a.md', 'abcd1234'));
});

test('atomic write cleans up staged bytes when the target changed during scan', async () => {
  const adapter = new StrictAdapter();
  const io = adapterIO(adapter);
  await io.writeAtomic('notes/a.md', enc('旧内容'), null);
  const applied = await io.writeAtomic('notes/a.md', enc('新内容'), '0'.repeat(64));
  assert.equal(applied, false);
  assert.equal(dec(adapter.files.get('notes/a.md')!), '旧内容');
  assert.equal([...adapter.files.keys()].filter((path) => path.startsWith(`${TEMP_DIR}/`)).length, 0);
});

test('temp directory creation failure reports the directory instead of a bare ENOENT', async () => {
  const adapter = new StrictAdapter();
  adapter.mkdirFailure = TEMP_DIR;
  const io = adapterIO(adapter);
  await assert.rejects(
    () => io.writeAtomic('notes/a.md', enc('正文'), null),
    (error: unknown) => error instanceof Error && error.message.includes(TEMP_DIR),
  );
});
