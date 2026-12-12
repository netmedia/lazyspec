// The render-time palette must respect an author's class names and explicit node styles.
import { describe, expect, it } from 'vitest';
import { styleForRender } from '../src/webview/diagram/shapes/style';
import { mermaidPalette } from '../src/webview/preview/mermaidPalette';
import { themeFlowFamilies } from '../src/webview/preview/mermaidTheme';

describe('flowchart screen palette', () => {
  it('only recolours generated classes when an authored class shadows a family name', () => {
    const source = [
      'flowchart TD', '  A --> B', '  classDef fam_process fill:#abcdef,stroke:#555,color:#111',
      '  class A fam_process',
    ].join('\r\n');
    const palette = mermaidPalette('light', false, {}, false);
    const styled = themeFlowFamilies(styleForRender(source, 'light'), source, palette);
    expect(styled.startsWith(source)).toBe(true);
    expect(styled).toContain('class B fam_process_');
    expect(styled).toContain('classDef fam_process_ fill:' + palette.paper);
  });
});
