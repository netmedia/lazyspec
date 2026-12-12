// The shared extension must omit the Croat commands and configuration, even on macOS.
import assert from 'node:assert/strict';
import vscode from 'vscode';

describe('Shared extension manifest', () => {
  it('omits the local Croat integration', async () => {
    const extension = vscode.extensions.getExtension('netmedia.md')!;
    await extension.activate();
    const manifest = JSON.stringify(extension.packageJSON.contributes);
    assert.doesNotMatch(manifest, /mdEditor\.(croat|proofreadCroatian|nextCroatSuggestion)/i);
    const commands = await vscode.commands.getCommands(true);
    assert.ok(!commands.some((name) => /mdEditor\.(proofreadCroatian|nextCroatSuggestion)/i.test(name)));
  });

  it('uses the netmedia.md brand with a distinct Visual Markdown editor label', () => {
    const manifest = vscode.extensions.getExtension('netmedia.md')!.packageJSON;
    assert.equal(manifest.displayName, 'netmedia.md');
    assert.equal(manifest.contributes.customEditors.find((editor: { viewType: string }) => editor.viewType === 'mdEditor.word').displayName, 'Visual Markdown');
  });
});
