// Atkinson Hyperlegible Next (Braille Institute, OFL-1.1, via @fontsource-variable) — chosen for legibility:
// every confusable glyph is distinct (I l 1 | O 0). Bundled as data URLs so it renders identically everywhere
// with no remote loads (CSP: font-src data:). latin + latin-ext cover Croatian (č ć đ š ž). Variable weight 200–800.
import latin from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2';
import latinExt from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-ext-wght-normal.woff2';
import latinItalic from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-italic.woff2';
import latinExtItalic from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-ext-wght-italic.woff2';
import fontFiles from './fontFiles.json';

const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';

const face = (src: string, style: string, range: string) =>
  `@font-face{font-family:'Atkinson Hyperlegible Next';font-style:${style};font-display:block;font-weight:200 800;src:url(${src}) format('woff2-variations');unicode-range:${range}}`;

export const fontFaces = [
  face(latinExt, 'normal', LATIN_EXT),
  face(latin, 'normal', LATIN),
  face(latinExtItalic, 'italic', LATIN_EXT),
  face(latinItalic, 'italic', LATIN),
].join('\n');

// The other reading fonts (and Atkinson Hyperlegible Mono for code) ship as files in dist/fonts/ (copied by esbuild.mts from
// fontFiles.json) and are declared only when a setting picks them, so the default view loads nothing extra.
type Face = { file: string; style: string; weight: string; range: 'latin' | 'latinExt' };
export type ExtraFont = keyof typeof fontFiles;
export const extraFamily = (key: ExtraFont) => fontFiles[key].family;
export const extraFontFaces = (key: ExtraFont, base: string) =>
  (fontFiles[key].faces as Face[]).map((f) =>
    `@font-face{font-family:'${fontFiles[key].family}';font-style:${f.style};font-display:swap;font-weight:${f.weight};src:url(${base}/${f.file}) format('woff2');unicode-range:${f.range === 'latin' ? LATIN : LATIN_EXT}}`,
  ).join('\n');
