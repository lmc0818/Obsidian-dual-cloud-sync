import assert from 'node:assert/strict';
import test from 'node:test';
import { QuarkCloudProvider } from '../src/quark/client.ts';
import type { HttpRequest, HttpResponse, HttpRequester } from '../src/types.ts';

class MockHttp implements HttpRequester {
  readonly requests: HttpRequest[] = [];
  constructor(private readonly handler: (request: HttpRequest) => { status?: number; body: unknown }) {}
  async request(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    const result = this.handler(request);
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
const options = () => ({
  cookie: '__pus=s; __puus=u',
  remoteDirName: 'Sync',
  retryDelayMs: 0,
});

test('transient HTTP 500 on directory listing is retried', async () => {
  let sortCalls = 0;
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      sortCalls += 1;
      if (sortCalls === 1) return { status: 500, body: { code: 500 } };
      return { body: ok({ list: [{ fid: 'f1', file_name: 'a.md', dir: 0, size: 3 }], total: 1 }) };
    }
    throw new Error(`unexpected request ${request.method} ${url.pathname}`);
  });
  const provider = new QuarkCloudProvider(http, options());
  const files = await provider.listAll();
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'a.md');
  assert.ok(sortCalls >= 2, 'a transient 500 must be retried');
});

test('persistent HTTP 500 reports the failing endpoint', async () => {
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    return { status: 500, body: { code: 500 } };
  });
  const provider = new QuarkCloudProvider(http, options());
  await assert.rejects(
    () => provider.listAll(),
    (error: unknown) => {
      assert.match(String(error), /HTTP 500/);
      assert.match(String(error), /\/1\/clouddrive\/file\/sort/);
      return true;
    },
  );
});

test('non-idempotent POST errors are not blindly retried', async () => {
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file/sort')) return { body: ok({ list: [], total: 0 }) };
    return { status: 500, body: { code: 500 } };
  });
  const provider = new QuarkCloudProvider(http, options());
  await assert.rejects(() => provider.ensureRoot());
  const posts = http.requests.filter((r) => r.method === 'POST' && new URL(r.url).pathname.endsWith('/file'));
  assert.equal(posts.length, 1, 'create-directory POST must not be retried');
});

test('listing reduces page size after transient server errors', async () => {
  const sizes: number[] = [];
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      sizes.push(Number(url.searchParams.get('_size')));
      if (sizes.length === 1) return { status: 503, body: { code: 503 } };
      return { body: ok({ list: [{ fid: 'f1', file_name: 'a.md', dir: 0, size: 3 }], total: 1 }) };
    }
    throw new Error(`unexpected request ${request.method} ${url.pathname}`);
  });
  const provider = new QuarkCloudProvider(http, options());
  await provider.listAll();
  assert.ok(sizes.length >= 2);
  assert.ok(sizes[sizes.length - 1] < sizes[0], 'page size should back off after a 5xx');
});

test('transient HTTP 500 on file/delete is retried idempotently', async () => {
  let deleteCalls = 0;
  let deleted = false;
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      const list = deleted ? [] : [{ fid: 'f1', file_name: 'a.md', dir: 0, size: 3 }];
      return { body: ok({ list, total: list.length }) };
    }
    if (url.pathname.endsWith('/file/delete')) {
      deleteCalls += 1;
      if (deleteCalls === 1) return { status: 500, body: { code: 500 } };
      deleted = true;
      return { body: ok({ task_id: 'task-del' }) };
    }
    throw new Error(`unexpected request ${request.method} ${url.pathname}`);
  });
  const provider = new QuarkCloudProvider(http, options());
  await provider.delete('a.md');
  assert.equal(deleteCalls, 2, 'a transient 500 on delete must be retried');
  assert.deepEqual(await provider.listAll(), []);
});

test('delete succeeds when a retried 500 was already applied server-side', async () => {
  let deleteCalls = 0;
  let deleted = false;
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    if (url.pathname.endsWith('/file/sort')) {
      const list = deleted ? [] : [{ fid: 'f1', file_name: 'a.md', dir: 0, size: 3 }];
      return { body: ok({ list, total: list.length }) };
    }
    if (url.pathname.endsWith('/file/delete')) {
      deleteCalls += 1;
      if (deleteCalls === 1) {
        deleted = true;
        return { status: 500, body: { code: 500 } };
      }
      return { status: 200, body: { code: 'FILE_NOT_EXIST', status: 200 } };
    }
    throw new Error(`unexpected request ${request.method} ${url.pathname}`);
  });
  const provider = new QuarkCloudProvider(http, options());
  await provider.delete('a.md');
  assert.equal(deleteCalls, 2, 'already-missing target should end the retry loop as success');
  assert.deepEqual(await provider.listAll(), []);
});
