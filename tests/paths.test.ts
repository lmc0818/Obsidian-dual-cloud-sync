import assert from 'node:assert/strict';
import test from 'node:test';
import { mirrorConflictCopyPath } from '../src/mirror.ts';
import {
  conflictCopyPath,
  isExcludedPath,
  isSyncablePath,
  pathKey,
  tempWritePath,
  validateVaultPath,
} from '../src/paths.ts';

test('validateVaultPath rejects traversal, config and reserved names', () => {
  assert.equal(validateVaultPath('notes/2026/日记.md'), 'notes/2026/日记.md');
  for (const bad of [
    '', '/abs.md', '../escape.md', 'a/../b.md', 'a\\b.md',
    'a/\0b.md', 'con.md', 'notes/a:.md', '.dual-cloud-sync-conflicts/x.md',
    '.dual-cloud-sync-tmp/x.tmp', 'notes/trailing.',
  ]) {
    assert.throws(() => validateVaultPath(bad), `should reject: ${bad}`);
  }
});

test('exclusion rules cover config dir, defaults and user glob patterns', () => {
  assert.equal(isExcludedPath('.obsidian/plugins/x/main.js', '.obsidian'), true);
  assert.equal(isExcludedPath('.trash/deleted.md', '.obsidian'), true);
  assert.equal(isExcludedPath('notes/draft.tmp', '.obsidian'), true);
  assert.equal(isExcludedPath('private/secret.md', '.obsidian', ['private/', '*.bak']), true);
  assert.equal(isExcludedPath('notes/a.bak', '.obsidian', ['private/', '*.bak']), true);
  assert.equal(isExcludedPath('private-notes/ok.md', '.obsidian', ['private/', '*.bak']), false);
  assert.equal(isSyncablePath('notes/ok.md', 100, '.obsidian', [], 1000), true);
  assert.equal(isSyncablePath('notes/big.md', 1001, '.obsidian', [], 1000), false);
});

test('conflict copies and temporary paths stay inside their namespaces', () => {
  const tag = 'abcdef12';
  assert.equal(conflictCopyPath('notes/a.md', tag), `.dual-cloud-sync-conflicts/notes/a (conflict-${tag}).md`);
  assert.equal(mirrorConflictCopyPath('notes/a.md', tag), `notes/a (conflict-${tag}).md`);
  assert.equal(mirrorConflictCopyPath('readme', tag), `readme (conflict-${tag})`);
  const staged = tempWritePath('notes/a.md', 'abcd1234');
  assert.match(staged, /^\.dual-cloud-sync-tmp\/[a-f\d]{16}-abcd1234\.tmp$/);
  assert.equal(staged, tempWritePath('notes/a.md', 'abcd1234'));
  assert.notEqual(staged, tempWritePath('日记/a.md', 'abcd1234'));
  assert.match(
    tempWritePath('.dual-cloud-sync-conflicts/notes/a.md', 'abcd1234'),
    /^\.dual-cloud-sync-tmp\/[a-f\d]{16}-abcd1234\.tmp$/,
  );
  assert.equal(pathKey('Notes/日记.md'), 'notes/日记.md');
});
