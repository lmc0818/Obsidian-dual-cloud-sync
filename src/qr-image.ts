import qrcode from 'qrcode-generator';

/** Render a scannable QR image (GIF data URL) without DOM or canvas dependencies. */
export function createQrDataUrl(content: string, cellSize = 5): string {
  if (!content || content.length > 2048) throw new Error('二维码内容无效');
  for (let i = 0; i < content.length; i += 1) {
    const code = content.charCodeAt(i);
    if (code < 32 || code > 126) throw new Error('二维码内容必须为 ASCII 字符');
  }
  const qr = qrcode(0, 'M');
  qr.addData(content, 'Byte');
  qr.make();
  return qr.createDataURL(cellSize, 4);
}
