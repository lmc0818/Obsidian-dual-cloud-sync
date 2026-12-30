import { requestUrl } from 'obsidian';
import type { HttpRequest, HttpResponse, HttpRequester } from './types.ts';

/** Shared HTTP adapter over Obsidian's cross-platform requestUrl API. */
export class ObsidianHttpRequester implements HttpRequester {
  async request(request: HttpRequest): Promise<HttpResponse> {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      // Obsidian/Electron computes Content-Length for binary bodies itself;
      // setting it manually causes net::ERR_INVALID_ARGUMENT on desktop.
      if (name.toLowerCase() === 'content-length') continue;
      const clean = value.replace(/[\r\n\0]/g, '');
      if (clean) headers[name] = clean;
    }
    const timeoutMs = request.timeoutMs ?? 30_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let response;
    try {
      response = await Promise.race([
        requestUrl({
          url: request.url,
          method: request.method,
          headers,
          body: request.body instanceof Uint8Array
            ? request.body.slice().buffer
            : request.body,
          throw: request.throw ?? false,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）`)), timeoutMs);
        }),
      ]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`网络请求失败（${request.method} ${describeUrl(request.url)}）：${reason}`);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    const responseHeaders: Record<string, string> = {};
    for (const [name, value] of Object.entries(response.headers ?? {})) {
      responseHeaders[name.toLowerCase()] = String(value);
    }
    const data = new Uint8Array(response.arrayBuffer);
    return {
      status: response.status,
      headers: responseHeaders,
      data,
      text: () => new TextDecoder().decode(data),
      json: () => JSON.parse(new TextDecoder().decode(data)) as unknown,
    };
  }
}

/** Keep URLs readable in errors without leaking signed query parameters. */
function describeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.host}${url.pathname}`;
  } catch {
    return raw.slice(0, 120);
  }
}
