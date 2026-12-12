// Adapt the editor stylesheet to a real DOM subtree without applying webview rules to its host page: every rule is
// scoped under `root` (default `.md-embedded`), and `html`/`body` rules apply to the root element itself.

function selectors(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, quote = '', start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\') { index += 1; continue; }
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '(' || char === '[') depth += 1;
    if (char === ')' || char === ']') depth -= 1;
    if (char === ',' && depth === 0) { parts.push(text.slice(start, index).trim()); start = index + 1; }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

function prefixRules(rules: CSSRuleList, ROOT: string): void {
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule) {
      rule.selectorText = selectors(rule.selectorText).map((selector) => /^(?:html|body)\b/.test(selector)
        ? selector.replace(/^(?:html|body)\b/, ROOT) : ROOT + ' ' + selector).join(', ');
    } else if (rule instanceof CSSGroupingRule) {
      prefixRules(rule.cssRules, ROOT);
    }
  }
}

export function embeddedStyles(css: string, root = '.md-embedded'): string {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  prefixRules(sheet.cssRules, root);
  return [...sheet.cssRules].map((rule) => rule.cssText).join('\n');
}
