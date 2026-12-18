// Resolve readable heading ink against the lens backdrop, including the marks underneath it.
type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];
const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const MIN_CONTRAST = 4.5;

export interface LensHeadingColours { ink: string; muted: string; backdrop: string; opacity: number }

function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  const blend = (i: 0 | 1 | 2) => from[i] + (to[i] - from[i]) * amount;
  return [blend(0), blend(1), blend(2)];
}

function luminance([r, g, b]: Rgb): number {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  };
  return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
}

export function resolveHeadingColours(paper: Rgba, heading: Rgba, description: Rgba, editor: Rgba): LensHeadingColours {
  const background = mix(luminance([paper[0], paper[1], paper[2]]) < .18 ? BLACK : WHITE,
    [paper[0], paper[1], paper[2]], paper[3]);
  const rgb = (colour: Rgb) => `rgb(${colour.map(Math.round).join(', ')})`;
  let opacity = .85;
  let behind = [mix(BLACK, background, opacity), mix(WHITE, background, opacity)];
  const contrast = (ink: Rgb, alpha = 1) => Math.min(...behind.map(bg => {
    const light = luminance(mix(bg, ink, alpha)) + .05;
    const base = luminance(bg) + .05;
    return Math.max(light, base) / Math.min(light, base);
  }));
  // Mid-tone themes may need a solid backdrop to keep contrast over both dark and light marks.
  if (Math.max(contrast(BLACK), contrast(WHITE)) < MIN_CONTRAST) {
    opacity = 1;
    behind = [background];
  }
  const pole = contrast(BLACK) > contrast(WHITE) ? BLACK : WHITE;
  const readable = ([r, g, b, alpha]: Rgba) => contrast([r, g, b], alpha) >= MIN_CONTRAST;
  const css = ([r, g, b, alpha]: Rgba) => `rgba(${r}, ${g}, ${b}, ${alpha})`;
  const adjusted = ([r, g, b]: Rgba) => {
    // Keep as much of the theme's hue as contrast allows, checking the rounded canvas colour.
    let low = 0, high = 256;
    while (high - low > 1) {
      const mid = (low + high) >>> 1;
      const [red, green, blue] = mix([r, g, b], pole, mid / 256);
      if (contrast([Math.round(red), Math.round(green), Math.round(blue)]) >= MIN_CONTRAST) high = mid;
      else low = mid;
    }
    return rgb(mix([r, g, b], pole, high / 256));
  };
  const ink = readable(heading) ? css(heading) : readable(editor) ? css(editor) : adjusted(heading);
  return { ink, muted: readable(description) ? css(description) : adjusted(description), backdrop: rgb(background), opacity };
}

/** Use the canvas colour space for computed CSS colours, including color-mix and wide-gamut values. */
export function headingColourReader() {
  let ctx: CanvasRenderingContext2D | null | undefined;
  return (css: string, fallback: Rgba): Rgba => {
    if (!css) return fallback;
    // Computed opaque sRGB already has the exact bytes that the pixel readback would return.
    const rgb = /^rgb\((\d{1,3}), (\d{1,3}), (\d{1,3})\)$/.exec(css);
    if (rgb && +rgb[1] <= 255 && +rgb[2] <= 255 && +rgb[3] <= 255) return [+rgb[1], +rgb[2], +rgb[3], 1];
    if (ctx === undefined) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!ctx) return fallback;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = 'transparent';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, alpha / 255];
  };
}
