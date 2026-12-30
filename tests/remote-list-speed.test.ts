import assert from 'node:assert/strict';
import test from 'node:test';
import { BaiduCloudProvider } from '../src/baidu/client.ts';
import { QuarkCloudProvider } from '../src/quark/client.ts';
import type { HttpRequest, HttpResponse, HttpRequester } from '../src/types.ts';

type Handler = (request: HttpRequest) => Promise<{ status?: number; body: unknown }> | { status?: number; body: unknown };

class AsyncMockHttp implements HttpRequester {
  readonly requests: HttpRequest[] = [];
  constructor(private readonly handler: Handler) {}
  async request(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    const result = await this.handler(request);
    const text = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
    const data = new TextEncoder().encode(text);
    return {
      status: result.status ?? 200,
      headers: {},
      data,
      text: () => text,
      json: () => JSON.parse(text) as unknown,
    };
  }
}

const ok = (data: unknown) => ({ code: 0, status: 200, data });
const quarkOptions = () => ({ cookie: '__pus=session; __puus=uid', remoteDirName: 'Obsidian Dual Sync' });
const baiduOptions = () => ({
  appKey: 'app-key',
  secretKey: 'secret-key',
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  tokenExpiresAt: Date.now() + 3600_000,
  remoteBasePath: '/apps/obsidian-dual-sync',
});

test('Quark uses larger pages and adapts when the server caps _size', async () => {
  const http = new AsyncMockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      const pdir = url.searchParams.get('pdir_fid');
      if (pdir === '0') return { body: ok({ total: 0, list: [] }) };
      if (pdir !== 'root-fid') throw new Error(`unexpected pdir ${pdir}`);
      const requested = Number(url.searchParams.get('_size'));
      const page = Number(url.searchParams.get('_page'));
      const capped = Math.min(requested, 100);
      const start = (page - 1) * capped;
      const list = Array.from({ length: Math.max(0, Math.min(capped, 150 - start)) }, (_, i) => ({
        fid: `f-${start + i}`,
        file_name: `note-${start + i}.md`,
        dir: 0,
        size: 3,
      }));
      return { body: ok({ total: 150, list }) };
    }
    throw new Error(`unexpected request ${request.url}`);
  });
  const provider = new QuarkCloudProvider(http, quarkOptions());
  const files = await provider.listAll();
  assert.equal(files.length, 150, 'all files must be listed without gaps');
  const sortUrls = http.requests
    .map((r) => new URL(r.url))
    .filter((u) => u.pathname.endsWith('/file/sort') && u.searchParams.get('pdir_fid') === 'root-fid');
  assert.equal(sortUrls[0].searchParams.get('_size'), '200', 'first request should ask for larger pages');
  assert.ok(sortUrls.length <= 2, `expected at most 2 page requests, got ${sortUrls.length}`);
});

test('Quark lists sibling directories concurrently', async () => {
  let active = 0;
  let maxActive = 0;
  const http = new AsyncMockHttp(async (request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      const pdir = url.searchParams.get('pdir_fid');
      if (pdir === 'root-fid') {
        return { body: ok({ total: 4, list: ['a', 'b', 'c', 'd'].map((name) => ({ fid: `dir-${name}`, file_name: name, dir: 1, size: 0 })) }) };
      }
      return { body: ok({ total: 1, list: [{ fid: `file-${pdir}`, file_name: `${pdir}.md`, dir: 0, size: 1 }] }) };
    }
    throw new Error(`unexpected request ${request.url}`);
  });
  const provider = new QuarkCloudProvider(http, quarkOptions());
  const files = await provider.listAll();
  assert.equal(files.length, 4);
  assert.ok(maxActive >= 2, `expected concurrent directory requests, maxActive=${maxActive}`);
});

test('Quark tolerant listing retries when a directory changes during pagination', async () => {
  let rootCalls = 0;
  const http = new AsyncMockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      const pdir = url.searchParams.get('pdir_fid');
      if (pdir === '0') return { body: ok({ total: 0, list: [] }) };
      if (pdir !== 'root-fid') throw new Error(`unexpected pdir ${pdir}`);
      rootCalls += 1;
      if (rootCalls === 1) {
        return { body: ok({ total: 2, list: [{ fid: 'f-1', file_name: 'a.md', dir: 0, size: 1 }] }) };
      }
      return { body: ok({ total: 2, list: [
        { fid: 'f-1', file_name: 'a.md', dir: 0, size: 1 },
        { fid: 'f-2', file_name: 'b.md', dir: 0, size: 1 },
      ] }) };
    }
    throw new Error(`unexpected request ${request.url}`);
  });
  const tolerant = new QuarkCloudProvider(http, quarkOptions());
  assert.deepEqual((await tolerant.listAll({ tolerant: true })).map((f) => f.path), ['a.md', 'b.md']);
  assert.ok(rootCalls >= 2, 'tolerant mode should retry the unstable directory');
});

test('Quark sync listing deduplicates overlapping pages instead of aborting', async () => {
  const http = new AsyncMockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      if (url.searchParams.get('pdir_fid') === '0') return { body: ok({ total: 0, list: [] }) };
      const page = Number(url.searchParams.get('_page'));
      if (page === 1) {
        return { body: ok({ total: 3, list: [
          { fid: 'f-1', file_name: 'a.md', dir: 0, size: 1 },
          { fid: 'f-2', file_name: 'b.md', dir: 0, size: 1 },
        ] }) };
      }
      return { body: ok({ total: 3, list: [
        { fid: 'f-2', file_name: 'b.md', dir: 0, size: 1 },
        { fid: 'f-3', file_name: 'c.md', dir: 0, size: 1 },
      ] }) };
    }
    throw new Error(`unexpected request ${request.url}`);
  });
  const provider = new QuarkCloudProvider(http, quarkOptions());
  assert.deepEqual((await provider.listAll()).map((f) => f.path), ['a.md', 'b.md', 'c.md']);
});

test('Quark sync listing retries transient pagination changes by default', async () => {
  let calls = 0;
  const http = new AsyncMockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      if (url.searchParams.get('pdir_fid') === '0') return { body: ok({ total: 0, list: [] }) };
      calls += 1;
      if (calls === 1) return { body: ok({ total: 3, list: [{ fid: 'f-1', file_name: 'a.md', dir: 0, size: 1 }] }) };
      return { body: ok({ total: 2, list: [
        { fid: 'f-1', file_name: 'a.md', dir: 0, size: 1 },
        { fid: 'f-2', file_name: 'b.md', dir: 0, size: 1 },
      ] }) };
    }
    throw new Error(`unexpected request ${request.url}`);
  });
  const provider = new QuarkCloudProvider(http, quarkOptions());
  assert.deepEqual((await provider.listAll()).map((f) => f.path), ['a.md', 'b.md']);
  assert.ok(calls >= 2, 'default sync listing should retry transient pagination changes');
});

test('Baidu lists sibling directories concurrently', async () => {
  let active = 0;
  let maxActive = 0;
  const http = new AsyncMockHttp(async (request) => {
    const url = new URL(request.url);
    if (!url.pathname.includes('/file')) throw new Error(`unexpected request ${request.url}`);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 20));
    active -= 1;
    const dir = url.searchParams.get('dir') ?? '';
    const base = '/apps/obsidian-dual-sync';
    if (dir === base) {
      return { body: { errno: 0, list: ['a', 'b', 'c', 'd'].map((name, i) => ({ path: `${base}/${name}`, isdir: 1, fs_id: i })) } };
    }
    const rest = dir.slice(base.length + 1);
    if (['a', 'b', 'c', 'd'].includes(rest)) {
      return { body: { errno: 0, list: [{ path: `${dir}/${rest}.md`, isdir: 0, size: 2, fs_id: 99 }] } };
    }
    throw new Error(`unexpected dir ${dir}`);
  });
  const provider = new BaiduCloudProvider(http, baiduOptions());
  const files = await provider.listAll();
  assert.deepEqual(files.map((f) => f.path).sort(), ['a/a.md', 'b/b.md', 'c/c.md', 'd/d.md']);
  assert.ok(maxActive >= 2, `expected concurrent directory requests, maxActive=${maxActive}`);
});
