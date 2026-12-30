import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const manifest = JSON.parse(read('manifest.json')) as {
  id: string;
  name: string;
  version: string;
  minAppVersion: string;
  description: string;
  author: string;
  isDesktopOnly: boolean;
};
const pkg = JSON.parse(read('package.json')) as {
  version: string;
  author: string;
  repository: { url: string };
};
const versions = JSON.parse(read('versions.json')) as Record<string, string>;

test('manifest satisfies Obsidian Community Directory metadata rules', () => {
  assert.match(manifest.id, /^[a-z\d_-]+$/);
  assert.doesNotMatch(manifest.id, /obsidian|plugin$/i);
  assert.doesNotMatch(manifest.name, /obsidian/i);
  assert.ok(manifest.author.length > 0);
  assert.ok(manifest.description.length <= 250, 'description must be at most 250 characters');
  assert.match(manifest.description, /^[A-Z]/, 'description should start with an action verb');
  assert.ok(manifest.description.endsWith('.'), 'description must end with a period');
  assert.doesNotMatch(manifest.description, /[\u{1F300}-\u{1FAFF}]/u, 'description must not contain emoji');
});

test('manifest author matches the GitHub repository owner', () => {
  const owner = /github\.com\/([^/]+)\//.exec(pkg.repository.url)?.[1];
  assert.ok(owner, 'repository url must include a GitHub owner');
  assert.equal(manifest.author, owner, 'Obsidian Community Directory requires author to be the repo owner');
  assert.equal(pkg.author, owner);
  assert.ok(read('LICENSE').includes(`Copyright (c) 2026 ${owner}`));
  assert.ok(read('README.md').includes(`**作者：${owner}**`));
});

test('manifest declares cross-platform support with the minimum app version', () => {
  assert.equal(manifest.isDesktopOnly, false);
  assert.equal(manifest.minAppVersion, '1.11.4');
  assert.equal(manifest.version, pkg.version);
  assert.equal(versions[manifest.version], manifest.minAppVersion);
});

test('source has no desktop-only Node imports or iOS-incompatible lookbehind regexes', () => {
  const sourceDir = join(ROOT, 'src');
  const files = readdirSync(sourceDir, { recursive: true })
    .map((entry) => String(entry))
    .filter((entry) => entry.endsWith('.ts'));
  assert.ok(files.length > 0);
  for (const file of files) {
    const code = read(join('src', file));
    assert.doesNotMatch(code, /from\s+['"](?:node:)?(?:fs|path|os|crypto|child_process|electron)['"]/,
      `${file} must not import desktop-only modules`);
    assert.doesNotMatch(code, /\(\?<[=!]/, `${file} must not use regex lookbehind (older iOS Safari)`);
  }
});

test('styles include responsive rules for narrow mobile screens', () => {
  const css = read('styles.css');
  assert.match(css, /@media\s*\(max-width:\s*640px\)/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.dcs-sync-confirm-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test('README discloses remote services, credential storage and bundled library', () => {
  const readme = read('README.md');
  for (const term of [
    'Windows', 'macOS', 'Android', 'iOS',
    '*.baidu.com', '*.quark.cn', 'SecretStorage', 'qrcode-generator',
    'OAuth', 'Cookie',
  ]) {
    assert.ok(readme.includes(term), `README should disclose ${term}`);
  }
});
