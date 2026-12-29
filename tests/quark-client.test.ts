import assert from 'node:assert/strict';
import test from 'node:test';
import { QuarkCloudProvider } from '../src/quark/client.ts';
import { extractQuarkCookie, normalizeQuarkCookie, QuarkQrLogin } from '../src/quark/login.ts';
import type { HttpRequest, HttpResponse, HttpRequester } from '../src/types.ts';

class MockHttp implements HttpRequester {
  readonly requests: HttpRequest[] = [];
  constructor(private readonly handler: (request: HttpRequest) => { status?: number; body: unknown; headers?: Record<string, string> }) {}
  async request(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    const result = this.handler(request);
    const text = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
    const data = request.responseKind === 'arraybuffer'
      ? new TextEncoder().encode(request.url.endsWith('/file-content') ? 'quark-data' : text)
      : new TextEncoder().encode(text);
    return {
      status: result.status ?? 200,
      headers: result.headers ?? {},
      data,
      text: () => text,
      json: () => JSON.parse(text) as unknown,
    };
  }
}

const ok = (data: unknown) => ({ code: 0, status: 200, data });

const clientOptions = () => ({
  cookie: '__pus=session; __puus=uid',
  remoteDirName: 'Obsidian Dual Sync',
});

test('Cookie normalization keeps only Quark session cookies', () => {
  assert.equal(
    normalizeQuarkCookie('Cookie: __pus=abc; __puus=def; _ga=tracking'),
    '__pus=abc; __puus=def',
  );
  assert.equal(normalizeQuarkCookie('_ga=tracking'), undefined);
  assert.equal(extractQuarkCookie('__pus=abc; Path=/, __puus=def; Max-Age=3600'), '__pus=abc; __puus=def');
});

test('QR login state machine parses pending, approved and session cookies', async () => {
  let pollCount = 0;
  const http = new MockHttp((request) => {
    if (request.url.includes('getTokenForQrcodeLogin')) return { body: { status: 2000000, data: { token: 'qr-token' } } };
    if (request.url.includes('getServiceTicketByQrcodeToken')) {
      pollCount += 1;
      return { body: pollCount === 1 ? { status: 50004001 } : { status: 2000000, data: { service_ticket: 'st-1' } } };
    }
    if (request.url.includes('/account/info')) {
      return { body: { user_id: 12 }, headers: { 'set-cookie': '__pus=abc; Path=/, __puus=def; Path=/' } };
    }
    throw new Error(`unexpected request: ${request.url}`);
  });
  const login = new QuarkQrLogin(http);
  const session = await login.createSession();
  assert.equal(session.token, 'qr-token');
  assert.match(session.qrUrl, /su\.quark\.cn/);
  assert.equal((await login.poll(session)).state, 'pending');
  const approved = await login.poll(session);
  assert.deepEqual(approved, { state: 'approved', serviceTicket: 'st-1' });
  assert.equal(await login.exchangeTicket('st-1'), '__pus=abc; __puus=def');
});

test('checkConnection, ensureRoot and listAll traverse Quark folders', async () => {
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.hostname === 'pan.quark.cn') return { body: { user_id: 77, nickname: 'quark-user' } };
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    const pdir = url.searchParams.get('pdir_fid');
    if (pdir === '0') return { body: ok({ total: 0, list: [] }) };
    if (pdir === 'root-fid') {
      return { body: ok({ total: 2, list: [
        { fid: 'dir-1', file_name: 'notes', dir: 1, size: 0 },
        { fid: 'file-1', file_name: 'readme.md', dir: 0, size: 5 },
      ] }) };
    }
    if (pdir === 'dir-1') return { body: ok({ total: 1, list: [{ fid: 'file-2', file_name: 'a.md', dir: 0, size: 3 }] }) };
    throw new Error(`unexpected pdir: ${pdir}`);
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  assert.deepEqual(await provider.checkConnection(), { accountId: '77', displayName: 'quark-user' });
  assert.equal(await provider.ensureRoot(), 'root-fid');
  const files = await provider.listAll();
  assert.deepEqual(files.map((f) => f.path).sort(), ['notes/a.md', 'readme.md']);
});

/** Minimal Quark folder tree used by provider-level tests. */
function mockDrive(extra: (request: HttpRequest, url: URL) => { status?: number; body: unknown; headers?: Record<string, string> } | undefined) {
  return new MockHttp((request) => {
    const url = new URL(request.url);
    const custom = extra?.(request, url);
    if (custom) return custom;
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    const pdir = url.searchParams.get('pdir_fid');
    if (pdir === '0') return { body: ok({ total: 0, list: [] }) };
    if (pdir === 'root-fid') return { body: ok({ total: 0, list: [] }) };
    throw new Error(`unexpected request: ${request.url}`);
  });
}

test('write uses instant upload when pre-upload reports finished', async () => {
  let uploaded = false;
  const http = mockDrive((request, url) => {
    if (url.pathname.endsWith('/file/upload/pre')) return { body: ok({ finish: true, fid: 'f-1', task_id: 't-1', obj_key: 'obj-1' }) };
    if (url.pathname.endsWith('/file/upload/finish')) {
      uploaded = true;
      return { body: ok({}) };
    }
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: ok(uploaded
        ? { total: 1, list: [{ fid: 'f-1', file_name: 'a.blob', dir: 0, size: 4 }] }
        : { total: 0, list: [] }) };
    }
    return undefined;
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  await provider.write('a.blob', new TextEncoder().encode('data'));
  assert.ok(http.requests.some((r) => r.url.includes('/file/upload/pre')));
  assert.ok(http.requests.some((r) => r.url.includes('/file/upload/finish')));
});

test('write signs and completes OSS multipart upload for new content', async () => {
  const content = new TextEncoder().encode('x'.repeat(20));
  let uploaded = false;
  const http = mockDrive((request, url) => {
    if (url.pathname.endsWith('/file/upload/pre')) {
      return { body: ok({
        task_id: 'task', auth_info: 'auth', obj_key: 'path/to/obj', bucket: 'bucket-1',
        upload_id: 'upload-1', upload_url: 'pds.quark.cn', callback: '{}',
      }) };
    }
    if (url.pathname.endsWith('/file/update/hash')) return { body: ok({}) };
    if (url.pathname.endsWith('/file/upload/auth')) return { body: ok({ auth_key: 'signature' }) };
    if (url.hostname === 'bucket-1.pds.quark.cn') {
      return { status: 200, body: '', headers: { etag: '"abcdef1234"' } };
    }
    if (url.pathname.endsWith('/file/upload/finish')) {
      uploaded = true;
      return { body: ok({}) };
    }
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: ok(uploaded
        ? { total: 1, list: [{ fid: 'f-2', file_name: 'b.blob', dir: 0, size: content.byteLength }] }
        : { total: 0, list: [] }) };
    }
    return undefined;
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  await provider.write('b.blob', content);
  const puts = http.requests.filter((r) => r.method === 'PUT');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].headers?.Authorization, 'signature');
  const posts = http.requests.filter((r) => r.method === 'POST' && r.url.includes('bucket-1.pds.quark.cn'));
  assert.equal(posts.length, 1, 'multipart upload must be committed');
  // Obsidian/Electron owns Content-Length; setting it manually triggers net::ERR_INVALID_ARGUMENT.
  assert.equal(puts[0].headers?.['Content-Length'], undefined);
  assert.equal(posts[0].headers?.['Content-Length'], undefined);
});

test('read fetches download_url and verifies size', async () => {
  const http = mockDrive((_request, url) => {
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: ok({ total: 1, list: [{ fid: 'f-3', file_name: 'x.blob', dir: 0, size: 10 }] }) };
    }
    if (url.pathname.endsWith('/file/download')) return { body: ok({ list: [{ fid: 'f-3', download_url: 'https://dl-c-sz-u.drive.quark.cn/file-content' }] }) };
    if (url.hostname === 'dl-c-sz-u.drive.quark.cn') return { body: 'quark-data' };
    return undefined;
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  assert.equal(new TextDecoder().decode(await provider.read('x.blob')), 'quark-data');
});

test('read accepts array-shaped download response', async () => {
  const http = mockDrive((_request, url) => {
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: ok({ total: 1, list: [{ fid: 'f-3', file_name: 'x.blob', dir: 0, size: 10 }] }) };
    }
    if (url.pathname.endsWith('/file/download')) {
      return { body: ok([{ fid: 'f-3', download_url: 'https://dl-c-sz-u.drive.quark.cn/file-content' }]) };
    }
    if (url.hostname === 'dl-c-sz-u.drive.quark.cn') return { body: 'quark-data' };
    return undefined;
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  assert.equal(new TextDecoder().decode(await provider.read('x.blob')), 'quark-data');
});

test('read reuses a fresh download_url within the same provider instance', async () => {
  let downloadCalls = 0;
  const http = mockDrive((_request, url) => {
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: ok({ total: 1, list: [{ fid: 'f-3', file_name: 'x.blob', dir: 0, size: 10 }] }) };
    }
    if (url.pathname.endsWith('/file/download')) {
      downloadCalls += 1;
      return { body: ok({ list: [{ fid: 'f-3', download_url: 'https://dl-c-sz-u.drive.quark.cn/file-content' }] }) };
    }
    if (url.hostname === 'dl-c-sz-u.drive.quark.cn') return { body: 'quark-data' };
    return undefined;
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  await provider.read('x.blob');
  await provider.read('x.blob');
  assert.equal(downloadCalls, 1);
});

test('read retries empty download_url and reports a diagnostic reason', async () => {
  let attempts = 0;
  const http = mockDrive((_request, url) => {
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: ok({ total: 1, list: [{ fid: 'f-3', file_name: 'x.blob', dir: 0, size: 10 }] }) };
    }
    if (url.pathname.endsWith('/file/download')) {
      attempts += 1;
      return { body: ok({ list: [{ fid: 'f-3', status: 403 }] }) };
    }
    return undefined;
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  await assert.rejects(() => provider.read('x.blob'), /夸克未返回下载地址.*缺少 download_url/);
  assert.equal(attempts, 3);
});

test('accepts Quark OK code and account info status 2000000', async () => {
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.hostname === 'pan.quark.cn') {
      return { body: { code: 'OK', status: 2000000, data: { user_id: 88, nickname: 'real-user' } } };
    }
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === '0') {
      return { body: { code: 'OK', status: 200, data: { total: 0, list: [] }, metadata: { _total: 0 } } };
    }
    if (url.pathname.endsWith('/file') && request.method === 'POST') {
      return { body: { code: 'OK', status: 200, data: { fid: 'root-fid' } } };
    }
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: { code: 'OK', status: 200, data: { list: [] }, metadata: { _total: 0 } } };
    }
    throw new Error(`unexpected request: ${request.url}`);
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  assert.deepEqual(await provider.checkConnection(), { accountId: '88', displayName: 'real-user' });
  assert.deepEqual(await provider.listAll(), []);
});

test('delete and overwrite use Quark file/delete with action_type=2', async () => {
  let currentFid: string | undefined = 'f-old';
  const http = mockDrive((request, url) => {
    if (url.pathname.endsWith('/file/delete')) {
      currentFid = undefined;
      return { body: ok({ task_id: 'task-del' }) };
    }
    if (url.pathname.endsWith('/file/upload/pre')) {
      currentFid = 'f-new';
      return { body: ok({ finish: true, fid: 'f-new', task_id: 't-1', obj_key: 'obj-1' }) };
    }
    if (url.pathname.endsWith('/file/upload/finish')) return { body: ok({}) };
    if (url.pathname.endsWith('/file/sort') && url.searchParams.get('pdir_fid') === 'root-fid') {
      return { body: ok({ total: currentFid ? 1 : 0, list: currentFid ? [{ fid: currentFid, file_name: 'note.md', dir: 0, size: 3 }] : [] }) };
    }
    return undefined;
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  await provider.write('note.md', new TextEncoder().encode('new'), { overwrite: true });
  const del = http.requests.find((r) => r.url.includes('/file/delete'));
  assert.ok(del, 'overwrite must delete the existing real cloud file first');
  assert.ok(String(del.body).includes('"f-old"'));
  assert.ok(String(del.body).includes('"action_type":2'));
  assert.ok(http.requests.some((r) => r.url.includes('/file/upload/pre')));

  currentFid = 'f-new';
  await provider.delete('note.md');
  assert.equal(http.requests.filter((r) => r.url.includes('/file/delete')).length, 2);
});

test('reads directory total from envelope metadata and page_info', async () => {
  const http = new MockHttp((request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/file') && request.method === 'POST') return { body: ok({ fid: 'root-fid' }) };
    const pdir = url.searchParams.get('pdir_fid');
    if (pdir === '0') return { body: { code: 0, status: 200, metadata: { _total: 0 }, data: { list: [] } } };
    if (pdir === 'root-fid') {
      return { body: { code: 'OK', status: 200, data: { list: [{ fid: 'f-9', file_name: 'note.md', dir: 0, size: 4 }] }, metadata: { _total: 1 } } };
    }
    throw new Error(`unexpected pdir: ${pdir}`);
  });
  const provider = new QuarkCloudProvider(http, clientOptions());
  assert.deepEqual((await provider.listAll()).map((f) => f.path), ['note.md']);
});
