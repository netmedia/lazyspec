# LazySpec for VS Code

A project's [OpenSpec](https://github.com/Fission-AI/OpenSpec) in the editor you already use: VS Code, Cursor,
Windsurf or any other editor built on VS Code. It does what [LazySpec](https://github.com/netmedia/lazyspec)
does in the terminal, and works on the same files, so you can switch between the two at any time:

- the specifications and the plan (by group), formatted or as Markdown
- tasks, requirements, scenarios and sections to edit, tick, delete or hand to the agent
- find, out-of-date documents, undo
- validate, new change, archive
- exports for the client in the company look

By [Netmedia](https://netmedia.agency).

## The sidebar

The checklist icon in the activity bar opens it. Opening a folder with `openspec/` (`code .` there) opens it
by itself.

- **No `openspec/` yet**: the Plan offers **Initialize OpenSpec Here** - `openspec init` in a terminal in the
  project's root (the OpenSpec CLI installed first when it is missing, asked). The project shows as soon as
  `openspec/` is there.
- **No changes yet**: the Plan offers **New Change**. New Change (there, or the `+` in the Plan's title bar) asks
  the change's name, its group (when the project has groups), its schema (when there is more than one, e.g.
  `tiny` for a small change), then how to start its proposal: written by the agent from your description, from
  the schema's template (opened formatted), or later.

- **Plan**: the active changes, with their stage and tasks done.
  - In a project with groups (phases, modules) the plan is **by group**: a row per group, its changes and
    task progress under it. Click a group to read it (its changes as one); its arrow folds it.
  - A change whose documents are **out of date** gets a warning icon and *out of date* after its task count.
  - Under a change are its documents in its workflow's order (proposal, specs, design, tasks ...); the
    missing ones say *not yet*.
  - Under a document are its **sections** (`## Why`, `### ADR-001` ...).
  - Under **Tasks** are the tasks with checkboxes.
  - Under **Specs** are the capabilities, their requirements and scenarios.
- **Scope**: the specifications, each with its sections, requirements and scenarios.
- **Details**: the selected change, spec or group.
  - A change: its progress, tasks by group, capabilities, why and documents. When it is out of date: which
    documents and what changed, with *Update with the agent* and *Mark in sync*.
  - A group: its description, what it requires and what requires it, its changes, capabilities and
    dependencies on other groups.
- **Undo**: every change to `openspec/` since the last git commit (yours, LazySpec's
  or the agent's), by file and by piece.
  - Click a piece to see its diff.
  - The discard button (or `Delete`) undoes it. On a file it puts the whole file back as committed, or deletes a
    new file.
  - Select several (`Ctrl`/`Shift`-click) to undo them together; **Undo All** in its title bar puts everything in
    `openspec/` back as committed.
  - Undoing a document of a change that was synced (or marked as in sync) since the last commit offers to put the
    change's out-of-date record back too, so what is out of date shows again.
- **Status bar**: the tasks done, and how many changes are out of date.

## Editing formatted

Markdown is edited as formatted text, like a word processor: no `**` or `#` to type, unless you want to.

- **Edit** on a task, requirement, scenario or section (`F2`, the pencil, Read's **Edit**) opens it alone in
  the **formatted editor**. Its bar has **Save** (`Ctrl+S`), **Cancel** and **Edit in the File** (the Markdown
  with its lines selected). The cursor is at the end of its text. A main spec's requirement or scenario is saved
  through a new change (`MODIFIED`), or directly, as you choose.
- A **document** clicked in the Plan or the Scope opens in the formatted editor too; save it with `Ctrl+S`.
- So does **everything in it**: a task, task group, requirement, scenario or section clicked in the trees, a
  find result, a link in Details. Its document opens formatted, scrolled to it, and the item is marked for a
  moment.
- **Wherever openspec's Markdown is opened from** (the Explorer, `Ctrl+P`, a link), it opens formatted:
  LazySpec sets `workbench.editorAssociations` for `**/openspec/**/*.md` in your user settings. Turn
  `lazyspec.openMarkdownFormatted` off to take that out again. An editor you chose for these files yourself
  (*Configure Default Editor*, e.g. netmedia.md) is kept: LazySpec only sets the association while none is set.
- The **formatting bar** on top has a heading level (H1-H6, text), bold, italic, strikethrough, inline code,
  bullet, numbered and task lists, link, table, code block, quote and a rule. Selected text gets a small bar
  too. Markdown shortcuts work as you type: `**bold**`, `# ` for a heading, `- [ ] ` for a task.
- **Only what you edit changes in the file.** The editor writes Markdown its own way (a blank line after a
  heading, padded tables), so LazySpec writes back only the lines you changed; everything else stays as it
  was, byte for byte. A document you open and don't edit is never rewritten.
- **The buttons in the title bar** of any open Markdown file: **Formatted** (the pencil) opens it in the
  formatted editor, and the **LazySpec** menu next to it switches between Formatted Editor, Source and
  Preview, opens it in LazySpec's Read, or exports it as a document.
- `lazyspec.documents` (`formatted`, `preview`, `source`) says how a clicked document opens;
  `lazyspec.editor` (`formatted`, `source`) says how Edit opens an item.

## Move, rename and add in the Plan

Right-click in the Plan; the same moves work by drag and drop. A story is its requirement (with its scenarios), its
task group in `tasks.md` and its justification and dev notes in `design.md`: every action keeps the four together,
and **Undo** shows (and takes back) what changed.

| On | Action | What it does |
|---|---|---|
| A story | **Move Story...** | Pick a change (by module) or **New change...** (beside this one: same module and schema). The story's pieces go to the other change - its spec of the same capability (made when it has none), its tasks (numbered on), its design.md sections - and are gone from this one; a spec left without a requirement is deleted. Refused when the target has the story's ID. Several stories at once: `Ctrl`/`Shift`-click. |
| A story | **Rename Story...** | The title in the requirement, the task group and both design.md blocks; the ID stays. |
| A change | **Move Change...** | Pick a module, **No module** or **New module...** (added to `config.yaml`): sets `x-group` in its `.openspec.yaml`. A module that comes from the change's title or folder name (`g2-`) cannot be taken away this way (it says so). |
| A change | **Rename Change...** | Its title (the first heading of its main document) and its folder, the number or `g<id>-` prefix kept; the name in saved wholes (`lazyspec: bundles:`) follows, and other changes' documents that name the folder are updated when you say so. |
| A change | **Add New Story...** | Title, capability, ID key, priority, a line of text; writes the requirement with a scenario, a task group with a task, its justification (**Made up** until you fill it in) and its dev notes, with the next free IDs of the whole project (`REZ-R-15` → `REZ-R-16`, never one that any document names), and opens it. |
| A module | **Rename...** | Its name in `config.yaml`'s `groups:` (its id stays: the changes name it). |
| A module | **Add New Change...** | New Change, in this module. |
| A story, change or module | **Delete...** (`Delete`, Mac `Cmd+Backspace`) | A story: its requirement, task group and design.md blocks, after a modal that counts its criteria and tasks. A change: its folder and its name in the saved wholes, after a modal (files, requirements, tasks done) **and** its name typed in. A module: its entry in `config.yaml` and its number everywhere (requires, saved wholes, `keys.yaml`) - choose to keep its changes (they stay without a module) or delete them too - and its name typed in. |
| A story, change or module | **Rename** (`F2`) | As the menu says; `F2` edits an item (task, requirement ...) as before. |

**Asked first:** moving a story to another change, a change to another module, reordering changes (their folders are
renamed) or modules (their numbers change) and deleting each ask in a modal that says what will be written; **Cancel**
changes nothing, and **Undo** shows (and takes back) what was written.

**Order:** **Move Up** / **Move Down** (`Alt+Up` / `Alt+Down`) or drag and drop. The order is kept where it is read:
- **Stories:** the order of their task groups in `tasks.md` (renumbered).
- **Changes:** by name, so the number in front of the folder (`01-`, after a date or `g<id>-`) is counted again for the
  changes of the module; the saved wholes and, when you say so, the documents that name them follow. Only with the
  Plan sorted by name.
- **Modules:** by their numeric id, so the numbers in use are handed out again in the new order - in `config.yaml`
  (ids, `requires`, saved wholes), `keys.yaml` and the `x-group` of every change (a module that came from a `g<id>-`
  folder name gets an `x-group`; the folder keeps its name). It asks first and lists what changes. Only modules whose
  id is a number.

**Drag and drop:** a story onto a change moves it, onto another story puts it before that one; a change onto a module
moves it, onto another change puts it before that one (in its module); a module onto a module puts it before it.

## Refresh

LazySpec picks up changes to the files by itself: an editor, git or the agent. To read everything again
anyway, use **⟳** in the Plan's, Scope's or Undo's title bar, or **⟳** in Read. Refresh
also checks again which documents are out of date.

## Reading: formatted or the source

- **Read** (the book button on a change, spec or group, or `Ctrl+Alt+Enter` / `⌃⌥Enter` in the Plan or the Scope) opens a formatted view
  with a tab per document. For several changes or groups as one, it has a tab per kind of document, with each
  change's part under its title.
  - Click a task, requirement, scenario or section to select it; `Ctrl`/`Cmd`-click selects several.
  - Then **Edit**, **Done**, **Agent** or **Delete** in its action bar. Keys: `Enter`, `Space`, `A`, `Delete`;
    `↑` `↓` move, `Esc` clears.
  - Double-click edits. Tasks have checkboxes. **Source** opens the Markdown itself.
- A **document** clicked in the trees opens formatted (the Markdown preview) or as its source, as
  `lazyspec.documents` says. Right-click for the other one.
- A **task, requirement, scenario or section** clicked opens its file at its line.

## Items: edit, tick, delete, the agent

Right-click an item in the Plan or the Scope (several: `Ctrl`/`Shift`-click), use the buttons on its row, or
use the keys.

| | Keys | |
|---|---|---|
| Edit | `F2` | The item alone in the formatted editor (Save, Cancel); **Edit in the File** for its Markdown. A requirement or scenario of the **main specs**: through a new change (`MODIFIED`, archive it to apply it), or directly. |
| Done / not | `Space`, or its checkbox | Writes `[x]` / `[ ]` into the tasks file. |
| Delete | `Delete` (Mac `Cmd+Backspace`) | Asked first. In a change's documents, it is taken out; a delta spec left empty is deleted. From the main specs, a new change `remove-from-specs-<date>` gets `REMOVED` (a requirement) or `MODIFIED` (a requirement without the scenario), as OpenSpec wants it. Undo puts it back. |
| The agent | `Ctrl+Alt+A` | **Change it** (your note says how) or **write it again** (to match the current specs, proposal and design). |

**The agent** (Claude Code): the work is written as a prompt in `.lazyspec/prompts/`, then you choose how to
run it:

- **Here**: Claude Code in a terminal. It may ask; you answer.
- **In the background**: it decides instead of asking, and its output goes to a channel. When it's done you
  can answer it or have it go on (*Answer Claude Code*, `claude -c`).
- **Save the prompt**: the command to give it is copied.

The choice is the project's default next time (`lazyspec: agent:` in `openspec/config.yaml`), the same as in
LazySpec.

**Out of date**: tasks (or a design) older than the specs they are written from. LazySpec notes what each
document was written from in the change's `.lazyspec-sync.json`, and the extension reads and writes the same
file, byte for byte the same. It is committed with the change, so the team shares it: a change a teammate updated
or marked as in sync is in sync for you too after a pull. (Before 0.9.0: `.lazyspec/sync.json`, one per person -
read once for a change without a file of its own.)

- The first time it happens, you are asked whether to watch for it (`lazyspec: syncCheck:`).
- **Sync Out-of-Date Documents** (the warning button on the change) either has the agent update them (it
  gets what changed, before and now) or marks them as in sync.
- **Several at once**: **Sync All Out-of-Date Changes...** (the warning button in the Plan's title bar, or
  the `⚠` count in the status bar) lists every out-of-date change, all chosen. Untick the ones to leave, then
  update them (one agent run for all of them; each change validated and marked after) or mark them all as in
  sync. Selecting several changes in the Plan (`Ctrl`/`Shift`-click) and pressing `⚠` does the same for those.
- **While the agent works in the background** you can see it:
  - the **status bar** shows a spinner, `Claude Code: <what> · 1:23` (how long it has run), its last step
    in the tooltip; click it for the output.
  - in the **Plan**, the changes it is updating spin and say *updating...* until it's done.
  - the **LazySpec: Claude Code** output shows each step as it happens: the files it reads and edits, the
    commands it runs, what it says, then *done in N s*.
  - the notification (bottom right, or under the bell) has **Cancel**; the Plan's `...` menu has **Show Claude
    Code's Output** and **Stop Claude Code**.
- When the agent is done, the change is **marked as in sync by itself**, as in LazySpec:
  - **In the background**: when Claude Code ends with exit code 0 and `openspec validate <change> --strict`
    passes. Otherwise it isn't marked, and a message says why (also when the OpenSpec CLI isn't there). The
    output lists the files the run changed, or *no file changed*.
  - **Here**: Claude Code runs as the terminal itself. When it ends with 0 you are asked *mark as in sync?*
    (`/exit` also ends with 0 when you stopped it halfway). Without the OpenSpec CLI it isn't marked.
  - A change the agent is already updating can't be sent to it again; with several, it is skipped.
  - Sync runs use `lazyspec.sync.model` (`sonnet` unless you set another).
  - **Save the prompt**: nothing is marked. Once the agent has changed a document the prompt names and the
    change is still out of date, you are offered to mark it.
- It marks against what the agent was given (`<prompt>.sync.json` next to the prompt, the same file LazySpec
  writes and reads). A document the agent rightly left unchanged is in sync too. A spec someone edited during
  the run still shows as out of date.

## Keys: the panes

All of LazySpec's keys, Windows / Linux and Mac side by side: **Help and Keys** (the `?` in the Plan's title
bar, or the LazySpec menu of an open document).

`Ctrl+Alt` and a letter (Mac `⌃⌥`, Control+Option: the same letters), wherever you are. They are the letters
LazySpec in the terminal uses alone: `t` find, `u` undo, `y` out of date, `r` refresh, `a` the agent, `p` `s`
`d` the plan, the scope, the details, `h` back to the document, `Enter` read. The view gets the keyboard, so the arrows, `PgUp`
and `PgDn` work right away; the Plan keeps its selection.

| Windows, Linux | Mac | Goes to |
|---|---|---|
| `Ctrl+Alt+P` | `⌃⌥P` | the Plan |
| `Ctrl+Alt+S` | `⌃⌥S` | the Scope |
| `Ctrl+Alt+D` | `⌃⌥D` | the Details |
| `Ctrl+Alt+U` | `⌃⌥U` | Undo |
| `Tab` / `Shift+Tab` | `Tab` / `⇧Tab` | the next / the previous pane: the Scope, the Plan, Undo, the Details (and round) |
| `Ctrl+Alt+H` | `⌃⌥H` | here: the open document (the formatted editor: its text) |

| Windows, Linux | Mac | In the Plan and the Scope |
|---|---|---|
| `↑` `↓`, `→` `←`, `Enter` | the same | select; open and close a node; open (a document, or an item's document, formatted, at it) |
| `F2` | `F2` (`fn`+`F2` on a laptop) | edit the item |
| `Space` | `Space` | a task done / not done |
| `Delete` | `⌘⌫` | delete (asked first) |
| `Ctrl+Alt+A` | `⌃⌥A` | the agent |
| `Ctrl+Alt+Enter` | `⌃⌥Enter` | Read |
| `Ctrl+Alt+Y` | `⌃⌥Y` | out of date: update, or mark in sync (the change selected) |
| `Ctrl+Alt+R` | `⌃⌥R` | refresh (also in the documents and in Read) |
| `Ctrl+Alt+T` | `⌃⌥T` | Find (anywhere) |
| `Ctrl+F` | `⌘F` | Find, in LazySpec's views and in Read |
| `Ctrl+Down` / `Ctrl+Up` | `⌘↓` / `⌘↑` | Read: the next / previous story (the toolbar's ‹ › too) |
| `Ctrl+wheel`, pinch | `⌘wheel`, pinch | Zoom, in Read (also the `-` `100%` `+` buttons) |

VS Code's own: `Ctrl+B` / `⌘B` shows or hides the side bar, `Ctrl+0` / `⌘0` goes to it, `Ctrl+1` / `⌘1`
to the editor.

## Find

`Ctrl+Alt+T` (Mac `⌃⌥T`), or `Ctrl+F` (`⌘F`) in LazySpec's views and in Read, finds tasks, requirements, scenarios
and sections as you type.

- Each result has a small second line: the document it is in (TASKS, DESIGN, SPECS, OPEN QUESTIONS ...),
  what it is (task, requirement, scenario, section) and its requirement or task group.
- **By document**: type `in:` and the document's name, or its beginning, with your words: `in:design cache`,
  `in:open` (open questions), `in:tasks 1.3`. Alone, `in:design` lists all of that document's items.
- **By kind**: `is:task`, `is:open` (open tasks), `is:req`, `is:scenario`, `is:section`.
- Opening a result puts the keyboard in the document, with the cursor on it, so you can scroll right away. A
  story (or one of its acceptance criteria) opens its story page in Read.

- What you can type:
  - a task number: `1.3`
  - a change and a number: `01 1.3`
  - an item id or its beginning: `OSN-T-04` (that one first, then `OSN-T-040` ...), `OSN-T-0`, `OSN-T`, `osn`;
    a retired id (`openspec/keys.yaml`): what became of it, then its successors
  - an id's parts with spaces: `REZ 15` (*REZ-R-15* first), `rez r 15` (only the requirement), `osn 4`
    (*OSN-T-04*: leading zeros do not matter)
  - words
  - `g1` or `group 1`: one group only
- The buttons on top switch the kind (tasks, open tasks, requirements, scenarios, sections), the document
  (proposal, specs, design ...), and *select several*.
- Each result has buttons: read it, edit, done, the agent, delete.
- With several selected, `Enter` offers delete, the agent, done or not done.

## Changes and groups as one; export

- **Read Changes as One...** (the Plan's `...` menu): a saved whole, or changes you choose.
  - A title, then *save it?* (`lazyspec: bundles:` in `openspec/config.yaml`).
  - **Remove a Saved Whole...** takes one out.
- **Read Groups...** / **Export Groups...**: the groups you choose, with the ones they require added.
- **Export for the Client...**: PDF, Word or HTML, for the client (scenarios as sentences) or technical. It can
  export:
  - the specification, with or without the plan
  - a change
  - chosen changes as one
  - groups
  - a saved whole
  - a spec
- **Export in Another Language...**: the same, translated (DeepL; `translation:` in `netmedia.yaml`).
- **Export Markdown as a Document...**: right-click any `.md` in the Explorer.
- **Export...** in Read exports what you are reading.

## And

| Command | |
|---|---|
| New Change, Validate All, Archive Change | Run the OpenSpec CLI in a terminal (`openspec new change`, `validate --all --strict`, `archive --yes`, asked first). |
| Plan: by Group or Flat; Show or Hide Archived; Sort Changes | Name A-Z, Z-A, or recently modified. |
| Open LazySpec (Terminal UI) | The terminal version, in an editor tab. |
| Open openspec/config.yaml, Help | |

## What it needs

- A folder with an `openspec/` folder: at its top, or up to three levels below it (a monorepo, `apps/portal`);
  `lazyspec.roots` names deeper ones.
- **The OpenSpec CLI** for validate, new change and archive: `npm install -g @fission-ai/openspec`.
- **git** for undo. **Claude Code** (`claude`) for the agent.
- **PowerShell** for export and the terminal UI. It is built into Windows; on macOS and Linux install
  PowerShell 7 (`brew install powershell`, https://aka.ms/powershell).
- **Python 3.10+ with `python-docx`** for Word and PDF export (Netmedia documents, made by netmedia-document;
  the extension carries it). **Word** for PDF export (it exports the Word document).

Export uses the project's own LazySpec (`tools/lazyspec/lazyspec.ps1`) when it has one, otherwise the copy
built into the extension. The project's template copy (`documentTemplate`, Word and PDF), its HTML look (`documentTheme`) and
every other project setting work the same as in LazySpec; see
[LAZYSPEC.md](https://github.com/netmedia/lazyspec/blob/develop/tools/lazyspec/LAZYSPEC.md).

## Settings

| Setting | Default | |
|---|---|---|
| `lazyspec.openOnStartup` | `true` | Opening a folder with `openspec/` (`code .` there) shows LazySpec's sidebar |
| `lazyspec.documents` | `formatted` | A document clicked opens in the formatted editor (`formatted`), the preview (`preview`) or as its Markdown (`source`) |
| `lazyspec.openMarkdownFormatted` | `true` | openspec's `.md` files open in the formatted editor wherever they are opened from (`workbench.editorAssociations`) |
| `lazyspec.editor` | `formatted` | Edit on an item: the item alone in the formatted editor (`formatted`), or its lines in the Markdown (`source`) |
| `lazyspec.grouped` | `true` | The plan by group (in projects that group their changes) |
| `lazyspec.showArchived` | `false` | Archived changes at the end of the plan |
| `lazyspec.sort` | `name` | `name`, `name-desc`, `recent` |
| `lazyspec.roots` | `[]` | Projects deeper than the workspace's folders, e.g. `apps/portal` |
| `lazyspec.openspec` | `openspec` | The OpenSpec CLI |
| `lazyspec.sync.model` | `sonnet` | The model of sync runs (`--model`); empty: Claude Code's default |
| `lazyspec.powershell` | | Empty: `powershell.exe` on Windows, `pwsh` elsewhere |
| `lazyspec.script` | | A `lazyspec.ps1` of your choice |

## Groups

A project groups its changes (phases, modules, packages the client can order on its own) in
`openspec/config.yaml`:

```yaml
groupLabel: "Phase"          # what a group is called (default Group)
groupLabelPlural: "Phases"
groups:
  - id: 1
    name: "Launch"
    description: "Sign-up, ordering and payment live"
  - id: 2
    name: "Loyalty"
    requires: [1]
```

Each change names its group with `x-group: <id>` in its `.openspec.yaml`. If that is missing, LazySpec looks
for the line `Phase: 1 – Launch` under the title of the change's first document, then for the folder prefix
`g1-`. A schema with `grouping: [group]` turns grouping on.

## Install

From the root of the LazySpec repository:

```
.\install-vscode.exe                  # Windows: every VS Code, Cursor, Windsurf, VSCodium found
.\install-vscode.exe -Editor cursor    # only these editors
.\install-vscode.exe -Extension md     # only these extensions (lazyspec, md)
./install-vscode.sh                   # macOS, Linux (--only md for one extension)
```

It installs both extensions of the repository: LazySpec (`vscode/lazyspec.vsix`) and netmedia.md (the newest
`netmedia-md/releases/netmedia.md-<version>.vsix`). For each editor and extension it runs
`<editor> --install-extension <vsix> --force`, and shows the version it had and the one it has now. `-Uninstall`
(`--uninstall`) removes them. After a `git pull`, run it again to update. Or in the editor: **Extensions: Install
from VSIX...** and pick the `.vsix`.

To build it yourself: `cd vscode`, `npm install`, `npm run package`.

## Develop

- `npm test`: the reading and the operations (node only). Includes a check that the out-of-date notes are the
  same as LazySpec's own.
- `npm run test:vscode`: the extension inside a downloaded VS Code, on a copy of the demo project in git.
- To debug, press `F5` with the `vscode` folder open.
