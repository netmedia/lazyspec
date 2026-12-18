# netmedia.md

Write specs, runbooks, and project notes as formatted documents in VS Code. Edit the page directly, open the Markdown source beside it, and keep everything in ordinary `.md` files you can review in Git.

## Features

- **Edit where you read.** Write and format headings, lists, checkboxes, tables, links, and images directly on the page. Use the slash menu to insert blocks, code, and templates.
- **Build Mermaid flowcharts visually.** Add and move steps, draw and reroute connectors, and group related steps in colored Mermaid subgraphs. Edit inline or in a dedicated VS Code tab. Use the minimap to navigate large diagrams or copy the full drawing as a PNG.
- **Keep source one click away.** Switch to VS Code’s Text Editor in the same tab group, or run **Show Markdown Source Beside** from the Command Palette. Sequence, class, state, entity-relationship, and Gantt diagrams can be rendered and edited in source.
- **Follow line links from a chat.** With `mdEditor.openByDefault` on, a link such as “line 289” in Claude Code opens the visual editor, scrolls to the matching list item, table row, heading or paragraph, and briefly highlights it. The numbers refer to the Markdown source.
- **Reference a file in chat.** Click **Copy Relative Markdown Path** in the editor title bar to copy a path such as `docs/spec.md` from the file’s workspace folder.
- **Navigate long documents.** Use Cmd+F on macOS or Ctrl+F on Windows and Linux to find text in the visual editor. Enter and Shift+Enter move between matches. The Outline highlights your current section and jumps to headings.
- **Review revisions.** Markdown files in Source Control, staged or not, open in the single view with inline changes; switch to side by side with the buttons at the top, or set `mdEditor.gitChangesOpenIn`. Compare jumps to the first rendered difference by default. Use the up and down arrows beside the change count, or open the native source diff. To start at the top, disable `mdEditor.compare.autoJumpToFirstChange`.
- **Accept or reject changes in Word View.** Open a change card. **Accept** stages that hunk from the open document, including unsaved edits. In **Branch** view, the hunk stays marked as uncommitted until you commit it. For other comparisons, review switches to **Staged** (the Git index), so the accepted hunk disappears. When a file has no comparison base, Word View shows its Git state beside the path and leaves the document unmarked. **Reject** restores text from HEAD in **Branch** view and from the selected base in other comparisons, including **Last save**. The Command Palette has **Accept All Changes** and **Reject All Changes** for the current document. One Undo reverses a rejection, including Reject All.
- **Mark edits in the text.** Select text, open **Mark edit** (±) in the selection menu and choose **Added** (green) or **Deleted** (red, struck through). The shortcuts are **⇧⌘A** and **⇧⌘D** on macOS, **Ctrl+Shift+A** and **Ctrl+Shift+D** on Windows and Linux. Click or right-click coloured text to change it to the other colour or to remove the mark and keep the text. To show a replacement, mark the old text as deleted and the new text as added. The file stores plain `<ins>…</ins>` and `<del>…</del>` tags. These marks belong to the document and are independent of Git changes, which are shown without a frame.
- **Export and share.** Use **Export** in the editor title bar to save a Word document, print to PDF, or prepare a formatted or Markdown copy for Google Workspace. Formatted exports warn about missing assets, Mermaid source fallbacks, and graphics that need substantial scaling. Upload the copy using your browser’s Google sign-in.
- **Read comfortably.** Standard and Narrow adapt to your reading font and text size. Wide and Full make room for tables and diagrams. Document colours follow your active VS Code theme, including high contrast.
- **Keep your place.** Paragraph Focus highlights text as you scroll, as soon as Visual Markdown opens. Toggle **Reading Mode** with **⌥⌘R** on macOS or **Ctrl+Alt+R** on Windows and Linux to hide the editing controls. You can still edit the text. Use **Back to reading position** after a Find, Outline, or in-page link jump. Visual Markdown restores your scroll position when you reopen the file.
- **Capture development wishes.** Run **netmedia.md: Wishlist…** in the Command Palette. The setting is off by default. The command opens its User Settings entry when disabled and opens the wishlist in Visual Markdown when enabled. Wishes live in `~/.wishlist/md/`, one Markdown file per wish.

## Get started

1. Install the supplied VSIX using **Extensions: Install from VSIX…** in the Command Palette. Reload VS Code when prompted.
2. Click the **n** with the raised dot in a Markdown tab’s editor title bar to open Visual Markdown. You can also use **Reopen Editor With… → Configure default editor** to save your preferred Markdown editor.
3. Type `/` to insert a block. To edit a Mermaid flowchart, use **Edit diagram** on the rendered diagram. Use the **n** title-bar button, **⇧⌘F8** on macOS, or **Ctrl+Shift+F8** on Windows and Linux to switch between Visual Markdown and VS Code’s Text Editor at the same source line. Unsaved edits carry over on VS Code 1.125 and later. If Visual Markdown is already open beside the text tab, the switch focuses that view.

**Reopen Editor With… → Text Editor** keeps a pinned tab in text mode even with `mdEditor.openByDefault` enabled. **Configure Default Editor → Text Editor** sets your preference for future opens of that file type.

Your Markdown file remains the source of truth. Opening it leaves the file untouched. Saving rewrites the blocks you edit and preserves the original text of untouched blocks.

Click a link in Visual Markdown or VS Code’s built-in Markdown preview to open it. Heading links scroll to the heading. Markdown, text and code follow `markdown.links.openLocation`. Images, PDFs, Office files and CSVs open in their default apps, and folders open in the system file manager. Executables and installers are revealed in the file manager. Missing targets show the resolved path.

Web links open in the browser, and app links open their registered handlers. Weblens links open Weblens when installed. Other app schemes ask for permission. **Allow** applies to the current VS Code window and **Always** remembers the choice.

## Track changes

Open **Compare with** in the path bar. Choose **Last save** for changes since the last save, **Staged** for changes against the Git index, **HEAD** for changes since the latest commit, or **Earlier commit…** to pick an older revision.

**Branch · `<target>`** shows changes since your branch split from the target. **Branch…** lets you choose a local or remote target and remembers it for the repository. The menu uses your chosen target first, then looks for `develop`, the remote default (`origin/HEAD`), `main`, and `master`, in that order. To review a pull request, fetch and check out its branch with Git, then compare it with the target branch.

In the branch comparison, a blue side line marks additions and moves already committed on your branch. You can edit that text. Working additions have a green fill. Removed Git text has a soft blue fill and is read-only, with a blue strike for branch removals and a red strike for working removals. **Last save** uses red for removals from the saved file. A side-by-side comparison of two Git revisions has a soft blue page and a **From Git · read-only** label.

Use **Show changes** in the menu to toggle the marks. When they’re hidden, reopen the menu from **Changes hidden**. For the next change, press **⌥F5** on macOS or **Alt+F5** on Windows and Linux. For the previous change, press **⌥⇧F5** or **Shift+Alt+F5**. Press **Esc** to close the menu.

## Annotations

Select text and click the gutter lightbulb or press **⌘.** (**Ctrl+.** on Windows and Linux). Use the arrow keys and Enter or the numbers shown in the menu to choose an action. Hover beside a block and click its bookmark tag to bookmark the whole block. Click an existing glyph to open its annotation.

**netmedia.md: Add Annotation…** also works at the caret and includes Draft and Check. Names are optional (up to 60 characters), and notes can span several lines. **Toggle Bookmark** and `/bookmark` add or remove a plain bookmark.

**Add Comment** opens the note editor for the selected text or, at a caret, for the current paragraph, list item, or heading. Use the shortcut below or type `/comment` in edit mode.

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Add Comment | ⌥⌘M | Ctrl+Alt+M |
| Add Annotation… | ⌥⇧⌘K | Ctrl+Shift+Alt+K |
| Toggle Bookmark | ⌥⌘K | Ctrl+Alt+K |
| Next Annotation | ⌥⌘L | Ctrl+Alt+L |
| Previous Annotation | ⌥⌘J | Ctrl+Alt+J |

Click a gutter glyph to edit the name, type, or note, jump to the next annotation, or remove it. Comments support replies. Comments, todos, bugs, and questions can be resolved and reopened. **List Annotations** searches the current file by name, section, or preview. Next and Previous wrap around. **Clear Annotations in File** removes the file’s annotations other than suggestions.

Select **netmedia.md** in the Activity Bar to open **Annotations** and browse by type or file. The badge shows the number of open annotations in the workspace. You can drag the view to the Secondary Side Bar. The view toolbar filters by type, shows or hides resolved annotations, collapses groups, and refreshes the list. Right-click an annotation to rename it, change its type, remove it, or choose **Reveal Annotation File** to open its Markdown sidecar in the text editor. Right-click a comment, todo, bug, or question to resolve or reopen it.

Use **Remove Lost Annotations…** in the Command Palette or Annotations view menu, or right-click a file and choose **Remove Lost Annotations in File…** to review and clean up detached annotations and rows whose source file is confirmed missing, with Undo available after removal.

The minimap strip, hover lens, and change ruler use the same type colours as the gutter. Bookmarks use the theme accent, comments are yellow, todos orange, bugs red, questions use a muted `?`, drafts purple, checks blue, notes grey, and suggestions use the theme’s green. Resolved annotations are hidden from these markers until you choose **Show Resolved Annotations**.

Annotations travel with the selected text or element as you edit. The editor uses a position hint, a short quotation and its surrounding text, or an element key such as an image source. It displays the result as an overlay. Saving or copying the document preserves the underlying Markdown. For selector terminology, see the [W3C Web Annotation Data Model](https://www.w3.org/TR/annotation-model/#selectors).

**Search Annotations** in the sidebar searches the current project by name, note, or quote. Right-click a Markdown file or folder in Explorer and choose **Open Annotation Report** for an untitled Markdown report grouped by source file. Each entry includes its status, note, quoted anchor, whether the anchor is currently attached, and a jump link. The sidebar’s report action covers the current project. If an import adds more than 200 annotations to a file, search and report links can jump to the additional annotations.

### Moving from Netmedia TODO

When you open a workspace, netmedia.md imports TODO, Bug, and Question notes on `.md` and `.markdown` files. It reads `.todo/todo.md`, `.todo/bug.md`, and `.todo/question.md`, older per-note files under `.todo/` or `.todo.netmedia/`, and Netmedia TODO’s private `review-marks` store. Imports preserve note text and checkbox status and use the quote and line hint to locate the anchor. Notes on code and other non-Markdown files are skipped. The import summary reports skipped notes and files in a notification and in the **netmedia.md Annotations** output channel.

Run **netmedia.md: Import Netmedia TODO Notes** from the Command Palette to scan the current project again. The project’s `imported.json` records imports, so re-running keeps existing annotation edits and does not restore deleted annotations. The original TODO files stay in place. Once the import summary covers the notes you need, you can uninstall Netmedia TODO.

### Personal annotation files

Each workspace folder has its own directory under `~/.netmedia.md/projects/` (Windows uses `%USERPROFILE%\.netmedia.md\projects\`). Its name combines the workspace folder name with a hash of the absolute path; on Windows the hash ignores letter case, so `C:\Work` and `c:\work` share one folder. On Windows, saves wait briefly and retry when antivirus, the search indexer or a sync client holds an annotation file. One `annotations` folder covers documents in all subfolders. In a multi-root workspace each root has a separate directory. A file opened outside the workspace uses `_no-workspace-<folder-hash>`.

```text
~/.netmedia.md/projects/
  handbook-<path-hash>/
    project.yaml
    annotations/
      fix-pricing-<short-id>.md
```

`project.yaml` identifies the root by name and absolute path. Each annotation file contains YAML frontmatter and an optional Markdown note. The `file` field uses a root-relative path with forward slashes. For a hand-authored file, start with `file` plus a `name` or `type`. Add `anchor.preview` to suggest a target. Without a match, a new hand-authored annotation starts at the top. If the target disappears, the annotation keeps its quote. Undoing the deletion, restoring the text, or reopening the restored document reattaches it when the editor finds a clear match.

Renaming a file or folder in Explorer moves its annotations with it. For an external move, open the destination Markdown file. The editor moves the annotations when exactly one missing source matches more than half of its saved targets. Deleted files remain in the annotation list and report as **file missing**. To move a detached annotation after cutting text into another document, select the pasted text in the destination Word View, then right-click the original annotation in the sidebar and choose **Re-attach Here**.

A saved comment and its reply look like this:

```markdown
---
v: 1
id: a317de6c
file: docs/pricing.md
type: comment
motivation: commenting
name: Fix pricing
section: Pricing
status: open
anchor:
  block: 1
  offset: 1
  fingerprint: { block: 6521339, before: 3031985, after: null }
  preview: Annual price is provisional.
  quote: { type: TextQuoteSelector, exact: Annual price, prefix: "", suffix: " is provisional." }
  position: { type: TextPositionSelector, start: 8, end: 20 }
created: "2026-12-13T10:00:00Z"
updated: "2026-12-13T10:30:00Z"
author: Alex <alex@example.org>
updatedBy: Sam <sam@example.org>
---
Check the annual price against the proposal.

### Reply · Sam <sam@example.org> · 2026-12-13T10:30:00Z

The proposal uses the December rate.
```

The extension uses the repository’s configured Git identity, falling back to the OS username. External edits reload automatically. Unknown frontmatter fields survive edits, and invalid files are reported in the extension output.

### Suggested edits

In Visual Markdown, select text and choose **Suggest Edit…** from the gutter lightbulb menu or Command Palette. With the caret in a block, the command targets the whole block. Enter the proposed Markdown and an optional reason. An empty proposal deletes the selected source on Apply.

The green strike-through and proposal card are editor overlays. **Preview** opens a source diff against the current buffer. **Apply** replaces the target in one native undo step, so the change appears in Git after the next save. **Discard** hides the proposal and offers **Undo**. **Show Applied Suggestions** in the Annotations sidebar reveals applied history.

A change to the original passage marks the suggestion **Stale**. Apply opens the diff first and asks for confirmation when the target can still be located. **Apply All Suggestions** offers an author filter and applies the matching, non-overlapping suggestions in one undo step. The summary reports stale and overlapping suggestions that it skipped. **Copy with Notes for AI** copies the selected passage or current block with relevant notes, including short original → proposed summaries.

#### Write a suggestion file from Claude Code or another agent

Find the project directory by its `project.yaml` and write a new, uniquely named `.md` file in its `annotations/` folder. This minimal example targets a unique passage in the current Markdown source. The folder watcher loads the proposal as soon as the sidecar is saved.

````markdown
---
file: docs/pricing.md
type: suggestion
original: "The annual price is **provisional**."
author: Claude
---
## Proposed

The annual price is **€120**.

## Reason

Use the approved rate.
````

The required fields are the project-relative `file`, `type: suggestion`, the exact original Markdown, and the `## Proposed` section. You can provide the original as `original` or as `anchor.exact` in a `TextQuoteSelector`. Use a YAML quoted string with escaped line endings for byte-exact multiline or CRLF source. The extension adds `motivation: editing` when it writes the sidecar. Omit `status` for an open proposal. The extension records `applied` or `discarded` after review.

For repeated passages, add an `anchor` with `type: TextQuoteSelector`, the full `exact` original, and the immediately adjacent `prefix` and `suffix` (up to 64 characters each). Add an optional `name` for the diff title and `author` to identify the proposal in the author filter. Put the replacement inside an outer `markdown` fence when you need to preserve trailing blank lines or include a literal `## Reason` heading. Make the outer fence longer than any backtick run inside it.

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

- **Send a selection.** Select text in Visual Markdown, then choose **Send Selection to AI Chat** in the right-click menu or Command Palette. The extension inserts a reference such as `@docs/spec.md#L12-L18` into the chat input. It does not send the text itself and does not submit the message.
- **Choose the destination.** The `mdEditor.aiChat` setting picks `claude-code` (default), `copilot` or `clipboard`. Claude Code and GitHub Copilot Chat receive the reference directly. With `clipboard`, or when the chosen extension is not installed, the reference is copied instead and a message tells you so.
- **Copy a reference.** **Copy Reference for Claude** (⌃⌘K on macOS, Alt+K on Windows and Linux) puts the same `@path#Lx-Ly` text on the clipboard, and **Copy Relative Markdown Path** copies the file path alone.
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
