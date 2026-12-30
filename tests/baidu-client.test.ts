import assert from 'node:assert/strict';
import test from 'node:test';
import { exchangeBaiduCode, getBaiduAuthorizationUrl } from '../src/baidu/auth.ts';
import { BaiduAuthenticationError } from '../src/baidu/auth.ts';
import { BaiduCloudProvider } from '../src/baidu/client.ts';
import { md5Hex } from '../src/hash.ts';
import type { HttpRequest, HttpResponse, HttpRequester } from '../src/types.ts';

class MockHttp implements HttpRequester {
  readonly requests: HttpRequest[] = [];
  constructor(private readonly handler: (request: HttpRequest) => { status?: number; body: unknown; headers?: Record<string, string> }) {}
  async request(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    const result = this.handler(request);
    const data = result.body instanceof Uint8Array
      ? result.body
      : new TextEncoder().encode(typeof result.body === 'string' ? result.body : JSON.stringify(result.body));
    const text = () => new TextDecoder().decode(data);
    return {
      status: result.status ?? 200,
      headers: result.headers ?? {},
      data,
      text,
      json: () => JSON.parse(text()) as unknown,
    };
  }
}

const enc = (text: string) => new TextEncoder().encode(text);

function providerOptions(overrides: Partial<ConstructorParameters<typeof BaiduCloudProvider>[1]> = {}) {
  return {
    appKey: 'app-key',
    secretKey: 'secret-key',
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    tokenExpiresAt: Date.now() + 3600_000,
    remoteBasePath: '/apps/obsidian-dual-sync',
    ...overrides,
  };
}

test('OAuth authorization URL and code exchange use Baidu OpenAPI', async () => {
  const url = new URL(getBaiduAuthorizationUrl('my-app'));
  assert.equal(url.hostname, 'openapi.baidu.com');
  assert.equal(url.searchParams.get('client_id'), 'my-app');
  assert.equal(url.searchParams.get('scope'), 'basic,netdisk');
  assert.equal(url.searchParams.get('redirect_uri'), 'oob');

  const http = new MockHttp(() => ({ body: { access_token: 'at', refresh_token: 'rt', expires_in: 2592000 } }));
  const tokens = await exchangeBaiduCode('code123', 'my-app', 'secret', http);
  assert.equal(tokens.accessToken, 'at');
  assert.equal(tokens.refreshToken, 'rt');
  assert.equal(http.requests[0].url, 'https://openapi.baidu.com/oauth/2.0/token');
  assert.match(String(http.requests[0].body), /grant_type=authorization_code/);
});

test('ensureRoot creates app subdirectories with access_token and skips reserved /apps', async () => {
  const http = new MockHttp(() => ({ body: { errno: 0 } }));
  const provider = new BaiduCloudProvider(http, providerOptions());
  assert.equal(await provider.ensureRoot(), '/apps/obsidian-dual-sync');
  const created = http.requests.map((r) => new URLSearchParams(String(r.body)).get('path'));
  assert.deepEqual(created, ['/apps/obsidian-dual-sync'], 'must never try to create reserved /apps');
  for (const request of http.requests) {
    assert.equal(new URL(request.url).searchParams.get('access_token'), 'access-token');
    assert.equal(new URLSearchParams(String(request.body)).get('rtype'), '0');
  }
});

test('ensureRoot reports actionable authentication guidance on errno -6', async () => {
  const http = new MockHttp(() => ({ body: { errno: -6 } }));
  const provider = new BaiduCloudProvider(http, providerOptions());
  await assert.rejects(
    () => provider.ensureRoot(),
    (error: unknown) => error instanceof BaiduAuthenticationError
      && error.message.includes('/apps/obsidian-dual-sync')
      && error.message.includes('basic,netdisk'),
  );
  assert.equal(http.requests.length, 1, 'stops immediately on auth failure');
});

test('ensureRoot rejects root paths outside the app directory', async () => {
  const http = new MockHttp(() => ({ body: { errno: 0 } }));
  const provider = new BaiduCloudProvider(http, providerOptions({ remoteBasePath: '/apps' }));
  await assert.rejects(() => provider.ensureRoot(), /应用目录内/);
  assert.equal(http.requests.length, 0);
});

test('listAll follows subdirectories and returns paths relative to root', async () => {
  const root = '/apps/obsidian-dual-sync';
  const http = new MockHttp((request) => {
    const dir = new URL(request.url).searchParams.get('dir');
    if (dir === root) {
      return { body: { errno: 0, has_more: 0, list: [
        { fs_id: 1, path: `${root}/events`, size: 0, isdir: 1 },
        { fs_id: 2, path: `${root}/readme.md`, size: 5, isdir: 0 },
      ] } };
    }
    if (dir === `${root}/events`) {
      return { body: { errno: 0, has_more: 0, list: [
        { fs_id: 3, path: `${root}/events/a.json`, size: 120, isdir: 0 },
      ] } };
    }
    return { body: { errno: -9 } };
  });
  const provider = new BaiduCloudProvider(http, providerOptions());
  const objects = await provider.listAll();
  assert.deepEqual(objects.map((o) => o.path).sort(), ['events/a.json', 'readme.md']);
});

test('write uses precreate rapid-upload path and never sends data when content exists', async () => {
  const content = enc('hello baidu');
  const http = new MockHttp((request) => {
    if (request.url.includes('method=precreate')) return { body: { errno: 0, return_type: 2, fs_id: 42 } };
    throw new Error(`unexpected request: ${request.url}`);
  });
  const provider = new BaiduCloudProvider(http, providerOptions());
  await provider.write('objects/aa/' + md5Hex(content) + '.blob', content);
  assert.equal(http.requests.length, 1);
  assert.match(http.requests[0].url, /method=precreate/);
  assert.equal(new URL(http.requests[0].url).searchParams.get('access_token'), 'access-token');
  const body = new URLSearchParams(String(http.requests[0].body));
  assert.equal(body.get('rtype'), '0');
  assert.equal(body.get('size'), String(content.byteLength));
});

test('write uploads missing chunks and commits atomically', async () => {
  const content = enc('chunked content');
  const http = new MockHttp((request) => {
    if (request.url.includes('method=precreate')) {
      return { body: { errno: 0, return_type: 1, uploadid: 'u-1', block_list: [0] } };
    }
    if (request.url.includes('pcs.baidu.com')) return { body: { errno: 0 } };
    if (request.url.includes('method=create')) return { body: { errno: 0, fs_id: 99 } };
    throw new Error(`unexpected request: ${request.url}`);
  });
  const provider = new BaiduCloudProvider(http, providerOptions());
  await provider.write('objects/bb/test.blob', content);
  assert.equal(http.requests.length, 3);
  assert.match(http.requests[1].url, /partseq=0/);
  assert.equal(new URLSearchParams(String(http.requests[2].body)).get('uploadid'), 'u-1');
  assert.equal(new URL(http.requests[2].url).searchParams.get('access_token'), 'access-token');
});

test('delete and overwrite use Baidu filemanager POST delete before uploading real files', async () => {
  const http = new MockHttp((request) => {
    if (request.url.includes('method=filemanager')) {
      return { body: { errno: 0, info: [{ path: '/apps/obsidian-dual-sync/notes/a.md', errno: 0 }] } };
    }
    if (request.url.includes('method=precreate')) return { body: { errno: 0, return_type: 2, fs_id: 42 } };
    throw new Error(`unexpected request: ${request.url}`);
  });
  const provider = new BaiduCloudProvider(http, providerOptions());
  await provider.delete('notes/a.md');
  const del = http.requests[0];
  const delUrl = new URL(del.url);
  assert.equal(del.method, 'POST', 'Baidu xpan filemanager delete requires POST');
  assert.equal(delUrl.searchParams.get('method'), 'filemanager');
  assert.equal(delUrl.searchParams.get('opera'), 'delete');
  assert.equal(delUrl.searchParams.get('access_token'), 'access-token');
  const delBody = new URLSearchParams(String(del.body));
  assert.equal(delBody.get('async'), '0');
  assert.equal(delBody.get('filelist'), JSON.stringify(['/apps/obsidian-dual-sync/notes/a.md']));

  await provider.write('notes/a.md', enc('v2'), { overwrite: true });
  assert.equal(http.requests.filter((r) => r.url.includes('method=filemanager')).length, 2);
  assert.ok(http.requests.some((r) => r.url.includes('method=precreate')));
});

test('delete reports actionable details when Baidu returns error_code instead of errno', async () => {
  const http = new MockHttp(() => ({
    status: 403,
    body: { error_code: 116, error_msg: 'invalid access_token' },
  }));
  const provider = new BaiduCloudProvider(http, providerOptions());
  await assert.rejects(
    () => provider.delete('同步插件测试/你好.md'),
    (error: unknown) => error instanceof Error
      && error.message.includes('同步插件测试/你好.md')
      && !error.message.includes('errno undefined')
      && error.message.includes('error_code 116')
      && error.message.includes('invalid access_token'),
  );
});

test('delete surfaces per-file failure even when total errno is 0', async () => {
  const http = new MockHttp(() => ({
    body: { errno: 0, info: [{ path: '/apps/obsidian-dual-sync/notes/a.md', errno: 31066 }] },
  }));
  const provider = new BaiduCloudProvider(http, providerOptions());
  await provider.delete('notes/a.md');
  assert.equal(http.requests.length, 1, '31066 means the file is already absent');

  const failing = new MockHttp(() => ({
    body: { errno: 0, info: [{ path: '/apps/obsidian-dual-sync/notes/a.md', errno: 20020 }] },
  }));
  await assert.rejects(
    () => new BaiduCloudProvider(failing, providerOptions()).delete('notes/a.md'),
    /errno 20020/,
  );
});

test('read resolves dlink and validates downloaded length', async () => {
  const root = '/apps/obsidian-dual-sync';
  const dlink = 'https://d.pcs.baidu.com/file/abc?fid=1';
  const http = new MockHttp((request) => {
    if (request.url.includes('method=list')) {
      return { body: { errno: 0, list: [{ fs_id: 7, path: `${root}/objects/aa/x.blob`, size: 5, isdir: 0 }] } };
    }
    if (request.url.includes('method=filemetas')) return { body: { errno: 0, list: [{ fs_id: 7, dlink }] } };
    if (request.url.startsWith(dlink)) return { body: 'hello' };
    throw new Error(`unexpected request: ${request.url}`);
  });
  const provider = new BaiduCloudProvider(http, providerOptions());
  assert.equal(new TextDecoder().decode(await provider.read('objects/aa/x.blob')), 'hello');
});

test('ensureRoot explains errno 20020 when root does not match the registered app name', async () => {
  const http = new MockHttp(() => ({ body: { errno: 20020 } }));
  const provider = new BaiduCloudProvider(http, providerOptions({ remoteBasePath: '/apps/obsidian' }));
  await assert.rejects(
    () => provider.ensureRoot(),
    (error: unknown) => error instanceof Error
      && error.message.includes('20020')
      && error.message.includes('应用名称'),
  );
});

test('superfile2 chunk upload uses 120s timeout and retries timeouts/5xx but not business errno', async () => {
  let chunks = 0;
  const http = new MockHttp((request) => {
    if (request.url.includes('method=precreate')) {
      return { body: { errno: 0, return_type: 1, uploadid: 'u-2', block_list: [0] } };
    }
    if (request.url.includes('pcs.baidu.com')) {
      chunks += 1;
      if (chunks === 1) throw new Error('网络请求失败（POST pcs.baidu.com/rest/2.0/pcs/superfile2）：请求超时（120 秒）');
      if (chunks === 2) return { status: 502, body: '<html>bad gateway</html>' };
      return { body: { errno: 0 } };
    }
    if (request.url.includes('method=create')) return { body: { errno: 0, fs_id: 100 } };
    throw new Error(`unexpected request: ${request.url}`);
  });
  const provider = new BaiduCloudProvider(http, providerOptions({ retryDelayMs: 0 }));
  await provider.write('notes/a.md', enc('chunk retry test'));
  assert.equal(chunks, 3, 'transient timeout and 502 are retried');
  for (const request of http.requests.filter((r) => r.url.includes('pcs.baidu.com'))) {
    assert.equal(request.timeoutMs, 120_000, 'superfile2 chunks need a longer timeout');
  }

  let errnoChunks = 0;
  const failing = new MockHttp((request) => {
    if (request.url.includes('method=precreate')) {
      return { body: { errno: 0, return_type: 1, uploadid: 'u-3', block_list: [0] } };
    }
    if (request.url.includes('pcs.baidu.com')) {
      errnoChunks += 1;
      return { body: { errno: 31045 } };
    }
    throw new Error(`unexpected request: ${request.url}`);
  });
  await assert.rejects(
    () => new BaiduCloudProvider(failing, providerOptions({ retryDelayMs: 0 })).write('notes/a.md', enc('x')),
    /31045/,
  );
  assert.equal(errnoChunks, 1, 'Baidu business errno must not be retried');
});

test('superfile2 ranged download uses 120s timeout and retries transient HTTP errors', async () => {
  const root = '/apps/obsidian-dual-sync';
  const dlink = 'https://d.pcs.baidu.com/file/big?fid=9';
  const big = new Uint8Array(2 * 1024 * 1024 + 5);
  big.fill(7);
  let rangeCalls = 0;
  const http = new MockHttp((request) => {
    if (request.url.includes('method=list')) {
      return { body: { errno: 0, list: [{ fs_id: 9, path: `${root}/notes/big.bin`, size: big.byteLength, isdir: 0 }] } };
    }
    if (request.url.includes('method=filemetas')) return { body: { errno: 0, list: [{ fs_id: 9, dlink }] } };
    if (request.url.startsWith(dlink)) {
      rangeCalls += 1;
      if (rangeCalls === 1) return { status: 503, body: 'service unavailable' };
      const match = /bytes=(\d+)-(\d+)/.exec(request.headers?.Range ?? '');
      const start = match ? Number(match[1]) : 0;
      const end = match ? Math.min(Number(match[2]), big.byteLength - 1) : big.byteLength - 1;
      return {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${big.byteLength}` },
        body: big.subarray(start, end + 1),
      };
    }
    throw new Error(`unexpected request: ${request.url}`);
  });
  const provider = new BaiduCloudProvider(http, providerOptions({ retryDelayMs: 0 }));
  const downloaded = await provider.read('notes/big.bin');
  assert.equal(downloaded.byteLength, big.byteLength);
  assert.deepEqual([...downloaded], [...big]);
  assert.equal(rangeCalls, 3, 'first range 503 is retried, then two ranges complete the file');
  for (const request of http.requests.filter((r) => r.url.startsWith(dlink))) {
    assert.equal(request.timeoutMs, 120_000);
  }
});

test('read reuses short-lived parent listing and invalidates it after write/delete', async () => {
  const root = '/apps/obsidian-dual-sync';
  const dlink = 'https://d.pcs.baidu.com/file/abc?fid=1';
  let listCalls = 0;
  const http = new MockHttp((request) => {
    if (request.url.includes('method=list')) {
      listCalls += 1;
      return { body: { errno: 0, list: [
        { fs_id: 7, path: `${root}/objects/aa/x.blob`, size: 5, isdir: 0 },
        { fs_id: 8, path: `${root}/objects/aa/y.blob`, size: 5, isdir: 0 },
      ] } };
    }
    if (request.url.includes('method=filemetas')) return { body: { errno: 0, list: [{ fs_id: 7, dlink }] } };
    if (request.url.startsWith(dlink)) return { body: 'hello' };
    if (request.url.includes('method=precreate')) return { body: { errno: 0, return_type: 2 } };
    if (request.url.includes('opera=delete')) return { body: { errno: 0 } };
    throw new Error(`unexpected request: ${request.url}`);
  });
  const provider = new BaiduCloudProvider(http, providerOptions());
  assert.equal(new TextDecoder().decode(await provider.read('objects/aa/x.blob')), 'hello');
  assert.equal(new TextDecoder().decode(await provider.read('objects/aa/x.blob')), 'hello');
  assert.equal(listCalls, 1, 'parent listing is reused within TTL');

  await provider.write('objects/aa/z.blob', enc('hello'));
  assert.equal(new TextDecoder().decode(await provider.read('objects/aa/x.blob')), 'hello');
  assert.equal(listCalls, 2, 'write invalidates cached parent listing');

  await provider.delete('objects/aa/x.blob');
  assert.equal(new TextDecoder().decode(await provider.read('objects/aa/x.blob')), 'hello');
  assert.equal(listCalls, 3, 'delete invalidates cached parent listing');
});
