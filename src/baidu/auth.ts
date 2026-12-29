import { assertAllowedUrl, buildFormUrlEncoded } from '../provider.ts';
import type { HttpRequester } from '../types.ts';

const OAUTH_HOSTS = ['openapi.baidu.com'];
const TOKEN_URL = 'https://openapi.baidu.com/oauth/2.0/token';
const AUTHORIZE_URL = 'https://openapi.baidu.com/oauth/2.0/authorize';

export interface BaiduTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope?: string;
}

export class BaiduAuthenticationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BaiduAuthenticationError';
  }
}

export function getBaiduAuthorizationUrl(appKey: string, redirectUri = 'oob'): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', appKey.trim());
  url.searchParams.set('redirect_uri', redirectUri.trim());
  url.searchParams.set('scope', 'basic,netdisk');
  url.searchParams.set('display', 'page');
  return url.toString();
}

async function postToken(body: Record<string, string>, http: HttpRequester): Promise<BaiduTokens> {
  assertAllowedUrl(TOKEN_URL, OAUTH_HOSTS);
  const response = await http.request({
    url: TOKEN_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: buildFormUrlEncoded(body),
  });
  const data = response.json() as Record<string, unknown>;
  if (data.error) {
    throw new BaiduAuthenticationError(`百度授权失败：${String(data.error_description ?? data.error)}`);
  }
  if (typeof data.access_token !== 'string' || !data.access_token) {
    throw new BaiduAuthenticationError('百度未返回有效 Access Token');
  }
  const expiresIn = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 2592000;
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
    expiresAt: Date.now() + expiresIn * 1000,
    ...(typeof data.scope === 'string' ? { scope: data.scope } : {}),
  };
}

export function exchangeBaiduCode(
  code: string,
  appKey: string,
  secretKey: string,
  http: HttpRequester,
  redirectUri = 'oob',
): Promise<BaiduTokens> {
  return postToken({
    grant_type: 'authorization_code',
    code: code.trim(),
    client_id: appKey.trim(),
    client_secret: secretKey.trim(),
    redirect_uri: redirectUri.trim(),
  }, http);
}

export function refreshBaiduToken(
  refreshToken: string,
  appKey: string,
  secretKey: string,
  http: HttpRequester,
): Promise<BaiduTokens> {
  return postToken({
    grant_type: 'refresh_token',
    refresh_token: refreshToken.trim(),
    client_id: appKey.trim(),
    client_secret: secretKey.trim(),
  }, http);
}
