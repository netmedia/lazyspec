// Bridges Markdown preview links through the extension's URI handler when the preview cannot open them itself.
import type { Uri } from 'vscode';
import { linkDestination } from '../shared/linkDestination';

export const openRoute = '/open';
export const linkAuthority = 'netmedia.md';
// Keep the preview's native mail and VS Code app links.
const nativeSchemes = new Set(['mailto', 'vscode', 'vscode-insiders']);

interface MarkdownItToken {
  attrs: [string, string][] | null;
  attrGet(name: string): string | null;
  attrSet(name: string, value: string): void;
}

type RenderLink = (tokens: MarkdownItToken[], index: number, options: unknown,
  env: { currentDocument?: Uri }, renderer: {
    renderToken(tokens: MarkdownItToken[], index: number, options: unknown): string;
  }) => string;

interface MarkdownIt {
  validateLink(href: string): boolean;
  renderer: { rules: { link_open?: RenderLink } };
}

export function extendMarkdownIt<T extends MarkdownIt>(md: T, uriScheme: string): T {
  const validateLink = md.validateLink;
  // Markdown-it rejects file URIs by default. Only admit document targets that can go through the editor opener.
  md.validateLink = href => linkDestination(href)?.kind === 'file' || validateLink(href);
  const renderLink = md.renderer.rules.link_open;
  md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    const href = token.attrGet('href');
    const target = linkDestination(href);
    const document = env?.currentDocument;
    const routeDocument = target?.kind === 'file' || (target?.kind === 'path' && !!document);
    const routeExternal = target?.kind === 'external' && !nativeSchemes.has(target.scheme);
    const attrs = token.attrs;
    if (!target || routeDocument || routeExternal) {
      // VS Code also uses data-href to handle clicks. Restore the cached token after rendering.
      token.attrs = attrs?.filter(([name]) => name !== 'href' && name !== 'data-href') ?? null;
      if (href !== null && (routeDocument || routeExternal)) {
        const source = routeDocument && document ? `#${encodeURIComponent(document.toString())}` : '';
        const route = `${uriScheme}://${linkAuthority}${openRoute}?u=${encodeURIComponent(href)}${source}`;
        token.attrSet('href', route);
        token.attrSet('data-href', route);
      }
    }
    try {
      return renderLink ? renderLink(tokens, index, options, env, renderer) : renderer.renderToken(tokens, index, options);
    } finally {
      token.attrs = attrs;
    }
  };
  return md;
}
