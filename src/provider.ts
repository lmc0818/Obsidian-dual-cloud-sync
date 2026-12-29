import type { CloudProvider, HttpRequester, ProviderId } from './types.ts';

/** Reject non-HTTPS URLs and unexpected hosts before sending credentials. */
export function assertAllowedUrl(url: string, allowedHosts: readonly string[], allowedSuffixes: readonly string[] = []): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('云盘请求 URL 无效');
  }
  if (parsed.protocol !== 'https:') throw new Error('云盘请求必须使用 HTTPS');
  if (parsed.username || parsed.password || parsed.port) throw new Error('云盘请求主机不在允许列表');
  const host = parsed.hostname.toLowerCase();
  const allowed = allowedHosts.some((name) => host === name.toLowerCase())
    || allowedSuffixes.some((suffix) => host.endsWith(suffix.toLowerCase()));
  if (!allowed) throw new Error(`云盘请求主机不在允许列表：${host}`);
  return parsed;
}

export function buildFormUrlEncoded(values: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) params.set(key, value);
  return params.toString();
}

export function extractSetCookieValues(header: string | undefined): string[] {
  if (!header) return [];
  return header
    .split(/[\r\n]+/)
    .flatMap((line) => line.split(/,\s*(?=[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/))
    .map((line) => line.split(';')[0]?.trim() ?? '')
    .filter((pair) => /^[!#$%&'*+.^_`|~0-9A-Za-z-]+=/.test(pair));
}

export function utf8ToBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export interface ProviderFactoryOptions {
  baiduCredentials: {
    appKey: string;
    secretKey: string;
    accessToken: string;
    refreshToken: string;
    tokenExpiresAt: number;
    remoteBasePath: string;
    onTokenRefreshed?: (tokens: { accessToken: string; refreshToken: string; expiresAt: number }) => Promise<void>;
  };
  quarkCredentials: {
    cookie: string;
    remoteDirName: string;
    onCookieRefreshed?: (cookie: string) => Promise<void>;
  };
}

export type ProviderFactory = (
  id: ProviderId,
  http: HttpRequester,
  options: ProviderFactoryOptions,
) => CloudProvider;
