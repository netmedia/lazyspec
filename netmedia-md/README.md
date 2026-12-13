# netmedia.md

Write specs, runbooks, and project notes as formatted documents in VS Code. Edit the page directly, open the Markdown source beside it, and keep everything in ordinary `.md` files you can review in Git.

## Features

- **Edit where you read.** Write and format headings, lists, checkboxes, tables, links, and images directly on the page. Use the slash menu to insert blocks, code, and templates.
- **Build Mermaid flowcharts visually.** Add and move steps, draw and reroute connectors, and group related steps in colored Mermaid subgraphs. Edit inline or in a dedicated VS Code tab. Use the minimap to navigate large diagrams or copy the full drawing as a PNG.
- **Keep source one click away.** Open VS Code’s text editor beside the visual document at the matching Markdown block. Sequence, class, state, entity-relationship, and Gantt diagrams can be rendered and edited in source.
- **Reference a file in chat.** Click **Copy Relative Markdown Path** in the editor title bar to copy a path such as `docs/spec.md` from the file’s workspace folder.
- **Navigate long documents.** Use Cmd+F on macOS or Ctrl+F on Windows and Linux to find text in the visual editor. Enter and Shift+Enter move between matches. The Outline highlights your current section and jumps to headings.
- **Review revisions.** Compare jumps to the first rendered difference by default. Use the up and down arrows beside the change count, or open the native source diff. To start at the top, disable `mdEditor.compare.autoJumpToFirstChange`.
- **Accept or reject changes in Word View.** Open a change card. **Accept** stages that hunk from the open document, including unsaved edits. Review then uses **Staged** (the Git index), so the accepted hunk disappears. When a file has no comparison base, Word View shows its Git state beside the path and leaves the document unmarked. **Reject** restores the selected base text, including when comparing with the last save. The Command Palette has **Accept All Changes** and **Reject All Changes** for the current document. One Undo reverses a rejection, including Reject All.
- **Export and share.** Use **Export** in the editor title bar to save a Word document, print to PDF, or prepare a formatted or Markdown copy for Google Workspace. Formatted exports warn about missing assets, Mermaid source fallbacks, and graphics that need substantial scaling. Upload the copy using your browser’s Google sign-in.
- **Read comfortably.** Standard and Narrow adapt to your reading font and text size. Wide and Full make room for tables and diagrams. Document colours follow your active VS Code theme, including high contrast.
- **Keep your place.** Paragraph Focus highlights text as you scroll, as soon as Visual Markdown opens. Toggle **Reading Mode** with **Cmd+Alt+R** on macOS or **Ctrl+Alt+R** on Windows and Linux to read without editing and move the highlight with ↑/↓. Use **Back to reading position** after a Find, Outline, or in-page link jump. Visual Markdown restores your scroll position when you reopen the file.
- **Capture development wishes.** Run **netmedia.md: Wishlist…** in the Command Palette. The setting is off by default. The command opens its User Settings entry when disabled and opens the wishlist in Visual Markdown when enabled. Wishes live in `~/.wishlist/md/`, one Markdown file per wish.

## Get started

1. Install the supplied VSIX using **Extensions: Install from VSIX…** in the Command Palette. Reload VS Code when prompted.
2. Click the **n** with the raised dot in a Markdown tab’s editor title bar to open Visual Markdown. You can also use **Reopen Editor With… → Configure default editor** to save your preferred Markdown editor.
3. Type `/` to insert a block. To edit a Mermaid flowchart, use **Edit diagram** on the rendered diagram. In the document toolbar, use the source button to open the Markdown beside you.

Your Markdown file remains the source of truth. Opening it leaves the file untouched. Saving rewrites the blocks you edit and preserves the original text of untouched blocks.

Click a link in Visual Markdown or VS Code’s built-in Markdown preview to open it. Heading links scroll to the heading. Markdown, text and code follow `markdown.links.openLocation`. Images, PDFs, Office files and CSVs open in their default apps, and folders open in the system file manager. Executables and installers are revealed in the file manager. Missing targets show the resolved path.

Web links open in the browser, and app links open their registered handlers. Weblens links open Weblens when installed. Other app schemes ask for permission. **Allow** applies to the current VS Code window and **Always** remembers the choice.

## Bookmarks

Use **Toggle Bookmark**, the bubble menu’s **Bookmark** button, or `/bookmark` to mark the current block. Click its gutter glyph to remove it, or use **Undo** in the confirmation. Bookmarks persist in VS Code for each file.

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Toggle Bookmark | ⌥⌘K | Ctrl+Alt+K |
| Next Bookmark | ⌥⌘; | Ctrl+Alt+L |
| Previous Bookmark | ⌥⌘J | Ctrl+Alt+J |

Next and Previous wrap around the document. Use **List Bookmarks** to pick a bookmark by section and preview, or **Clear Bookmarks in File** to remove them all.

## Workspace trust and recovery

- Restricted Mode allows visual Markdown editing. Image file changes and unused-image cleanup require a trusted workspace. Embedded remote images are off by default. To enable HTTPS images in a trusted workspace, turn on **netmedia.md: Remote Images** and reopen the document.
- If a visual edit conflicts with a newer source change, use **netmedia.md: Recover Unapplied Draft…**. The extension keeps the latest eight drafts per workspace and opens the selected draft as separate Markdown, ready for review.
- Use desktop VS Code 1.100 or later. Virtual workspaces such as vscode.dev are unavailable. Remote SSH, WSL, and Dev Containers have separate verification requirements, especially for local assets and exports.
- On older VS Code versions without a separate diff editor setting, leave the Text Editor as the Markdown default for automatic Source Control comparisons. Use **Reopen Editor With… → Visual Markdown** for editing.

## Merge changes from disk

When another program changes a Markdown file with no unsaved edits, VS Code reloads it and netmedia.md briefly highlights what changed. If you have unsaved edits, a banner counts the disk changes while your draft stays as you wrote it.

- **Merge** combines your edits and the disk edits in one undoable change. For each overlap, the document shows the external text and retains your version in a draft. Use the conflict card to choose **Keep mine**, **Keep external**, or **Keep both** (mine first). Unresolved cards are available when you reopen the file.
- **Compare** opens VS Code’s side-by-side diff with the read-only disk version on the left and your unsaved buffer on the right.
- **Keep mine** or close the banner to continue editing your draft. On the next save, VS Code handles any file-newer conflict with its standard dialog.

After merging and resolving any overlaps, the buffer still has unsaved changes. If VS Code reports that the file is newer on disk, **Overwrite** safely saves the merged text, which includes changes from both sides with your conflict choices applied. If the file changed on disk again, review the new changes before overwriting.

## AI assistants and chat in VS Code

The extension has no AI of its own. It hands exact source lines to the chat you already use. The Markdown file stays the single source of truth, so any assistant that reads the file sees the same text you do.

- **Send a selection.** Select text in Visual Markdown, then click the **AI** button in the selection bubble, use **Send Selection to AI Chat** in the right-click menu, or run it from the Command Palette. The extension inserts a reference such as `@docs/spec.md#L12-L18` into the chat input. It does not send the text itself and does not submit the message.
- **Choose the destination.** The `mdEditor.aiChat` setting picks `claude-code` (default), `copilot` or `clipboard`. Claude Code and GitHub Copilot Chat receive the reference directly. With `clipboard`, or when the chosen extension is not installed, the reference is copied instead and a message tells you so.
- **Copy a reference.** **Copy Reference for Claude** puts the same `@path#Lx-Ly` text on the clipboard, and **Copy Relative Markdown Path** copies the file path alone.
- **Stale references are refused.** If the source changed after you selected, the extension asks you to select again instead of pointing the assistant at the wrong lines.
- **Edits by assistants.** Assistant edits appear immediately. Use the conflict card to review any block you both changed.

## License

netmedia.md is licensed under the [MIT License](LICENSE).

## Third-party licenses

| Bundled component | License |
| --- | --- |
| Mermaid, TipTap, docx, KaTeX | MIT |
| D3 | ISC / BSD-3-Clause |
| Reading fonts | OFL-1.1 |
| ELK | EPL-2.0 |

See [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) for all bundled components and their license texts.
