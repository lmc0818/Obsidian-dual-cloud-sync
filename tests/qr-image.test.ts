import assert from 'node:assert/strict';
import test from 'node:test';
import { createQrDataUrl } from '../src/qr-image.ts';

test('QR image is a scannable GIF data URL for a Quark login link', () => {
  const url = 'https://su.quark.cn/4_eMHBJ?token=sta34633fdl2s&client_id=532';
  const dataUrl = createQrDataUrl(url);
  assert.match(dataUrl, /^data:image\/gif;base64,[A-Za-z0-9+/=]+$/);
  assert.ok(dataUrl.length > 200);
  assert.notEqual(createQrDataUrl(url), createQrDataUrl(`${url}x`), 'different links must produce different QR codes');
});

test('QR image rejects empty, non-ASCII and oversized input', () => {
  assert.throws(() => createQrDataUrl(''), /无效/);
  assert.throws(() => createQrDataUrl('https://example.com/中文'), /ASCII/);
  assert.throws(() => createQrDataUrl('a'.repeat(2049)), /无效/);
});
