// Built-in preview integration through VS Code's Markdown renderer, without launching external apps.
import assert from 'node:assert/strict';
import path from 'node:path';
import vscode from 'vscode';

describe('Markdown preview links', () => {
  it('routes app links and file URIs, preserves native links, and strips blocked targets', async () => {
    const href = 'weblens://repro?run=run-test_1&finding=f-0123456789abcdef0123&engine=ios&device=Lab%20iPhone%2017&fix=1';
    const invalid = href.replace('&fix=1', '&fix=2');
    const app = 'example+notes://open/doc?q=a%26b#heading';
    const file = 'file:///docs/My%20Page.md';
    const markup = [
      `[Inline](${href})`,
      '[Reference][repro]',
      `<${href}>`,
      `[Invalid](${invalid})`,
      `[App](${app})`,
      '[Phone](tel:+15550101000)',
      `[File](${file})`,
      '[Executable](file:///docs/run%2Ecommand)',
      '[Relative executable](../run.exe)',
      '[Command](command:example)',
      '[Data](data:image/png;base64,example)',
      '[Web](https://example.com)',
      '[Mail](mailto:hello@example.com)',
      '[Relative](other.md)',
      '[Anchor](#heading)',
      `[repro]: ${href}`,
    ].join('\n\n');

    const html = await vscode.commands.executeCommand<string>('markdown.api.render', markup);
    assert.ok(html);
    const route = (target: string) => `${vscode.env.uriScheme}://netmedia.md/open?u=${encodeURIComponent(target)}`;
    const expected = route(href);
    const expectedHrefs = [...html.matchAll(/<a href="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(expectedHrefs, [expected, expected, expected, route(app), route('tel:+15550101000'), route(file),
      route('file:///docs/run%2Ecommand'), '../run.exe', route('https://example.com'), 'mailto:hello@example.com', 'other.md', '#heading']);
    assert.ok(html.includes(`href="${route(app)}" data-href="${route(app)}"`));
    const uri = vscode.Uri.parse(expected);
    assert.equal(uri.path, '/open');
    assert.equal(uri.query, `u=${href}`);
    assert.equal(vscode.Uri.parse(route(app)).query, `u=${app}`);
  });

  it('uses the preview document to route local links while leaving in-page anchors native', async () => {
    const document = await vscode.workspace.openTextDocument(path.join(__dirname, '../fixtures/62-weblens-links.md'));
    const html = await vscode.commands.executeCommand<string>('markdown.api.render', document);
    assert.ok(html);
    const source = encodeURIComponent(document.uri.toString());
    for (const target of ['other.md', 'file:///docs/notes.md']) {
      const route = `${vscode.env.uriScheme}://netmedia.md/open?u=${encodeURIComponent(target)}#${source}`;
      assert.ok(html.includes(`href="${route}" data-href="${route}"`));
    }
    assert.ok(html.includes('href="#section"'));
  });
});
