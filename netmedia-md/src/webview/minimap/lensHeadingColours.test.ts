// Heading contrast tests for light, dark and high-contrast lens backgrounds.
import { expect, it } from 'vitest';
import { headingColourReader, resolveHeadingColours } from './lensHeadingColours';

function contrast(fg: string, backdrop: string, opacity: number, behind: number): number {
  const [r, g, b, a = 1] = fg.match(/[\d.]+/g)!.map(Number);
  const bg = backdrop.match(/\d+/g)!.map(value => Number(value) * opacity + behind * (1 - opacity));
  const light = (colours: number[]) => colours.reduce((sum, channel, i) => {
    const s = channel / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4);
  }, .05);
  const ink = light([r, g, b].map((value, i) => value * a + bg[i] * (1 - a)));
  const paper = light(bg);
  return Math.max(ink, paper) / Math.min(ink, paper);
}

it.each([
  { paper: [255, 255, 255, 1], ink: [31, 35, 40, 1], muted: [101, 109, 118, 1] },
  { paper: [30, 30, 30, 1], ink: [212, 212, 212, 1], muted: [157, 157, 157, 1] },
  { paper: [0, 0, 0, 1], ink: [255, 255, 255, 1], muted: [255, 255, 255, .45] },
] as const)('keeps document ink and makes muted ink pass AA over dark and light marks on $paper', ({ paper, ink, muted }) => {
  const colours = resolveHeadingColours(paper, ink, muted, ink);
  expect(colours.ink).toBe(`rgba(${ink.join(', ')})`);
  expect(colours.opacity).toBe(.85);
  for (const behind of [0, 255]) {
    expect(contrast(colours.ink, colours.backdrop, colours.opacity, behind)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colours.muted, colours.backdrop, colours.opacity, behind)).toBeGreaterThanOrEqual(4.5);
  }
});

it('falls back to editor ink and raises backdrop opacity if a mid-tone theme needs it', () => {
  const colours = resolveHeadingColours([119, 119, 119, 1], [116, 116, 116, 1], [110, 110, 110, 1], [0, 0, 0, 1]);
  expect(colours.ink).toBe('rgba(0, 0, 0, 1)');
  expect(colours.opacity).toBe(1);
  expect(contrast(colours.muted, colours.backdrop, colours.opacity, 255)).toBeGreaterThanOrEqual(4.5);
});

it('reads computed opaque sRGB without a canvas readback', () => {
  const read = headingColourReader();
  expect(read('rgb(127, 0, 250)', [0, 0, 0, 1])).toEqual([127, 0, 250, 1]);
});
