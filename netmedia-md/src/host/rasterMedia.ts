// Read raster dimensions without decoding the image.
export type Media = { data: Buffer; type: 'png' | 'jpg' | 'gif'; width: number; height: number };

export function rasterMedia(data: Buffer): Media | undefined {
  const size = (type: Media['type'], width: number, height: number) =>
    width > 0 && height > 0 && width <= 16384 && height <= 16384 && width * height <= 32_000_000
      ? { data, type, width, height } : undefined;
  if (data.length >= 33 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      data.toString('ascii', 12, 16) === 'IHDR') {
    return size('png', data.readUInt32BE(16), data.readUInt32BE(20));
  }
  if (data.length >= 14 && /^(GIF87a|GIF89a)$/.test(data.toString('ascii', 0, 6))) {
    return size('gif', data.readUInt16LE(6), data.readUInt16LE(8));
  }
  if (data.length < 10 || data.readUInt16BE(0) !== 0xffd8) return;
  for (let i = 2; i + 4 < data.length && data[i] === 0xff;) {
    const marker = data[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xda || marker === 0xd9) return;
    const length = data.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > data.length) return;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 8) {
      return size('jpg', data.readUInt16BE(i + 7), data.readUInt16BE(i + 5));
    }
    i += 2 + length;
  }
}
