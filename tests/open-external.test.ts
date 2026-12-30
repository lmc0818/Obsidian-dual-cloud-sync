import assert from 'node:assert/strict';
import test from 'node:test';
import { openExternalUrl } from '../src/open-external.ts';

function withGlobals<T>(mock: { window?: unknown; document?: unknown }, fn: () => Promise<T>): Promise<T> {
  const saved = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  };
  const restore = () => {
    for (const [key, desc] of Object.entries(saved)) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
  Object.defineProperty(globalThis, 'window', { value: mock.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: mock.document, configurable: true, writable: true });
  return fn().finally(restore);
}

test('openExternalUrl rejects non-HTTPS URLs', async () => {
  await assert.rejects(() => openExternalUrl('http://openapi.baidu.com/oauth'), /HTTPS/);
});

test('openExternalUrl prefers Electron shell.openExternal', async () => {
  const calls: string[] = [];
  await withGlobals({
    window: {
      require: (id: string) => id === 'electron'
        ? { shell: { openExternal: (url: string) => { calls.push(url); return Promise.resolve(); } } }
        : undefined,
    },
  }, async () => {
    const url = 'https://openapi.baidu.com/oauth/2.0/authorize?client_id=demo';
    assert.equal(await openExternalUrl(url), 'shell');
    assert.deepEqual(calls, [url]);
  });
});

test('openExternalUrl uses CommonJS require("electron") when window.require is absent', async () => {
  const calls: string[] = [];
  const savedRequire = Object.getOwnPropertyDescriptor(globalThis, 'require');
  Object.defineProperty(globalThis, 'require', {
    value: (id: string) => id === 'electron'
      ? { shell: { openExternal: (url: string) => { calls.push(url); } } }
      : undefined,
    configurable: true,
    writable: true,
  });
  try {
    await withGlobals({ window: { require: undefined, open: () => null } }, async () => {
      const url = 'https://openapi.baidu.com/oauth/2.0/authorize?client_id=demo';
      assert.equal(await openExternalUrl(url), 'shell');
      assert.deepEqual(calls, [url]);
    });
  } finally {
    if (savedRequire) Object.defineProperty(globalThis, 'require', savedRequire);
    else Reflect.deleteProperty(globalThis, 'require');
  }
});

test('openExternalUrl uses Obsidian _external target before _blank', async () => {
  const calls: string[] = [];
  await withGlobals({
    window: {
      require: undefined,
      open: (_url: string, target: string) => {
        calls.push(target);
        return target === '_external' ? {} : null;
      },
    },
  }, async () => {
    assert.equal(await openExternalUrl('https://pan.baidu.com/union'), 'external');
  });
  assert.deepEqual(calls, ['_external']);
});

test('openExternalUrl falls back to anchor click when browser APIs block popups', async () => {
  let clicked = false;
  let target = '';
  await withGlobals({
    window: { require: undefined, open: () => null },
    document: {
      createElement: () => ({
        href: '',
        target: '',
        rel: '',
        click() { clicked = true; target = this.target; },
      }),
    },
  }, async () => {
    assert.equal(await openExternalUrl('https://pan.baidu.com'), 'anchor');
  });
  assert.equal(clicked, true);
  assert.equal(target, '_external');
});

test('openExternalUrl skips Electron and uses _blank in the mobile app', async () => {
  const calls: string[] = [];
  await withGlobals({
    window: {
      require: (id: string) => {
        calls.push(`require:${id}`);
        return undefined;
      },
      open: (_url: string, target: string) => {
        calls.push(target);
        return target === '_blank' ? {} : null;
      },
    },
  }, async () => {
    assert.equal(
      await openExternalUrl('https://pan.baidu.com/union', { isMobileApp: true }),
      'external',
    );
  });
  assert.deepEqual(calls, ['_blank']);
});
