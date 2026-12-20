---
subtitle: How it works, install, every tool and workflow
author: Netmedia
language: en
toc: true
---

# LazySpec — Developer Guide

How LazySpec works, how to install it and add it to a project, and how to use each of its three tools day to day:
the terminal UI, the VS Code extension and LazySpec for Claude. Full reference:
[`tools/lazyspec/LAZYSPEC.md`](../tools/lazyspec/LAZYSPEC.md).

## What LazySpec is

LazySpec shows a project's OpenSpec specs and changes, lets you work on them item by item, and turns them into
client-ready PDF, Word or HTML documents. It comes as three tools on the same files:

- **The terminal UI** (`lazyspec`): one terminal screen, keys only, the sibling of LazyBicep (same look, same keys,
  PowerShell without modules). Windows (Windows PowerShell 5.1 or PowerShell 7) and macOS (PowerShell 7).
- **The VS Code extension**: the same in VS Code, Cursor, Windsurf or VSCodium - a sidebar, a formatted reader and
  a formatted editor.
- **LazySpec for Claude**: the same specs and changes as tools for Claude, in Claude Desktop (Chat and Cowork) and
  Claude Code - for product managers who refine, clarify and investigate specs in a chat, without an editor, a
  terminal or git.

Use it when a project follows spec-driven development with [OpenSpec](https://github.com/Fission-AI/OpenSpec) and
you want to:

- browse `openspec/specs/` (platform pages and capability specs) and `openspec/changes/` (stage, task progress,
  capabilities touched) without opening files one by one;
- read any spec or change formatted, and find any task, requirement, scenario or section by number, id or words;
- edit, tick, delete or rewrite single items, and change a main spec the OpenSpec way (through a change);
- see which tasks and designs are older than the specs they were written from, and have the agent update them;
- undo anything in `openspec/` since the last commit, piece by piece;
- run the OpenSpec CLI (validate, archive, new change) and see its output in the same place;
- export the specification, one change, several changes or groups as one document for the client, in the company
  look, optionally translated.

It works alongside the OpenSpec CLI, openspec-ui and coding agents such as Claude Code: every tool reads the same
files and refreshes by itself when they change.

**Source:** `git@github.com:netmedia/lazyspec.git` (branch `develop`). Every script explains itself with `-Help`.

## How it works

![Three ways in, one openspec/ folder, the same documents out](images/diagram-architecture.png)

**One source of truth.** Everything LazySpec shows and changes is in the project's `openspec/` folder, in git:
the main specs, the changes with their documents, `openspec/config.yaml` and its `lazyspec:` block. Nothing is kept
in a database or on one person's PC that the team needs. Two small files sit next to it:

- each change's `.lazyspec-sync.json`: what its documents were written from, so everyone sees the same *out of
  date*; it is committed with the change;
- `netmedia.yaml` in the project's root: the export folder and the translation settings every Netmedia tool shares.

**Three tools, one behaviour.** The terminal UI is `tools/lazyspec/lazyspec.ps1`. The VS Code extension has its own
TypeScript engine (`vscode/src/model.ts` reads the files, `ops.ts` changes them), and LazySpec for Claude bundles that
same engine as an MCP server. So an item edited, a task ticked or a requirement removed lands in the files the same
way, whichever tool did it, and you can switch between them at any time.

**One exporter.** Every PDF, Word and HTML document is made by `lazyspec.ps1` - also when you export from VS Code or
from Claude. Word and PDF are Netmedia documents made by the `netmedia-document` generator (the installed plugin's,
else LazySpec's own copy); HTML takes the project's document theme.

**What it hands off.** LazySpec doesn't re-implement OpenSpec: validate, archive, new change and a document's
template come from the OpenSpec CLI. Writing whole documents again (out-of-date tasks, an item to change or write
again) goes to Claude Code as a prompt. Undo reads git's last commit, and LazySpec for Claude saves the work as a
pull request.

**The rules every tool keeps:**

- A main spec's requirements and scenarios are never edited in place: LazySpec makes a change for it (`MODIFIED`,
  `REMOVED`), applied when the change is archived - as OpenSpec wants it. In the terminal and VS Code you may choose
  *directly* instead.
- Only the lines you change are written back; the rest of a file stays as it was, byte for byte.
- Nothing is deleted or archived without asking first, and everything since the last commit can be undone.

### Which tool for whom

| | Terminal UI | VS Code extension | LazySpec for Claude |
| --- | --- | --- | --- |
| For | Developers who live in the terminal | Developers in VS Code, Cursor, Windsurf | Product managers, analysts; anyone in a chat |
| Runs in | Windows Terminal, PowerShell, iTerm2 | The editor's sidebar and editor tabs | Claude Desktop (Chat, Cowork), Claude Code |
| You work by | Keys | Clicks, keys, the formatted editor | Asking Claude in your own words |
| Install | `install.exe` or the project's kit | `install-vscode.exe` | `lazyspec.mcpb`, or `/plugin install lazyspec@netmedia` |
| Needs | PowerShell; OpenSpec CLI for the actions | The editor; PowerShell for exports | Node (Claude Desktop has it); PowerShell for exports; git for saving |

### What each can do

| | Terminal UI | VS Code | Claude |
| --- | --- | --- | --- |
| Scope and plan, details, groups | ✓ | ✓ | ✓ (`list_specs`, `list_plan`) |
| Read formatted, one tab per document | ✓ | ✓ | ✓ (`read_document`) |
| Find by task number, item id, words, group | ✓ | ✓ | ✓ (`find`) |
| Edit one item, tick a task, delete | ✓ | ✓ (formatted editor) | ✓ (`edit_document`, `tick_task`, `remove_items`) |
| Main spec changed through a change | ✓ | ✓ | ✓ (`change_spec_requirement`, `remove_items`) |
| Initialize OpenSpec in a project | ✓ (`Enter` where there is no `openspec/`) | ✓ (Initialize OpenSpec Here) | - (`netmedia:openspec-init` in Claude Code) |
| Write a new change and its documents (its group, its schema, the proposal by the agent or the template) | ✓ (`n`) | ✓ (New Change) | ✓ (`new_change`, `instructions`, `write_document`) |
| Out of date: see, update, mark in sync | ✓ (agent: Claude Code) | ✓ (agent: Claude Code) | ✓ (Claude updates them itself) |
| Hand an item to the agent | ✓ | ✓ | - (Claude is the agent) |
| Undo since the last commit: a piece, a file | ✓ | ✓ | ✓ (`undo_list`, `undo`) |
| Undo several or all; a sync's record back with it | ✓ (`Space`, `a`, `A`) | ✓ (select, Undo All) | - |
| Validate, archive | ✓ | ✓ | ✓ |
| Changes as one, saved bundles | ✓ | ✓ | ✓ (`save_bundle`, `remove_bundle`; read and export by its name) |
| Export PDF, Word, HTML; Markdown; another language | ✓ | ✓ | ✓ (`export_document`) |
| Read the code (read-only) | - | (the editor) | ✓ (`search_code`, `read_code`) |
| Save as a pull request | - (you commit) | - (you commit) | ✓ (`save`) |
| Netmedia tools: estimate, offer, plan, documents, translation | - | - | ✓ (`run_tool`) |

### The files

| Path | What | Committed |
| --- | --- | --- |
| `openspec/specs/<capability>/spec.md` | The main specs: what the system does | Yes |
| `openspec/changes/<change>/` | A change: `proposal.md`, `specs/` (delta specs), `design.md`, `tasks.md`, other workflow documents | Yes |
| `openspec/changes/<change>/.lazyspec-sync.json` | What the change's documents were written from (out of date) | Yes |
| `openspec/changes/archive/` | Archived changes | Yes |
| `openspec/config.yaml` | Schema, language, groups, and the `lazyspec:` block (titles, diagrams, bundles, agent, syncCheck, theme) | Yes |
| `openspec/keys.yaml`, `openspec/project-tasks.md` | Item-id keys and retired ids; the project's own tasks | Yes |
| `netmedia.yaml` (project root) | Export folder, DeepL and Hašek settings, shared by every Netmedia tool | Yes |
| `openspec/exports/` (or `exportDir`) | Documents for the client | Usually not (`.gitignore`) |
| `.lazyspec/prompts/` | Prompts handed to Claude Code | No (`.gitignore`) |
| `lazyspec.json` or `tools/lazyspec/lazyspec.json` | Terminal UI and export defaults | Yes |

## Install from scratch (on your PC)

Install LazySpec once per PC, then type `lazyspec` anywhere inside a project. Nothing goes into the project. The VS
Code extension and LazySpec for Claude install separately: see their chapters.

### Prerequisites

| Need | For | How |
| --- | --- | --- |
| Windows PowerShell 5.1 or PowerShell 7 | Everything (Windows) | Built into Windows |
| PowerShell 7 | Everything (macOS) | `brew install powershell` |
| OpenSpec CLI | Actions: validate, archive, new change, `openspec init` | `npm install -g @fission-ai/openspec` |
| Execution policy that runs local scripts | The `Profile` install | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| Microsoft Edge or Google Chrome | The data-model diagram in Word and PDF | Windows: Edge is always there. macOS: Chrome or Edge in `/Applications` |
| Python 3.10+ with `python-docx` | Word and PDF export (netmedia-document makes them) | The Netmedia environment `~/.netmedia/python`, or python.org; then `python -m pip install python-docx` |
| Microsoft Word | PDF export (it exports the Word document); the contents' page numbers | Windows or macOS (Word for Mac) |
| Claude Code | Handing work to the agent (`a`, `y`) | `npm install -g @anthropic-ai/claude-code` |
| DeepL key in `DEEPL_AUTH_KEY` | Export in another language | Optional, see Integrations |
| Figma token | Fresh FigJam diagrams in exports | Optional, see Integrations |

### Steps

1. Clone the repo: `git clone git@github.com:netmedia/lazyspec.git D:\Development\Netmedia\LazySpec`
2. In the repo, pick an install mode:
   - `.\install.exe Profile` — a `lazyspec` function in your PowerShell profiles. Runs the project's own copy if it has one, else this repo's copy. A `git pull` updates it. **Recommended for developers.**
   - `.\install.exe Global` — a copy in `%LOCALAPPDATA%\Programs\LazySpec` on your user PATH. Works in cmd and other shells. Fixed version until you reinstall.
   - `.\install.exe Both` — the project's copy first, else the global one.
3. Open a **new** terminal.
4. `cd` into any project with an `openspec\` folder and run `lazyspec`.

LazySpec finds the project as the nearest folder with `openspec\` above the current folder, so you can start it from any subfolder.

### On macOS

The `.exe` launchers and `install` are for Windows; on macOS start the `.ps1` with `pwsh`.

1. `brew install powershell` (once).
2. Clone the repo, e.g. to `~/Development/LazySpec`.
3. In a project with its own kit: `pwsh tools/lazyspec/lazyspec.ps1`. Without a kit: `pwsh ~/Development/LazySpec/tools/lazyspec/lazyspec.ps1` inside the project, or with `-Root <project>`.
4. Plain `lazyspec` in every terminal: an alias to the repo's copy (a `git pull` updates it):
   - zsh: `echo "alias lazyspec='pwsh -NoProfile -File ~/Development/LazySpec/tools/lazyspec/lazyspec.ps1'" >> ~/.zshrc`
   - fish: `alias --save lazyspec 'pwsh -NoProfile -File ~/Development/LazySpec/tools/lazyspec/lazyspec.ps1'`
5. Put the kit into a project with `pwsh initintoproject.ps1 <project>`.

Keys on a Mac: `⌃T` `⌃U` `⌃Y` `⌃S` (Control) work as on Windows - LazySpec turns the terminal's own uses of them off while it runs; or `⌥T` `⌥U` `⌥Y` `⌥S` (Option) once the terminal sends Option as Meta (Terminal: *Use Option as Meta key*; iTerm2: *Left Option key: Esc+*). `Del` is `fn ⌫`, `Home` `End` `PgUp` `PgDn` are `fn` with the arrows; the help shows them that way.

Differences from Windows: PDF needs Word for Mac; without it a Word document gets its contents' page numbers when you open it in Word (right-click the contents, Update Field); per-user data (the translation cache) is in `~/Library/Application Support/LazySpec`. Paths in `openspec/config.yaml` may use `/` or `\` on both systems.

### Verify

- `lazyspec -Help` prints the guide.
- In a project, `lazyspec` opens the Home screen; `?` shows the keys and the version.
- `openspec --version` answers (needed only for the actions).

### Keep it current or remove it

| Command (in the repo) | What it does |
| --- | --- |
| `git pull` | Updates a `Profile` install immediately |
| `.\install.exe Update` | After a pull: the global copy and the profile function get the new version (old → new shown) |
| `.\install.exe -Uninstall` | Removes the function and the global copy |

The `.exe` files are thin launchers for the `.ps1` of the same name, so no execution policy prompts and double-click works. They aren't code-signed; SmartScreen may ask once on a new PC.

## Add LazySpec to a project

Put the kit into the project when the whole team should run the same version without installing anything. A project's own copy always wins over a PC install.

![Setup paths: PC install or project kit](images/diagram-setup-paths.png)

Both paths end on the same Home screen; a project's own kit always wins over the PC install.

### Which way to choose

| | Installed on the PC | In the project (kit) |
| --- | --- | --- |
| What lives where | Nothing in the project | `tools\lazyspec\` + `lazyspec.exe` in the root, committed |
| Set up | `.\install.exe Profile` once per PC | `.\initintoproject.exe <project>` once per project |
| Start | `lazyspec` anywhere in the project | `.\lazyspec.exe` in the root (or `lazyspec` with the profile function) |
| Version | The repo's (`git pull`) or the global copy's | The project's: same for everyone |
| Settings file | `lazyspec.json` in the project root | `tools\lazyspec\lazyspec.json` |
| Best for | Internal projects, people who use it everywhere | Client projects, mixed teams, CI-like reproducibility |

The VS Code extension and LazySpec for Claude export with the project's own `tools/lazyspec/lazyspec.ps1` when it
has one, so a kit pins their export too.

### Scenario A: new project, no OpenSpec yet

1. From the LazySpec repo: `.\initintoproject.exe D:\Development\Netmedia\MyProject` (add `-DryRun` first to preview).
2. `cd D:\Development\Netmedia\MyProject`
3. `openspec init` — creates `openspec\` (LazySpec never creates or touches it). In Netmedia projects `netmedia:openspec-init` does it the Netmedia way: schemas, `config.yaml`, document theme, `netmedia.yaml`.
4. `.\lazyspec.exe`
5. Add `.lazyspec/` to `.gitignore` (the agent's prompts; commit each change's `.lazyspec-sync.json`), and `openspec/exports/` too (or decide to commit what was sent to the client).
6. Commit `tools\lazyspec\` and `lazyspec.exe`.

### Scenario B: existing project that already uses OpenSpec

Same as A without `openspec init`. LazySpec reads the existing `openspec/specs`, `openspec/changes` and any custom workflow schema immediately.

### Scenario C: use the PC install only (no kit)

Nothing to add. Optionally create `lazyspec.json` in the project root for settings, and a `lazyspec:` block in `openspec/config.yaml` for export settings. Tell the team to install LazySpec on their PCs.

### What gets created

| Path | What | Replaced by `-Update` |
| --- | --- | --- |
| `lazyspec.exe` (root) | Launcher, so it starts from the root | Yes |
| `tools/lazyspec/lazyspec.ps1` | The program | Yes |
| `tools/lazyspec/lazyspec.exe` | Launcher | Yes |
| `tools/lazyspec/kit.json` | Version + list of kit files | Yes |
| `tools/lazyspec/LAZYSPEC.md` | Full reference | Yes |
| `tools/lazyspec/export-texts.json` | Export texts per language (en, hr, de, nl) | Yes |
| `tools/lazyspec/lazyspec.json` | Project settings (you create it) | No, kept |

### Update or remove the kit

- **Update:** `.\initintoproject.ps1 <project> -Update` replaces the kit files; `openspec/` and `lazyspec.json` stay.
- **Remove:** `.\initintoproject.ps1 <project> -Remove [-DryRun]` deletes the kit and moves `tools\lazyspec\lazyspec.json` to `lazyspec.json` in the root. Commit the removal; the team then installs LazySpec on their PCs.
- **Install on a PC from a project's kit:** `.\lazyspec.exe -Install Profile|Global|Both`, `.\lazyspec.exe -Uninstall`.

In PowerShell always type `.\lazyspec.exe` (or `.\lazyspec`): PowerShell never runs a program from the current folder by name alone. In cmd, `lazyspec` is enough.

## The terminal UI: screens and keys

**The same keys everywhere:** `t` find, `u` undo, `y` out of date - the letter on every screen where nothing is typed, and `Ctrl+T`, `Ctrl+U`, `Ctrl+Y` on every screen, also while typing (`Alt+` the same; on a Mac `⌃` or `⌥`, see *On macOS*). In the item editor, save (`Ctrl+S`) or leave it (`Esc`) first. `Esc` brings you back to where you were.

Home is where you start and `?` always shows the keys.

| Screen | How you get there | What it shows |
| --- | --- | --- |
| Home | Start | Left: **Scope** (specs) and **Plan** (changes). Right: a summary of the selected item |
| Read | `Enter` | The whole spec, or a change's documents as tabs (proposal, delta specs, models, design, tasks ...) |
| Changes as one | `m` | Saved bundles on top, active changes below; mark changes that go to the client together |
| Find | `t` (`Ctrl+T` anywhere) | Tasks, requirements, scenarios and sections matching what you type, with the document each is in; `Enter` opens one in Read, at it |
| Undo | `u` | Every change to `openspec/` since the last commit, piece by piece; undo one, or a whole file |
| Run | `v`, `A`, `n`, `x` | OpenSpec CLI or export output, coloured (✓ passed, ✗ failed, ⚠ warnings) |
| Help | `?` | Keys, the version and credits |

**List symbols.** Scope: `◆` platform page (`platform-*`), `●` capability spec, with requirement count. Plan: `○` draft (no tasks), `◆` in progress, `●` completed, `·` archived (shown with `.`), with done/total tasks; `!` before the count: its documents are out of date.

**Details pane.** A spec shows requirement and scenario counts, purpose, requirements and the changes that will touch it (`+` added, `~` modified, `-` removed). A change shows progress, what is out of date, tasks by group, capabilities touched, why, and which workflow documents exist (`✓` done, `○` not yet).

### What it looks like

The screenshots below come from LazySpec 0.10.0 itself, run on the made-up demo project in
[`examples/acme-portal`](../examples/acme-portal/) (Acme Portal).

**Home, a spec selected:** its purpose, its requirements, and the changes that will touch it.

![Home screen with the User accounts spec selected](images/screen-home-spec.png)

**Home, a change selected (Tab to Plan):** progress, tasks by group, capabilities, why, and which documents exist.

![Home screen with an in-progress change selected](images/screen-home-change.png)

**Read, delta specs tab:** requirements as `◆`, scenarios as `▸` with WHEN / THEN. Use `←` `→` to switch between Proposal, Specs, Design, Tasks and Models; `↑` `↓` pick an item (`▸`) to edit, delete or hand to the agent.

![Read screen showing a change's delta specs](images/screen-read-specs.png)

**Read, tasks tab:** done tasks `✓`, open ones `○`, by group; `Space` ticks the picked task.

![Read screen showing a change's tasks](images/screen-read-tasks.png)

**Help (`?`):** every key of every screen, the version and the links.

![Help: the keys of every screen](images/screen-help.png)

### Prompts and choices

Every question LazySpec asks appears in the bottom line of the screen. `←` `→` choose, `Enter` takes the chosen
one, the letter shown in the bottom line takes it at once, `Esc` cancels.

| Prompt | When | Choices |
| --- | --- | --- |
| Export the specification as | `x` on Home | PDF, Word, HTML |
| What goes in | After the format, with active changes | Specs only, Specs + the plan, Chosen changes as one |
| For whom | Then | For the client (scenarios as sentences), Technical (as written) |
| New change | `n` | The name (kebab-case), its group, its schema, then its proposal: the agent, the template, later |
| Archive `<change>`? | `A` | Yes, No (open tasks are counted first) |
| Delete `<item>`? | `Del` in Read or Find | Yes, No |
| Edit a main spec | `Enter` on a requirement or scenario of `openspec/specs/` | Through a change (`MODIFIED`), Directly |
| The agent | `a` on an item | Change it (your note), Write it again (from the specs) |
| How to run the agent | Each time work goes to Claude Code | Here, In the background, Save the prompt |
| Out of date | `y` on a change with `!` | Update them (the agent), Mark them as in sync |
| Watch for this in this project? | The first time a change is out of date | Yes, watch; No (`lazyspec: syncCheck:`) |
| Marked items | `Enter` in Find with items marked | Delete them, Change them (the agent), Write them again (the agent), Unmark them |
| Changes as one | `Enter` in Changes as one | The title, then Save the bundle or Not now |
| Undo this piece / file? | `Enter` in Undo | Yes, No |
| Undo the marked? | `Enter` in Undo with rows marked | Yes, No (the count of files and pieces) |
| Undo everything? | `A` in Undo | Yes, No (the count of files and out-of-date records) |
| Put the out-of-date record back too? | After an undo in a change that was synced since the last commit | Yes, No |
| Stop? | `Esc` while the CLI or an export runs | Yes, No |

### Keys

| Screen | Keys |
| --- | --- |
| Home | `↑` `↓` select · `Tab` / `Shift+Tab` next / previous pane (Scope, Plan, Undo, details) · `→` into details, `←`/`Esc` back · `z` zoom details · `PgUp` `PgDn` `Home` `End` scroll details · `Enter` read · `p` `s` `d` plan, scope, details · `h` back to the document · `v` validate all · `A` archive change · `n` new change · `x` export · `m` changes as one · `Space` choose a group · `c` fold a group · `g` grouped/flat · `t` find · `y` out of date · `u` undo · `e` edit · `o` sort · `.` archived · `/` filter · `r` refresh · `?` help · `q` quit |
| Read | `↑` `↓` pick a task, requirement, scenario or section (else scroll) · `Enter` edit it · `Space` done/not · `Del` delete · `a` agent · `PgUp` `PgDn` scroll · `←` `→` previous/next document · `x` export this item · `e` the whole file · `t` find · `u` undo · `y` out of date · `r` refresh · `Esc` back |
| Changes as one | `↑` `↓` select · `Space` mark · `a` all/none · `Enter` continue · `d` remove saved bundle · `Esc` cancel |
| Find | type · `↑` `↓` select · `Tab` all / tasks / open tasks / requirements / scenarios / sections · `Shift+Tab` the document · `Enter` open in Read · `→` mark (`Space`, `a`, `g`), then `Del` delete or `Enter` delete / change / write again · `Esc` back |
| Edit | type · arrows `Home` `End` move · `Enter` new line · `Ctrl+S` save · `Esc` cancel |
| Undo | `↑` `↓` select · `Enter` undo it (or the marked) · `Space` mark · `a` all / none · `A` undo all · `r` refresh · `Esc` back |
| Run | `PgUp` `PgDn` `Home` `End` scroll · `Esc` stop (asked first); when done `Enter`/`Esc` back |

The screen refreshes by itself when files under `openspec/` change, whether from your editor, git or an agent.

## Workflows in a project

Each scenario below is a recipe: when to use it, then the steps in the terminal UI. Commands are shown as `lazyspec`;
with a project kit in PowerShell use `.\lazyspec.exe`. The same workflows in VS Code and in Claude are in their own
chapters below.

### Typical change lifecycle

![Change lifecycle: 8 steps, 2 loops](images/diagram-change-lifecycle.png)

LazySpec refreshes as files change, so you can keep it open through every step; the dashed lines are the two loops: client feedback and failed validation.

### 1. Get an overview of the project

**When:** starting the day, joining a project, before a client meeting.

1. `lazyspec` in the project.
2. Scope list: platform pages first (overview on top), then capability specs.
3. `Tab` to Plan: each change's stage and task progress.
4. `o` cycles sort (name A–Z, Z–A, recently modified); `/` filters; `.` shows archived changes; `p`, `s`, `d` jump to the plan, the scope and the details; `h` goes back to the document last read.
5. `z` widens the details pane for a long summary.

![z: the details over the whole width](images/screen-zoom.png)

![/ filters the lists as you type](images/screen-filter.png)

### 2. Start a new change

**When:** a new feature, fix or refactor needs a spec before code.

1. Home, `n`, type the name (spaces become `-`, e.g. `add-user-signup`).

   ![n asks the new change's name](images/screen-new-change.png)

2. When the project has groups, choose the change's group (`1`, `2` ... or `n` for none); when there is more than
   one schema, its schema (the project's default first, e.g. `tiny` for a small change).
3. LazySpec runs `openspec new change <name> --schema <schema>`, shows the output and writes `x-group: <id>` into
   the change's `.openspec.yaml`.
4. Then its proposal: `a` the agent writes it from your description, `t` from the schema's template (opened in
   `$VISUAL`/`$EDITOR`), `l` later. The change appears in Plan as `○` draft; `e` opens its proposal.
5. Number changes (`01-...`, `02-...`) if you want the Plan list in delivery order.

### 3. Review a change or spec

**When:** code review of a spec, checking an agent's output, preparing questions for the client.

1. Select it, `Enter`.
2. `←` `→` switch documents in the order the change's workflow schema defines; other `.md` files in the folder come last.
3. `e` edits the document you're reading; the view refreshes on save.

### 4. Track implementation progress

**When:** during development and standups.

- Progress comes from `tasks.md` (`## 1. Group` + `- [ ]` / `- [x]`), or the file the schema's `apply.tracks` names.
- Plan shows done/total; the details show tasks by group with a bar each.
- A change with all tasks ticked turns `●` completed.

### 5. Validate

**When:** before a commit or PR, after an agent wrote specs.

1. Home, `v` — runs `openspec validate --all --strict --no-interactive`.
2. Fix anything marked `✗`, then `v` again.

![The run screen: the OpenSpec CLI's validation, every change and spec passed](images/screen-validate.png)

### 6. Archive a finished change

**When:** the change is implemented and merged.

1. Select it, `A` (`Shift+A`). LazySpec asks first and shows the open task count.
2. It runs `openspec archive <change> --yes`: delta specs merge into `openspec/specs`, the folder moves to `changes/archive/<date>-<name>/`.
3. Commit the result.

![A asks before it archives a change](images/screen-archive.png)

### Exports at a glance

![Export pipeline: what, options, look, result](images/diagram-export-pipeline.png)

Scenarios 7 to 11 are all the same pipeline: the UI asks the options in order, the command line takes them as parameters, and the project's `config.yaml` decides the look.

### 7. Export the whole specification for the client

**When:** a functional specification, an offer annex, a milestone sign-off.

1. Home, `x`, pick format: `p` PDF, `w` Word, `h` HTML.
2. With active changes: specs only, or with the plan (active changes after the specs).
3. `c` for the client (scenarios as plain sentences, `MUST`-style keywords removed) or `t` technical (as written).
4. The file lands in `openspec\exports\<project>-specification-<date>.<ext>` and opens (another folder: `exportDir` in `netmedia.yaml`).

Every export has a cover and a contents; in PDF the contents shows page numbers with dot leaders, as Word's does. Tables get column widths from their content: short columns as wide as their longest word or identifier, the rest to the longest text, the same in PDF, HTML and Word.

![Export prompt at the bottom of the Home screen: PDF, Word or HTML](images/screen-export-prompt.png)

![Then what goes in: the specs only, with the plan, or chosen changes as one](images/screen-export-options.png)

Command line: `lazyspec -Export Pdf`, `lazyspec -Export Word -IncludeChanges -ClientFriendly -Open`, `-Out D:\Clients\X.pdf` to write elsewhere.

### 8. Export one change or spec

**When:** sending a single feature proposal for approval.

1. Open it (`Enter`), `x`, pick format and client/technical.
2. Output: `openspec\exports\<project>-<name>-<date>.<ext>`, a chapter per workflow document.

Command line: `lazyspec -Export Pdf -Item add-user-login`.

### 9. Export several changes as one document

**When:** a release or a client order spans several changes.

1. Home, `m`. `Space` marks changes (`a` all/none), `Enter`.
2. Give a title (on the cover and in the file name); choose `s` to save the bundle or `n` not now.
3. Read shows them together, one tab per document kind; `x` exports.
4. Saved bundles sit in `openspec/config.yaml` under `lazyspec: bundles:` and appear at the top of `m` next time.

![Changes as one screen: a saved bundle on top, one change marked](images/screen-changes-as-one.png)

Command line: `lazyspec -Export Word -Item add-user-signup,add-online-payments -Title "Online payments"`, or `-Item <bundle-key>`.

### Groups: phases, modules, packages

**When:** the client chooses what to order by phase or module (groups 1, 3 and 7 now, the rest later).

1. List the groups in `openspec/config.yaml` (top level): `groups:` with `id`, `name`, optional `description` and `requires: [<ids>]`. `groupLabel` / `groupLabelPlural` say what they're called (default Group/Groups; e.g. Phase/Phases).
2. Each change names its group: `x-group: <id>` in its `.openspec.yaml` (fallbacks: the line `Group: <id> – <name>` under its first document's title, the folder prefix `g<id>-`). The schema's `grouping: [group]` turns grouping on.
3. Home shows the plan by group: a row per group with its changes and task progress. `c` folds a group, `g` toggles grouped/flat; the group's details list what it requires, its capabilities and cross-group dependencies.
4. `Space` chooses groups; the groups they require come along (`+`). `Enter` reads them, `x` exports one document: a part per group, its changes under it, the group names on the cover.
5. Find in one group: `t`, then `g1` or `group 1` with your words.

![The plan by phase: a row per phase with its changes; the phase's details](images/screen-groups.png)

![Space chooses phases: Phase 2 requires Phase 1, so both are chosen; Enter reads them, x exports them](images/screen-groups-chosen.png)

Command line: `lazyspec -Export Pdf -Groups 1,3` (with the groups they require), `-Item group:2` (that group alone). A saved bundle can hold `groups: 1, 3` instead of `changes:`.

### 10. Turn any Markdown into a branded document

**When:** meeting notes, summaries, letters to the client.

1. Write the `.md` anywhere inside the project; add optional front matter (`title`, `subtitle`, `client`, `author`, `date`, `language`, `toc`, `cover`).
2. `lazyspec -Export Word -Markdown "openspec_meetings\2026-11-04 summary.md"` (or `Pdf`, `Html`).
3. The document is written next to the `.md` in the project's theme or template.
4. Pictures: a line with only `![caption](images/flow.png)` (the path relative to the `.md`) puts the picture in, the page's width at most, the caption under it. A `|` inside a table cell is written `\|`.

### 11. Export in another language

**When:** specs are written in Croatian but the reader speaks English or German (or the reverse).

1. Set up DeepL once (see Integrations).
2. `lazyspec -Export Pdf -Language en`; for DeepL beta languages such as Croatian add `-Beta`.
3. Exports into Croatian are checked by Hasek/ispravi.me; findings go to `<document>.hasek.md`. Nothing is changed automatically.
4. Translations are cached in `%LOCALAPPDATA%\LazySpec\translations\`, so re-exports cost no DeepL characters.

### 12. Add diagrams from FigJam

**When:** a change or capability has a flow drawn in FigJam or Figma.

1. In FigJam: select the section, Copy link to selection.
2. Add it under `lazyspec: diagrams:` in `openspec/config.yaml` (per change: `change:` for the whole change, or per capability), or point to an image file.
3. Export once with a Figma token: the PNG is saved in the change's `diagrams\` folder, the space around its part of the process cut off. Commit it so exports work for everyone without Figma.
4. `-KeepDiagrams` uses saved images only; `-RefreshDiagrams` always fetches the latest.
5. Placement: the whole change's diagram (`change:`) opens the Specifications chapter, before the list of capabilities; a capability's diagram opens that capability. All diagrams of a change from the same Figma file are shown at the scale of the whole change's diagram, so the boxes are equally large everywhere.

### 13. Give documents the company look

**When:** any project whose documents go to a client.

- **Word and PDF are Netmedia documents** (netmedia-document): the Netmedia cover, contents, styles, header and footer, the latest Netmedia template by default.
- **The project's own copy of the template:** `documentTemplate:` pointing to a `.docx` (`netmedia:openspec-init` puts `openspec/artifacts/Document template.docx` there; `netmedia-document:theme` refreshes it). It keeps the cover's `DOCUMENT TITLE` paragraph and the `Table of contents` title.
- **HTML:** `documentTheme:` pointing to a YAML in the project, with `fonts/` and logos next to it; not set, `openspec/artifacts/document-theme.yaml` when it's there. Start from [`examples/document-theme/document-theme.yaml`](../examples/document-theme/document-theme.yaml).
- `-Template` / `-Theme` override for one export.

### 14. Work alongside Claude Code

**When:** an agent writes or updates specs, designs and tasks.

1. Keep LazySpec open in a second terminal pane (or the VS Code sidebar).
2. As the agent writes files under `openspec/`, Home and Read refresh by themselves.
3. Review what it wrote in Read, `u` to see every change since the last commit, `v` to validate, then commit.

### 15. Custom workflow schemas and models

**When:** the project uses its own OpenSpec schema (e.g. `feature`, `greenfield`).

- LazySpec finds the schema as the CLI does: the change's `.openspec.yaml`, then `openspec/config.yaml`, then `spec-driven`.
- Read gets one tab per artifact in the schema's order; the details list each as `✓` or `○`.
- A `models.md` artifact gets its own tab and export chapter; tables whose first column is *Change* / *Promjena* colour `+` `~` `-` rows, and the export draws a models diagram from ``### `Name` `` headings and `**Relations:**` / `**Veze:**` lines.
- The schema's `language:` sets the export language (`hr`, `en`, `de`, `nl`).
- An artifact of several files lists them in reading order (numbers as numbers), each under its title.
- **Netmedia's `stories` schema** (the specs are the stories: a requirement with `**Story_Purpose**:`, `**Story_Details**:` and `**Story_EntryPoints**:` lines - three paragraphs shown in that order; the old one-line `**Story**:` still reads - is a
  story, its scenarios the acceptance criteria): the change lists its stories first (*AGE-R-03 Upit i odluka
  vlasnika*, P1: ID and title), then Tasks and Open questions, and the rest under **Technical** (Brief, Specs, Models, Research,
  Design). Read opens on **Stories**: the story list (priority, effort, ⚠ *made up* when part of a story was
  inferred), then the brief, then every story's page:
  - its header (*P1 · AGE-R-03 · medium*: priority, ID and effort), its paragraphs, and the acceptance criteria
    numbered as sentences
  - **Tasks** from `tasks.md`, their scenario IDs as AC numbers
  - **Justification** from `design.md`'s `## Justification` → `### <ID> <title>`: where the story comes from
    (*Origin*, *Requested by*, *Made up* marked ⚠ until the spec approver confirms it) and *Functional not
    included*. Without its own *Origin*, the spec's `**Sources**:` line is shown here as the origin.
  - **Dev notes** from `design.md`'s `## Stories` → `### <ID> <title>`: *Complexity vs. effort* (with the effort:
    tiny, small, medium, large), *Technical work*, *Technical not included*, then data, routes, decisions and open
    questions

  A story's page is edited where it is read: moving over a line of it outlines it (*✎ Edit*), and a click opens
  the file it comes from at that very line - the story's heading and header the requirement, a paragraph its
  `**Story_...**` line, a criterion its scenario, a task the task, a line of *Justification* or *Dev notes* that
  line in `design.md`, the *Sources* the spec's `**Priority**` line. Ctrl+click (Cmd+click) selects its item
  instead, for Delete or the agent.

  A click on a story opens Read at it. Scope shows a living spec of stories the same way. Validate also checks the
  story rules and lists what is wrong in the LazySpec output; with a stories schema of version 4 or higher
  (`openspec/schemas/stories/schema.yaml`), also the justification and the dev notes (SP 18.6), as `stories.py`
  does.
- In Read, links stay in the panel: another document of the change or a heading opens its tab at that heading.
- In the formatted editor, **Ctrl+click** (Cmd+click) opens a link: the web in the browser, a document of the project
  at the heading its anchor names, `#…` a heading of the same document.

### 16. Find a task, a requirement or a scenario

**When:** "where is task 1.3?", "which change handles refunds?", a standup, a question from the client.

1. `t` (on any screen where nothing is typed; `Ctrl+T` on any screen, also while typing), and type: a task number (`1.3`: in every change), a change and a number (`01 1.3`, `signup 1.3`), or words (`verification`, `refund e-mail`): every task, requirement, scenario and section (`## Why`, `### ADR-001` ..., by its text too) that contains them all. Each result shows the document it is in (Proposal, Specs, Design, Tasks, Models ...).
2. `Tab` narrows it by kind (all, tasks, open tasks, requirements, scenarios, sections), `Shift+Tab` by document.
3. `Enter` opens it in Read, on the tasks or the specs tab, scrolled to it and marked `▸`; `Esc` returns to the results, `Esc` again to the screen you came from.
4. Archived changes are searched only when shown on Home (`.`).
5. With groups: `g1` or `group 1` (or the project's word, `phase 1`) next to your words keeps one group.
6. Item ids: a task line, a requirement or scenario heading, or an open question's or decision's list line can start with an id, `<KEY>-<KIND>-<nn>` (`- [ ] 1.1 OSN-T-04 ...`, `### Requirement: OSN-R-03 ...`, `- OSN-Q-02 ...`; KIND: T task, R requirement, S scenario, Q open question, D decision). Type the id or its beginning, in any case: `OSN-T-04` (that one first, then `OSN-T-040`, `OSN-T-041` ...), `OSN-T-0`, `OSN-T` (every OSN task), `osn` (every OSN item by id, then text with the word). Or its parts with spaces: `REZ 15` (REZ-R-15 first, then REZ-R-150 ...), `rez r 15` (only the requirement), `osn 4` (leading zeros do not matter). The id is shown as a label of its own in the results.
7. `openspec/keys.yaml` (written by the tool that hands out the ids; flow style, an entry a line) names the keys and the retired ids: `retired: - {id: OSN-T-11, reason: split, into: [OSN-T-73, OSN-T-74]}`. Typing a retired id shows "OSN-T-11 - split into OSN-T-73, OSN-T-74" (or "removed") and the successors after it.
8. `openspec/project-tasks.md`: the project's own tasks (pre-project, after development, infra), in the tasks format with `## <n>. <section>` headings, are found as *Project tasks* (and shown first in the VS Code plan).

![Find: every item with "verification", the document each is in](images/screen-find.png)

### 17. Clean up: remove, change or redo tasks, requirements and scenarios

**When:** specs and tasks came from a prototype, a workshop or an agent, and some of it has to go or be redone.

**One item:** open the spec or change (`Enter`), go to its tab (`←` `→`), and `↑` `↓` pick the task, requirement, scenario or section such as the proposal's `## Why` (marked `▸`).

- `Enter` edits only that item in a window (`Ctrl+S` saves it into its file, `Esc` cancels). In a main spec you choose: directly, or through a change (`MODIFIED`), as OpenSpec prefers.
- `Space` ticks a task done or not done; `Del` deletes the item (asked first); `a` hands it to the agent (change it with your note, or write it again).

![Enter: the item alone in the editor window, its file and line on top; Ctrl+S saves](images/screen-edit.png)

![Del asks first](images/screen-delete.png)

![a: change it with your note, or write it again from the specs](images/screen-agent.png)

**A main spec** is changed through a change, as OpenSpec wants it: the main spec stays as it was until the change
is archived.

![A main spec changes only when a change that says so is archived](images/diagram-main-spec.png)

**Several at once:**

1. `t`, find them (a word such as `prototype`, a task number, a capability), `→` into the results.
2. Mark: `Space` one, `a` all the results, `g` a task's whole group or a requirement's whole capability. Marks stay while you search for more.
3. `Del` deletes them (asked first): out of the change's documents; for the main specs, a new change with `REMOVED Requirements` (archive it to apply it). LazySpec validates afterwards.
4. `Enter` on the marked: delete, change (type what), write again (from the current specs) or unmark. Change and write again go to the agent, see below.

![Two results marked in Find; Enter: delete them, change them, write them again, or unmark them](images/screen-find-revise.png)

### 18. Keep tasks in step with the specs

**When:** a spec was changed (by you, the client's feedback, an agent) after the tasks were written.

![A changed spec marks what was written from it, until it is updated or confirmed](images/diagram-out-of-date.png)

1. The change shows `!` in Plan; its details list *OUT OF DATE*: which document, and which requirements were added (`+`), changed (`~`) or removed (`-`).
2. `y`: **update them** (the agent gets exactly what changed, before and now) or **mark them as in sync** if nothing needs to change.
   - In the background: when the agent ends with 0 and `openspec validate <change>` passes, the change is marked as in sync by itself.
   - Here: LazySpec asks on your return.
   - Either way, a spec someone edits during the run still shows as out of date.
3. The first time, LazySpec asks whether to watch for this in the project (`lazyspec: syncCheck:`).
4. Commit the change's `.lazyspec-sync.json` with the specs: it holds what the documents were written from, so
   the team sees the same. A teammate who pulls a change you updated or marked as in sync sees it in sync too.

![Out of date: the tasks are older than a changed requirement; y updates them or marks them as in sync](images/screen-out-of-date.png)

**The agent:** each time LazySpec hands work to Claude Code it asks how:

- **Here** (`h`, recommended): Claude Code takes over this terminal with the prompt. When it asks you to choose (1, 2, 3 ...) or to approve, answer it there; `/exit` (or `Ctrl+C` twice) brings you back to LazySpec, which reads the documents again.
- **In the background** (`b`): its output in the run screen, without questions (it decides and says what it decided). When it's done, `a` sends it your answer or more to do, in the same conversation.
- **Save the prompt** (`s`): in `.lazyspec/prompts/`, the command copied, e.g. `claude "Read the file .lazyspec/prompts/... and do exactly what it says."`.

Your answer is the default next time (`lazyspec: agent:`). Add `.lazyspec/` (the prompts) to `.gitignore`.

### 19. Undo since the last commit

**When:** a removal, a sync or an agent's edit didn't turn out as you wanted.

1. `u` lists every change to `openspec/` since the last git commit, by file and by piece, the selected piece shown (red: before, green: now).
2. `Enter` undoes the piece (asked first); on a file's row, the whole file back as committed, or a new file deleted.
3. **Several at once:** `Space` marks a row (`✓`), `a` marks all or none, `Enter` undoes the marked ones (asked once).
   **Everything:** `A` puts all of `openspec/` back as committed, new files deleted (asked once, with the count).
4. **After a sync:** a sync writes the documents (by the agent) and the change's out-of-date record
   (`.lazyspec-sync.json`); *mark as in sync* writes only the record. The documents are in the list like any edit;
   the record isn't (it is LazySpec's own). When you undo a document of a change whose record changed since the last
   commit, LazySpec offers to put the record back too, so what is out of date shows again; `A` does it by itself.
5. The list is not a log: it is what differs from the last commit. It empties when you commit (or undo it all) -
   nothing else clears it, and nothing can be taken off it without undoing it. A commit can't be undone here (that
   is `git revert`). It needs the project in git.

![Undo: every file changed in openspec/ since the last commit, piece by piece; the selected piece's diff below](images/screen-undo.png)

![Space marks rows: Enter undoes the marked ones, A everything](images/screen-undo-marked.png)

## LazySpec in VS Code

The VS Code extension does everything the terminal UI does, in VS Code, Cursor, Windsurf or VSCodium, on the same
files: you can switch between the two at any time.

### Install

1. From the LazySpec repository's root: `.\install-vscode.exe` (macOS, Linux: `./install-vscode.sh`). It installs
   both VS Code extensions of the repository in every VS Code, Cursor, Windsurf and VSCodium it finds, and shows
   each one's version before and after (*LazySpec: 0.22.2 → 0.23.1*):
   - **LazySpec** - `vscode/lazyspec.vsix`
   - **netmedia.md** - Markdown edited as a document, the newest `netmedia-md/releases/netmedia.md-<version>.vsix`

   `-Editor cursor`: only that editor; `-Extension md` (`--only md`): only that extension (`lazyspec`, `md`).
2. Run it again after a `git pull` to update them.
3. Open the project's folder (`code .` there). The LazySpec sidebar opens by itself when the folder has `openspec/`.
4. Exports use the project's own `tools/lazyspec/lazyspec.ps1` when it has one, else the copy built into the
   extension; on macOS install PowerShell 7 (`brew install powershell`).

### A project without OpenSpec yet

Click the LazySpec icon (the checklist) in the activity bar. The Plan says there is no `openspec` folder and offers
**Initialize OpenSpec Here**: it runs `openspec init` in a terminal in the project's root, and installs the OpenSpec
CLI first when it is missing (asked; it needs Node.js). `openspec init` asks which AI tools to set up: choose at
least one with `Space` (Claude Code, for example), then `Enter`. As soon as `openspec/` is there the sidebar shows
the project - no reload. For the Netmedia setup (schemas, templates, document theme, `netmedia.yaml`) run
`netmedia:openspec-init` in Claude Code instead.

![A workspace without openspec/: Initialize OpenSpec Here](images/vscode-init.png)

### Start a change

An empty Plan has a **New Change** button; otherwise the `+` in the Plan's title bar. Type the name (kebab-case,
`add-wishlist`); LazySpec runs `openspec new change <name>`, and once the folder is there asks how to start its
proposal:

- **Write the proposal with the agent:** type a few sentences (the problem, what should change, for whom); Claude
  Code reads `config.yaml` and the specs the change touches, follows `openspec instructions proposal` and validates.
  It runs here, in the background, or as a saved prompt, as every agent task.
- **Start from the template:** `proposal.md` from the schema's template, titled after the change
  (`# Proposal: Add wishlist`), opened in the formatted editor to fill in.
- **Later:** the change stays a draft (`○`).

![After New Change: how to start the proposal](images/vscode-new-change.png)

![Start from the template: proposal.md titled after the change, in the formatted editor](images/vscode-proposal-template.png)

The proposal approved, the next documents (delta specs, design, tasks) follow the schema: Read shows which are
missing (*not yet*), and `openspec instructions <document> --change <name>` gives each one's template - or ask the
agent, or Claude with LazySpec for Claude.

### The sidebar

![The LazySpec sidebar: Scope, Plan with a change opened down to its tasks, Undo and Details; Read on the right](images/vscode-sidebar.png)

- **Scope**: the specifications, each with its sections, requirements and scenarios.
- **Plan**: the active changes with their stage and tasks done; by group when the project has groups (click a
  group to read it, its changes as one; its arrow folds it). A change
  whose documents are out of date gets a warning icon and *out of date*. Under a change are its documents in its workflow's
  order (the missing ones say *not written yet*), under a document its sections, under **Tasks** the tasks with
  checkboxes, under **Specs** the capabilities, their requirements and scenarios. `openspec/project-tasks.md`
  comes first as *Project tasks*.
- **Undo**: every change to `openspec/` since the last git commit, by file and by piece.
  Click a piece for its diff; the discard button (or `Delete`) undoes it. Select several (`Ctrl`/`Shift`-click) to
  undo them together; **Undo All** in its title bar puts everything back as committed. After an undo in a change
  that was synced since the last commit, it offers to put the change's out-of-date record back too (see workflow 19).
- **Details**: the selected change, spec or group - its state, **Read** and its actions (Source, Export, Archive),
  progress and counts, out of date (a notice with *Update with the agent* and *Mark in sync*), tasks by group,
  capabilities, why, documents; a group's requirements and dependencies.
- **Status bar**: `LazySpec` with the tasks done, and how many changes are out of date (`⚠`; click it to sync them
  all).

Every pane and page uses VS Code's own look: the theme's colours, its buttons and action bars, codicons. Colour
shows only where something needs a look (out of date) or is done; added, modified and removed use Source Control's
colours.

![Details of an out-of-date change: its state, Read and its actions, the counts, what changed with Update with the agent and Mark in sync, tasks by group](images/vscode-details.png)

The Plan's title bar has sync all (`⚠`, when something is out of date), new change, find and refresh; its `...`
menu has the rest: Validate All, Read Changes as One, Read Groups (with groups), grouped/flat, archived, sort,
Export for the Client, Export Groups, Export in Another Language, remove a saved whole, the background agent's
answer, output and stop, `openspec/config.yaml`, the terminal UI and Help and Keys. On a row, only **Read** (a
change, spec or group) or **Edit** and **Agent** (an item) show; Export and Delete are in its right-click menu.

![The Plan's ... menu](images/vscode-plan-menu.png)

### Move, rename and add in the Plan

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

### Read and edit

**Read** (the book button on a change, spec or group, a click on a group, or `Ctrl+Alt+Enter` in the Plan or the
Scope) shows it
formatted, with a tab per document. For several changes or groups as one it has a tab per kind of document, each
change's part under its title. Click a task, requirement, scenario or section to select it (`Ctrl`/`Cmd`-click for
several), then **Edit**, **Done**, **Agent** or **Delete** in its action bar; the icons on the right: **Source**
opens the Markdown, **Export** exports what you read, **Refresh** reads it again.

![Read: a change's delta specs, one requirement selected; Edit, Delete, Agent, Source, Export above](images/vscode-read.png)

![A click on a phase: its changes read as one, a tab per kind of document](images/vscode-groups.png)

**Edit** opens the item alone in the **formatted editor**: a bar with headings, bold, italic, strikethrough, code,
lists, task lists, links, tables, code blocks, quotes and rules; Markdown shortcuts work as you type. **Save**
(`Ctrl+S`) writes back only the lines you changed; **Edit in the File** shows its Markdown with its lines selected. A
main spec's requirement or scenario is saved through a new change (`MODIFIED`), or directly, as you choose.

![The formatted editor on one requirement: Save, Cancel, Edit in the File](images/vscode-edit.png)

- A document clicked in the trees opens formatted, as the preview or as its source (`lazyspec.documents`;
  right-click for the other). Markdown under `openspec/` opens formatted wherever it is opened from
  (`lazyspec.openMarkdownFormatted`); Source and Preview switch, the editor's title bar says which is open.

  ![A whole document in the formatted editor: a models table with its + rows](images/vscode-document.png)

- The title bar of any Markdown file has **Formatted** and a **LazySpec** menu: Formatted Editor, Source,
  Preview, Read in LazySpec, Export as a document. Right-click any `.md` in the Explorer to export it.
- In the trees: `F2` edits, `Space` ticks a task, `Delete` (Mac `⌘⌫`) deletes (asked first; from the main specs
  through a change), `Ctrl+Alt+A` hands it to the agent. Select several with `Ctrl`/`Shift`.

### Find

`Ctrl+Alt+T` (Mac `⌃⌥T`) anywhere: task numbers, item ids, words, `g1` for one group - the same as in the terminal.
The filter buttons narrow it by kind and by document; each result has Read, Edit, Agent and Delete buttons, and
several can be selected for one action. A story found (or one of its acceptance criteria) opens its story page in
Read. Edit puts the cursor at the end of the item's text.

![Find in VS Code: "verification" in every document, with actions on each result](images/vscode-find.png)

### Export

**Export for the Client...** (the Plan's title bar) asks what: the specification, the specification and the plan,
a change, chosen changes as one, a saved bundle or a spec; then the format and client or technical, as in the
terminal UI. **Export This...** on a change or spec, **Export Groups...** and **Export in Another Language...** (the
`...` menu) and **Export...** in Read do the rest; any `.md` exports from the Explorer's right-click menu.

![Export for the Client: what goes in](images/vscode-export.png)

### The agent and out of date

![Sync Out-of-Date Documents: update them, or mark them as in sync](images/vscode-sync.png)

![How the agent runs: here, in the background, or only the prompt saved](images/vscode-agent.png)

- **The agent** (Claude Code) runs **here** (a terminal; it may ask, you answer), **in the background** (it
  decides; its output in the *LazySpec: Claude Code* channel, a spinner in the status bar, *Answer Claude Code* to
  go on) or only **saves the prompt**. The choice is remembered per project (`lazyspec: agent:`), as in the
  terminal UI.
- **Sync Out-of-Date Documents** on a change with `!` lets the agent update its documents, or marks them as in
  sync. **Sync All Out-of-Date Changes...** (the warning button in the Plan's title bar, or the `⚠` in the status
  bar) does it for every out-of-date change in one agent run, each validated and marked after.
- It uses the same `.lazyspec-sync.json` in each change as the terminal UI, byte for byte.

### Keys

`Ctrl+Alt` and a letter (Mac `⌃⌥`, Control+Option): the letters the terminal UI uses alone.

| Windows, Linux | Mac | What |
| --- | --- | --- |
| `Ctrl+Alt+P` / `S` / `D` / `U` | `⌃⌥P` / `S` / `D` / `U` | Go to the Plan, the Scope, the Details, Undo |
| `Tab` / `Shift+Tab` | `Tab` / `⇧Tab` | The next / previous pane |
| `Ctrl+Alt+H` | `⌃⌥H` | Back to the open document |
| `Ctrl+Alt+Enter` | `⌃⌥Enter` | Read the selected change, spec or group |
| `Ctrl+Alt+T` | `⌃⌥T` | Find (anywhere) |
| `Ctrl+F` | `⌘F` | Find, in LazySpec's views and in Read |
| `Ctrl+Down` / `Ctrl+Up` | `⌘↓` / `⌘↑` | Read: the next / previous story (the toolbar's ‹ › too) |
| `Ctrl+wheel`, pinch | `⌘wheel`, pinch | Zoom, in Read (also the `-` `100%` `+` buttons) |
| `Ctrl+Alt+Y` | `⌃⌥Y` | Out of date: update, or mark in sync |
| `Ctrl+Alt+A` | `⌃⌥A` | The agent: change or write again |
| `Ctrl+Alt+R` | `⌃⌥R` | Refresh (also in the documents and in Read) |
| `F2`, `Space`, `Delete` | `F2`, `Space`, `⌘⌫` | Edit, done / not done, delete |

All keys: **Help and Keys** (the `?` in the Plan's title bar), with your system's column marked. More in
[`vscode/README.md`](../vscode/README.md).

![Help and Keys in VS Code](images/vscode-help.png)

## LazySpec for Claude

LazySpec for Claude gives Claude a project's OpenSpec as tools: in **Claude Desktop** (Chat and Cowork) as the
extension `lazyspec.mcpb`, in **Claude Code** as the plugin `lazyspec`. It reads and writes `openspec/` the same way
as the VS Code extension (it bundles its engine) and exports with the same `lazyspec.ps1`.

It is made for product managers: refine, clarify and investigate specs with Claude, read the code to see what the
system does today, export documents for the client, and save the work as a pull request - without an editor, a
terminal or git. How Netmedia runs its process with it (the spec-process, OpenSpec writing rules, offers and
estimates) is in the `netmedia` plugin's skills; the tools themselves are generic.

### Install

- **Claude Desktop:** download `lazyspec.mcpb` from the [releases](https://github.com/netmedia/lazyspec/releases)
  and double-click it, or an organization Owner adds it under *Organization settings → Connectors → Desktop* so
  everyone gets it. Then choose the **projects folder**, where your git repositories are (GitHub Desktop clones into
  `Documents/GitHub`, the default); LazySpec finds every project with `openspec/` up to three levels down. Several
  folders are fine.
- **Claude Code:** `/plugin install lazyspec@netmedia` from the `netmedia` marketplace. It works on the folder Claude
  Code is started in, and uses the OpenSpec CLI on the PATH.

What it needs:

| Need | For |
| --- | --- |
| Nothing else | Reading, finding, writing, out of date, undo; Claude Desktop brings its own OpenSpec CLI |
| PowerShell (Windows: built in; macOS: `brew install powershell`) | `export_document` |
| Python with `python-docx`, `openpyxl`, `pyyaml`, `pillow` (the Netmedia environment `~/.netmedia/python`) | `run_tool` (estimate, offer, plan, documents) |
| git with access to the repository; GitHub CLI (`gh auth login`) | `save`, `get_latest`; without `gh` you get a link to open the pull request |

Ask Claude *"What does LazySpec say about itself?"* - the `about` tool shows the version, the folders it looks in,
the projects it found, and whether git, the GitHub CLI, the OpenSpec CLI, PowerShell and the Netmedia tools are
there.

### The tools

| Group | Tool | What it does |
| --- | --- | --- |
| Look around | `about` | Version, folders, projects, and which helpers are installed |
| | `list_projects` | The OpenSpec projects in the projects folder: name, path, specs, active changes |
| | `project_context` | How the project is run: `config.yaml`, `netmedia.yaml`, the workflow's documents, the project's own instructions (`CLAUDE.md`, `pm-profile.md`) |
| | `list_plan` | The changes by group: stage, tasks done, capabilities, documents, what is out of date |
| | `list_specs` | The main specs: purpose, number of requirements and scenarios (optionally their names) |
| | `read_document` | A document in full: by path, by spec name, or by change and document id |
| | `find` | Tasks, requirements, scenarios, sections, open questions and decisions by number, item id or words, `g2` for a group; each with path and line |
| Write | `new_change` | A new change folder with the project's schema |
| | `instructions` | The OpenSpec CLI's template and instructions for a document of a change |
| | `write_document` | A whole document of a change (proposal, design, tasks, a delta spec) |
| | `edit_document` | Replace exact text in a document (or in a process file) |
| | `tick_task` | A task done or not done, by number or words |
| | `remove_items` | Remove tasks, requirements, scenarios or sections; from a main spec through a new change (`REMOVED`) |
| | `change_spec_requirement` | Edit a main spec's requirement or scenario the OpenSpec way: a new change with it under `MODIFIED` |
| Keep it right | `out_of_date` | Documents older than what they were written from, with what changed (before and now) |
| | `mark_in_sync` | Mark a change's documents as in sync after updating them, or when nothing needs to change |
| | `validate` | The OpenSpec CLI's strict validation of one change or everything |
| | `archive_change` | Archive a finished change (its delta specs applied to the main specs) |
| | `undo_list`, `undo` | What changed in `openspec/` since the last commit; undo a piece or a whole file |
| The code, read-only | `search_code`, `read_code` | Search and read the project's files to check what the system does today; secret files are never read |
| Process files | `write_file`, `list_exports` | Sources in the export folder (an offer's Markdown, an estimate's JSON) and the team's shared knowledge (`.claude/offers.yaml`, `.claude/estimates/`, profiles); the export folder's files, newest first |
| Netmedia tools | `run_tool` | The Netmedia plugins' scripts - estimate, offer and project plan preparation, offer, document, translate, hasek - the same scripts Claude Code runs |
| Git | `git_status`, `get_latest` | The branch and what is changed; bring the project up to date (`git pull --ff-only`) |
| | `save` | Commit `openspec/` and the shared knowledge (never the export folder or code) on a branch of its own (`spec/<name>`), push it and open a pull request |
| For the client | `export_document` | PDF, Word or HTML in the company look into the export folder: the whole specification (optionally with the plan), one spec or change, a saved bundle, or groups |

**Prompts** (Claude's `+` or slash menu): **refine** a change (testable requirements and scenarios, proposal,
specs and tasks consistent, validated), **clarify** a change (ambiguities, gaps and contradictions as numbered open
questions, each with who should answer) and **investigate** a question (from the specs and the code, read-only, with
a source for every claim).

### The guards

The same on every surface; Claude Code follows them through the skills.

- Writing is allowed under `openspec/` (not in the export folder or archived changes), and with `write_file` /
  `edit_document` in two more places: the export folder's sources and the team's shared knowledge.
- A main spec's requirements and scenarios are changed only through a change (`MODIFIED` / `REMOVED`).
- The code is read-only, and files that may hold secrets (`.env`, keys, publish profiles, `local.settings.json` ...)
  are never read.
- `run_tool` runs only its listed scripts, without a shell, in the project folder; every path in its arguments must
  stay inside the project.
- `save` commits `openspec/` and the shared knowledge only, on its own branch, and Claude tells you what it will
  commit first; it asks before `archive_change` and `undo` too.

### Workflows in Claude

![The PM works in a chat, the developers get a pull request](images/diagram-pm-claude.png)

Every request below is ordinary language in a chat; Claude picks the tools. Name the project when there are
several (`list_projects` shows them).

| You want to | Ask Claude, for example | Tools it uses |
| --- | --- | --- |
| Start the day | *"Get the latest of acme-portal and tell me where the plan stands."* | `get_latest`, `list_plan` |
| Understand a feature | *"How does sign-up work today - the specs and the code?"* (or the **investigate** prompt) | `find`, `read_document`, `search_code`, `read_code` |
| Write a new change | *"Make a change for refunds to online payments, from these meeting notes."* | `project_context`, `new_change`, `instructions`, `write_document`, `validate` |
| Tighten a change | **refine** prompt with the change's name | `read_document`, `find`, `edit_document`, `out_of_date`, `validate` |
| Find what is unclear | **clarify** prompt with the change's name | `read_document`, `search_code`, `edit_document` |
| Change a main spec | *"The verification link should expire after 48 hours, not 24."* | `find`, `change_spec_requirement`, `validate` |
| Clean up | *"Remove every task that came from the prototype."* | `find`, `remove_items`, `validate` |
| Keep tasks in step | *"Which changes are out of date? Update their tasks."* | `out_of_date`, `read_document`, `edit_document`, `mark_in_sync` |
| Take something back | *"Undo what you changed in the proposal."* | `undo_list`, `undo` |
| Send to the client | *"Export 01 and 03 as one Word document, client-friendly."* | `export_document`, `list_exports` |
| Offer, estimate, plan | *"Prepare the offer and the project plan from the estimate workbook."* (the `netmedia` skills lead) | `run_tool`, `write_file`, `list_exports` |
| Hand it to the developers | *"Save this as a pull request."* | `git_status`, `save` |

A PM's day then ends the way a developer's does: a pull request with only `openspec/` in it, reviewed and merged on
GitHub. Developers see the same changes in the terminal UI or VS Code after a pull - with the same out-of-date
marks, because each change's `.lazyspec-sync.json` comes with it.

## Configuration and integrations

Settings live in three places: `lazyspec.json` for the terminal UI and export defaults, a `lazyspec:` block in
`openspec/config.yaml` for everything that belongs to the specification, and `netmedia.yaml` in the project's root
for what every Netmedia tool shares. The `config.yaml` values win over `lazyspec.json`; the OpenSpec CLI ignores the
block.

### lazyspec.json

In `tools/lazyspec/lazyspec.json` (kit) or `lazyspec.json` in the project root (PC install):

```json
{
  "specOrder": ["platform-overview", "platform-functional", "platform-architecture"],
  "export": { "title": "Acme Portal", "subtitle": "Functional specification", "client": "Acme d.o.o.", "author": "Netmedia", "language": "en" }
}
```

`specOrder` sets the Scope list order and the order of exported chapters.

### openspec/config.yaml — lazyspec block

```yaml
lazyspec:
  name: Acme – Portal i javni API              # cover title instead of the folder name
  client: Acme d.o.o.                          # also: subtitle, author, language
  documentTheme: openspec/artifacts/document-theme.yaml
  documentTemplate: openspec/artifacts/Document template.docx
  figmaToken: <prefer FIGMA_TOKEN env var>
  agent: here                                  # here | background | prompt: how work goes to Claude Code
  syncCheck: on                                # on | off: watch for out-of-date documents
  titles:                                      # nicer capability titles in exports
    add-online-payments:
      payment-checkout: Naplata narudžbe
    platform-overview: Pregled platforme
  diagrams:
    add-online-payments:
      change: https://www.figma.com/board/<file>/<name>?node-id=18-350
      payment-checkout: diagrams/checkout.png
  bundles:
    online-placanja:
      title: "Online plaćanja i korisnički račun"
      changes: add-user-signup, add-online-payments
```

LazySpec writes `agent:` and `syncCheck:` itself the first time it asks; the rest of the file stays as it is.

### netmedia.yaml

`netmedia.yaml` in the project's root holds the settings every Netmedia tool shares, on the ticket-process too
(the netmedia plugin writes it):

```yaml
exportDir: openspec/exports                    # where exports go (the default)
translation:                                   # DeepL and Hasek
  provider: deepl
  keyEnv: DEEPL_AUTH_KEY
  hasek: ask
```

LazySpec reads each setting from `netmedia.yaml` first, then from the old places in `openspec/config.yaml`
(`netmedia: exportDir:`, `translation:`, `lazyspec: exportDir:`), so older projects keep working.

### Integrations

| Integration | Used for | Setup |
| --- | --- | --- |
| OpenSpec CLI | `v`, `A`, `n`, `openspec init`; validate, archive, new change, instructions in VS Code and Claude | `npm install -g @fission-ai/openspec` (Claude Desktop brings its own) |
| Claude Code | The agent: out of date, change or write an item again | `npm install -g @anthropic-ai/claude-code` |
| DeepL | `-Language`, `-AddLanguage` | `translation:` block in `netmedia.yaml` (`provider: deepl`, `keyEnv`, `english`, `formality`, `hasek`); key via `setx DEEPL_AUTH_KEY "<key>"`, never in a file (refused). Free keys end with `:fx` |
| Hasek / ispravi.me | Spell-check of Croatian exports | `translation: hasek: ask \| always \| never` |
| Figma / FigJam | Diagrams in exports | Personal access token with read access to file content; `FIGMA_TOKEN` user env var (keeps it off git) or `figmaToken:` |
| Edge / Chrome | The data-model diagram as a picture | Headless, automatic |
| netmedia-document | Word and PDF export | The installed plugin, else LazySpec's own copy; Python with `python-docx` |
| Microsoft Word | PDF export; the contents' page numbers | Automatic if installed |
| git, GitHub CLI | Undo; `save` and `get_latest` in Claude | git; `gh auth login` |
| Your editor | `e` | `$env:VISUAL` / `$env:EDITOR`, else VS Code (`code`), else the default app |

The `translation:` block in `netmedia.yaml` is shared with the netmedia Claude Code plugin (`netmedia:translate`).

### Command-line reference

| Parameter | What it does |
| --- | --- |
| `-Root <path>` | Use this project instead of finding it from the current folder |
| `-Export Pdf\|Word\|Html` | Export without opening the UI |
| `-Item <name>[,<name>]` | One spec/change, several changes as one, or a saved bundle key |
| `-Groups <ids>` | The groups (with the ones they require) as one document |
| `-Title <text>` | Cover subtitle and file name for a multi-change export |
| `-IncludeChanges` | Add active changes after the specs |
| `-ClientFriendly` | Scenarios as sentences, normative keywords removed |
| `-Markdown <file.md>` | Export any Markdown file in the project's look |
| `-Theme <yaml>` / `-Template <docx>` | Override the look for one export |
| `-Language <xx>` / `-Beta` | Translate with DeepL; `-Beta` for beta languages |
| `-KeepDiagrams` / `-RefreshDiagrams` | Saved diagrams only / always fetch from Figma |
| `-Out <path>` / `-Open` | Write elsewhere / open when done |
| `-AddLanguage <xx>` [`-Force`] | Add export texts for a new language to `export-texts.json` |
| `-Install Profile\|Global\|Both` / `-Uninstall` | Install from a project's kit |
| `-Keys "Down,Enter,snap" -Frames f.txt` | Scripted key presses for testing; screens written as text |

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `lazyspec` not recognised after install | Old terminal | Open a new terminal |
| `lazyspec.exe` / `install.exe` don't run on macOS | They are Windows launchers | `pwsh tools/lazyspec/lazyspec.ps1`, or the shell alias (Install, On macOS) |
| PDF export fails on macOS | No Chrome or Edge in `/Applications` | Install Google Chrome |
| `lazyspec` not recognised in the project root | PowerShell doesn't run programs from the current folder by name | Type `.\lazyspec.exe`, or install the `Profile` function |
| Profile install warns about scripts | Execution policy | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| SmartScreen prompt on first run | `.exe` launchers aren't code-signed | Allow once |
| "No project found" | No `openspec\` above the current folder | `cd` into the project, run `openspec init`, or pass `-Root` |
| `v` / `A` / `n` fail | OpenSpec CLI missing | `npm install -g @fission-ai/openspec` |
| Global install is missing new features | Fixed version | `git pull` in the LazySpec repo, then `.\install.exe Update` |
| Export stops with exit code 1 naming a path | Theme, template or logo missing or broken | Fix the path in `config.yaml` (relative to the project root) |
| Export says the file is locked | The previous PDF/Word is open | Close it and export again |
| Warning about a missing font | Font not in the theme's `fonts/` and not installed | Add the `.ttf` to `fonts/` (use `.ttf`, not `.otf`, for Word) |
| Diagram missing from export | No saved PNG and no Figma token | Set `FIGMA_TOKEN`, export once, commit the `diagrams\` PNGs |
| `-Language hr` stops | Croatian is a DeepL beta language | Add `-Beta` |
| DeepL key refused | Key put in `config.yaml` | Use `setx DEEPL_AUTH_KEY "<key>"` and a new terminal |
| Change shows as `spec-driven` with a warning | Its workflow schema can't be found | Check `openspec/schemas/<name>/schema.yaml` and `openspec schema validate` |
| A change never shows `!` | The project doesn't watch for it | `lazyspec: syncCheck: on` in `openspec/config.yaml` |
| The LazySpec sidebar doesn't open in VS Code | The folder opened isn't the project (no `openspec/` in it) | Open the project's root folder, or click the checklist icon in the activity bar |
| VS Code export fails on macOS | No PowerShell 7 | `brew install powershell` |
| Claude says it finds no projects | The projects folder doesn't contain the repository | Claude Desktop: *Settings → Extensions → LazySpec*, add the folder; ask Claude for `about` |
| `export_document` or `run_tool` fails in Claude | PowerShell or the Netmedia Python environment missing | `about` shows what's missing; install it, restart Claude Desktop |
| `save` gives a link instead of a pull request | GitHub CLI not installed or not signed in | `gh auth login`, or open the link |

This guide as Word and PDF: [`docs/LazySpec-Developer-Guide.docx`](LazySpec-Developer-Guide.docx), [`.pdf`](LazySpec-Developer-Guide.pdf); the reference and the README too, and in [`docs/examples/`](examples/) what a client gets, exported from the demo project [`examples/acme-portal`](../examples/acme-portal/) (try every workflow on it: `cd examples\acme-portal`, `lazyspec`). All made by LazySpec itself in Netmedia's document theme (the AIToolbelt repository's `plugins/netmedia-document/theme/`): `.\docs\build-documents.ps1` after changing the Markdown. The diagrams' sources are in [`docs/images/src/`](images/src/).

**Where to get help:** `-Help` on any script, `?` in the terminal UI, **Help and Keys** in VS Code, `about` in
Claude, [`tools/lazyspec/LAZYSPEC.md`](../tools/lazyspec/LAZYSPEC.md) for the full reference, or the LazySpec repo
([github.com/netmedia/lazyspec](https://github.com/netmedia/lazyspec)).
