// Portable document tree sent to the Word exporter. It has no executable HTML or resource loading instructions.
export const WORD_TAGS = new Set([
  'a', 'b', 'blockquote', 'br', 'code', 'dd', 'div', 'dl', 'dt', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'i', 'img', 'li', 'mark', 'ol', 'p', 'pre', 's', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody',
  'td', 'th', 'thead', 'tr', 'u', 'ul',
]);
export const WORD_MAX_PNG = 8 * 1024 * 1024;
export const WORD_MAX_MEDIA = 24 * 1024 * 1024;

export interface WordNode {
  tag: string;
  children?: WordNode[];
  text?: string;
  href?: string;
  src?: string;
  alt?: string;
  start?: number;
  png?: string;
}
