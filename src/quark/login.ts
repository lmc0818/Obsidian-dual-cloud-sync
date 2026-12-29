import { hasAsciiControl } from '../paths.ts';
import { assertAllowedUrl, extractSetCookieValues } from '../provider.ts';
import type { HttpRequester } from '../types.ts';

const UOP_ORIGIN = 'https://uop.quark.cn';
const PAN_ORIGIN = 'https://pan.quark.cn';
const QR_LOGIN_URL = 'https://su.quark.cn/4_eMHBJ';
const CLIENT_ID = '532';
const API_VERSION = '1.2';
const QR_LIFETIME_MS = 5 * 60 * 1000;
const LOGIN_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/3.14.2 Chrome/112.0.5615.165 Electron/24.1.3.8 Safari/537.36 Channel/pckk_other_ch';

export interface QuarkQrSession {
  token: string;
  qrUrl: string;
  createdAt: number;
  expiresAt: number;
}

export type QuarkQrPollResult =
  | { state: 'pending' }
  | { state: 'expired' }
  | { state: 'cancelled' }
  | { state: 'approved'; serviceTicket: string };

const COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,96}$/;

/** Normalize a manually pasted Cookie header, keeping only Quark session cookies. */
export function normalizeQuarkCookie(input: string): string | undefined {
  let raw = input.trim();
  if (/^cookie\s*:/i.test(raw)) raw = raw.replace(/^cookie\s*:/i, '').trim();
  if (!raw || /[\r\n]/.test(raw)) return undefined;
  const values = new Map<string, string>();
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!/^__[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) || !COOKIE_NAME.test(name) || !value || hasAsciiControl(value)) {
      continue;
    }
    values.set(name, value);
  }
  return (values.has('__pus') || values.has('__puus'))
    ? Array.from(values, ([name, value]) => `${name}=${value}`).join('; ')
    : undefined;
}

/** Session cookie extraction from Quark's HTTPS login response. */
export function extractQuarkCookie(header: string | undefined): string | undefined {
  const values = new Map<string, string>();
  for (const pair of extractSetCookieValues(header)) {
    const separator = pair.indexOf('=');
    if (separator <= 0) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (/^__[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) && value && !hasAsciiControl(value)) {
      values.set(name, value);
    }
  }
  return (values.has('__pus') || values.has('__puus'))
    ? Array.from(values, ([name, value]) => `${name}=${value}`).join('; ')
    : undefined;
}

/** Quark's unofficial web QR login flow (may change without notice). */
export class QuarkQrLogin {
  constructor(private readonly http: HttpRequester) {}

  async createSession(now = Date.now()): Promise<QuarkQrSession> {
    const url = new URL(`${UOP_ORIGIN}/cas/ajax/getTokenForQrcodeLogin`);
    url.searchParams.set('client_id', CLIENT_ID);
    url.searchParams.set('v', API_VERSION);
    url.searchParams.set('request_id', randomId());
    const envelope = await this.requestJson(url.toString());
    if (statusCode(envelope) !== 2000000) throw new Error('夸克未能创建登录二维码');
    const token = findString(envelope, ['token']);
    if (!token || token.length > 1024 || hasAsciiControl(token)) throw new Error('夸克未返回有效二维码凭据');
    const qrUrl = new URL(QR_LOGIN_URL);
    qrUrl.searchParams.set('token', token);
    qrUrl.searchParams.set('client_id', CLIENT_ID);
    qrUrl.searchParams.set('ssb', 'weblogin');
    qrUrl.searchParams.set('uc_param_str', '');
    qrUrl.searchParams.set('uc_biz_str', 'S:custom|OPT:SAREA@0|OPT:IMMERSIVE@1|OPT:BACK_BTN_STYLE@0');
    return { token, qrUrl: qrUrl.toString(), createdAt: now, expiresAt: now + QR_LIFETIME_MS };
  }

  async poll(session: QuarkQrSession): Promise<QuarkQrPollResult> {
    if (session.expiresAt <= Date.now()) return { state: 'expired' };
    const url = new URL(`${UOP_ORIGIN}/cas/ajax/getServiceTicketByQrcodeToken`);
    url.searchParams.set('client_id', CLIENT_ID);
    url.searchParams.set('v', API_VERSION);
    url.searchParams.set('token', session.token);
    url.searchParams.set('request_id', randomId());
    const envelope = await this.requestJson(url.toString());
    const status = statusCode(envelope);
    if (status === 50004001) return { state: 'pending' };
    if (status === 50004002) return { state: 'expired' };
    if (status === 50004004) return { state: 'cancelled' };
    if (status !== 2000000) throw new Error('夸克二维码登录检查失败');
    const ticket = findString(envelope, ['service_ticket', 'serviceTicket']);
    if (!ticket || ticket.length > 2048 || hasAsciiControl(ticket)) throw new Error('夸克未返回有效登录票据');
    return { state: 'approved', serviceTicket: ticket };
  }

  async exchangeTicket(serviceTicket: string): Promise<string> {
    if (!serviceTicket || serviceTicket.length > 2048 || hasAsciiControl(serviceTicket)) {
      throw new Error('夸克登录票据无效');
    }
    const url = new URL(`${PAN_ORIGIN}/account/info`);
    url.searchParams.set('st', serviceTicket);
    url.searchParams.set('lw', 'scan');
    url.searchParams.set('fr', 'pc');
    url.searchParams.set('platform', 'pc');
    assertAllowedUrl(url.toString(), ['pan.quark.cn']);
    const response = await this.http.request({
      url: url.toString(),
      method: 'GET',
      headers: {
        Accept: 'application/json, text/plain, */*',
        Origin: PAN_ORIGIN,
        Referer: `${PAN_ORIGIN}/`,
        'User-Agent': LOGIN_USER_AGENT,
      },
    });
    if (response.status < 200 || response.status >= 300) throw new Error('夸克登录凭据交换失败');
    const raw = response.text();
    if (raw.includes('"success":false') || raw.includes('"status":"error"')) {
      throw new Error('夸克登录票据无效或已过期');
    }
    const cookie = extractQuarkCookie(response.headers['set-cookie'] ?? response.headers['Set-Cookie']);
    if (!cookie) throw new Error('夸克未返回可用会话 Cookie，请改用手动粘贴 Cookie 登录');
    return cookie;
  }

  private async requestJson(url: string): Promise<Record<string, unknown>> {
    assertAllowedUrl(url, ['uop.quark.cn']);
    const response = await this.http.request({
      url,
      method: 'GET',
      headers: {
        Accept: 'application/json, text/plain, */*',
        Origin: UOP_ORIGIN,
        Referer: `${PAN_ORIGIN}/`,
        'User-Agent': LOGIN_USER_AGENT,
      },
    });
    if (response.status < 200 || response.status >= 300) throw new Error('夸克二维码登录请求失败');
    try {
      const value = JSON.parse(response.text()) as unknown;
      return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    } catch {
      throw new Error('夸克二维码登录响应无法解析');
    }
  }
}

function randomId(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function statusCode(envelope: Record<string, unknown>): number | undefined {
  for (const candidate of [envelope.status, envelope.code, (envelope.data as Record<string, unknown> | undefined)?.status]) {
    const num = typeof candidate === 'number' ? candidate : typeof candidate === 'string' && /^\d{1,12}$/.test(candidate) ? Number(candidate) : NaN;
    if (Number.isSafeInteger(num)) return num;
  }
  return undefined;
}

function findString(envelope: Record<string, unknown>, keys: string[]): string | undefined {
  const queue: unknown[] = [envelope];
  for (let i = 0; i < queue.length && i < 64; i += 1) {
    const value = queue[i];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const [key, candidate] of Object.entries(value as Record<string, unknown>)) {
      if (keys.includes(key) && typeof candidate === 'string' && candidate.trim()) return candidate.trim();
      if (candidate && typeof candidate === 'object') queue.push(candidate);
    }
  }
  return undefined;
}
