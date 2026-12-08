import { describe, expect, it } from 'vitest';
import { sniffImage } from './imageMagic';

const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
describe('sniffImage', () => {
  it('recognises the supported formats', () => {
    expect(sniffImage(bytes('\x89PNG\r\n\x1a\n....'))).toBe('image/png');
    expect(sniffImage(bytes('\xff\xd8\xff\xe0'))).toBe('image/jpeg');
    expect(sniffImage(bytes('GIF89a....'))).toBe('image/gif');
    expect(sniffImage(bytes('RIFF....WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(bytes('\0\0\0\x1cftypavif'))).toBe('image/avif');
    expect(sniffImage(bytes('\0\0\0\x1cftypavis'))).toBe('image/avif');
    expect(sniffImage(bytes('BM' + '\0'.repeat(20)))).toBe('image/bmp');
    expect(sniffImage(bytes('<?xml version="1.0"?><svg xmlns="x"></svg>'))).toBe('image/svg+xml');
    expect(sniffImage(bytes('<svg width="1"></svg>'))).toBe('image/svg+xml');
  });
  it('rejects other content', () => {
    expect(sniffImage(bytes('root:x:0:0:root'))).toBeUndefined();
    expect(sniffImage(bytes('<html><body></body></html>'))).toBeUndefined();
    expect(sniffImage(new Uint8Array())).toBeUndefined();
  });
});
