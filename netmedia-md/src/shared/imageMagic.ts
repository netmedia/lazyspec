// Image format sniffing by leading bytes (pure): export embeds a file only when its content is really an image.
const ascii = (b: Uint8Array, at: number, s: string) => s.length + at <= b.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

/** The MIME type the bytes really are (png, jpeg, gif, webp, bmp, svg text), or undefined. */
export function sniffImage(b: Uint8Array): string | undefined {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 'PNG\r\n') && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return 'image/gif';
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'image/webp';
  if (ascii(b, 4, 'ftyp') && (ascii(b, 8, 'avif') || ascii(b, 8, 'avis'))) return 'image/avif';
  if (ascii(b, 0, 'BM') && b.length >= 14) return 'image/bmp';
  let text = Buffer.from(b.subarray(0, 4096)).toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.trimStart();
  if (text.startsWith('<?xml') || text.startsWith('<')) return /<svg[\s>]/i.test(text) ? 'image/svg+xml' : undefined;
  return undefined;
}
