# LazySpec

**A Netmedia product.** Made and maintained by [Netmedia](https://netmedia.agency) (netmedia@netmedia.hr).

A project's [OpenSpec](https://github.com/Fission-AI/OpenSpec) in one terminal screen: the specifications
(`openspec/specs/`) with their requirements, the changes (`openspec/changes/`) with their stage, task
progress, capabilities and tasks, each readable in full. The OpenSpec CLI does the rest (validate,
archive, new change); LazySpec runs it and shows its output.

Windows PowerShell 5.1 or PowerShell 7, no modules. Reading needs only the files; the actions need the
OpenSpec CLI (`npm install -g @fission-ai/openspec`).

## Starting it

| From | Command |
|---|---|
| Anywhere in a project, LazySpec installed on the PC | `lazyspec` |
| The project's root, its kit, PowerShell | `.\lazyspec.exe` (or `.\lazyspec`) |
| The project's root, its kit, cmd | `lazyspec` |
| Anywhere | `.\tools\lazyspec\lazyspec.ps1 [-Root <project>]` |

PowerShell never runs a program from the current folder by its name alone, for safety: hence `.\`.
To type just `lazyspec` (like `lazygit`), once per PC — from the LazySpec repository (`install.exe`) or
from a project's kit (`.\lazyspec.exe -Install ...`):

| Command | What it does |
|---|---|
| `install.exe Profile`, `lazyspec.exe -Install Profile` | A `lazyspec` function in your PowerShell profiles: the nearest project's own `lazyspec.exe` (subfolders too); else, installed from the repository, the repository's copy |
| `install.exe Global`, `lazyspec.exe -Install Global` | A copy in `%LOCALAPPDATA%\Programs\LazySpec`, on your user PATH: one version for every project |
| `install.exe Both`, `lazyspec.exe -Install Both` | Both: the project's copy first, else the global one |
| `install.exe Update` | After a `git pull` in the repository: the global copy and the profile function get its version |
| `install.exe -Uninstall`, `lazyspec.exe -Uninstall` | Removes them |

Then open a new terminal. Installed on the PC, LazySpec puts nothing into the projects.
`lazyspec.exe` starts `tools\lazyspec\lazyspec.ps1` with the same arguments in the same console (no
execution policy to think about; double-click works too). `-Help` shows the guide.

The project is the nearest folder with `openspec\` above the current folder (else above the script).

## The screens

**Home** — two lists on the left, the selected item's details on the right, with a scrollbar. `→` moves into the details (`↑` `↓` scroll them), `←` back; `z` zooms the details to the whole width and back.

- *Scope* (the specifications): `◆` a platform page (`platform-*`, shown without the prefix), `●` a capability spec;
  the requirement count. Platform pages come first, `overview` on top.
- *Plan* (the changes): `○` draft (no tasks yet), `◆` in progress, `●` completed, `·` archived (hidden until `h`);
  done/total tasks and a bar. Sorted by name (01, 02 ...); `s` cycles name A-Z, Z-A, recently modified.
- The lists show titles: a spec's `# Title`, a change's number and the title of its proposal
  (`01 Platform foundations`).
- On the right, a summary of the selected item (no need to open it):
  - a spec: its requirement and scenario counts, the first paragraph of its purpose, its requirements, and
    the changes that will change it (with `+` added, `~` modified, `-` removed requirements);
  - a change: its progress (bar, %, tasks done), the tasks by group, the capabilities it touches, why (the
    first paragraph), which documents it has.
- `Enter` opens the whole page.

**Read** (`Enter`) — the whole page: the spec, or the change's documents as its workflow names them (proposal, delta specs, design, tasks ...; `←` `→`), formatted:
headings, lists, checkboxes, tables, code, requirements (`◆`), scenarios (`▸`) with WHEN / THEN.

**The same keys everywhere** — `t` find, `u` undo, `y` out of date: the letter on every screen where nothing is
typed (Home, Read, changes as one, undo, help, a finished run), and `Ctrl+T`, `Ctrl+U`, `Ctrl+Y` on every screen,
also while typing (in Find, in a question's text). In the item editor they wait: save it (`Ctrl+S`) or leave it
(`Esc`) first. `Esc` in what they open comes back to where you were.

`Alt+T`, `Alt+U`, `Alt+Y`, `Alt+S` do the same as `Ctrl+`. **On a Mac:** `⌃T` `⌃U` `⌃Y` `⌃S` (Control; LazySpec turns
the terminal's own uses of them - status, delayed suspend, flow control - off while it runs and back on when it
ends), or `⌥T` `⌥U` `⌥Y` `⌥S` (Option) once the terminal sends Option as Meta (Terminal: Settings, Profiles,
Keyboard, *Use Option as Meta key*; iTerm2: Profiles, Keys, *Left Option key: Esc+*). `⌘` never reaches a
terminal app. `Del` is `fn ⌫`; `Home` `End` `PgUp` `PgDn` are `fn` with the arrows. On a Mac the help and the
hints show the keys that way (`⌃T`, `⇧Tab`, `fn⌫`).

**Find** (`t`, `Ctrl+T`) — a task, a requirement, a scenario or a section (`## Why`, `### ADR-001` ...) anywhere
in the project, as you type: a task's number (`1.3`: that task in every change; `01 1.3` or `signup 1.3`: that
change's), or words (all of them in the item, its group, its capability, its change's name or title - or, for a
section, in its text too; those found by their name or heading come first). Each result says **which document**
it is in (Proposal, Specs, Design, Tasks, Models ..., as the workflow names them; Spec for the main specs).
`Tab` narrows it by kind: all, tasks, open tasks, requirements, scenarios, sections; `Shift+Tab` by document.
`Enter` opens it in Read, on its document's tab, scrolled to it and marked `▸`; `Esc` there goes back to the
results. Archived changes only with `.`, as on Home. In a project with [groups](#the-screens), `g1` or
`group 1` (or the project's word: `phase 1`) with the words keeps one group's.

**One item in Read** — on a tab with tasks, requirements, scenarios or sections (`## Why`, `## Decisions`, a task
group ...), `↑` `↓` pick one (marked `▸`; `PgUp` `PgDn` scroll). `u` and `y` work here too, for the change being
read:

- `Enter` **edits it** in a window: only its own lines (a task's line, a requirement, a scenario, or a section
  with everything under it up to the next heading of its level), not the whole document; `Ctrl+S` saves them into its file, `Esc` cancels (asked when changed). A main spec's: asked
  whether directly or through a change (`modify-specs-<date>`, the whole requirement under `## MODIFIED
  Requirements`).
- `Space` a task: done / not done. `Del` **deletes it** (asked first). `a` the agent: change it (your note) or
  write it again.
- `e` still opens the whole file in your editor, `x` still exports.

**Several at once** (in Find, `→` into the results) — mark them: `Space` one (the marks stay across searches),
`a` all the results, `g` its group (a task's `## group`; a requirement's or scenario's capability). `Del`
deletes the marked (else the selected); `Enter` with marks: delete, change (the agent), write again (the agent)
or unmark them; without marks, `Enter` opens the selected in Read, to edit it there.

- **Delete**, asked first. A change's tasks, requirements and scenarios are taken out of its documents (a
  delta spec left without requirements is deleted); the main specs (`openspec/specs`) are not edited: a new
  change `remove-from-specs-<date>` gets their removal (`## REMOVED Requirements`, or `## MODIFIED` for a
  requirement losing scenarios) - archive it to apply it. Then `openspec validate --all --strict` runs.
- **Change** (you write what) and **write again** (to match the current specs): work for the agent, below.

**The agent** (Claude Code) — the work is written as a prompt in `.lazyspec/prompts/` (the project's root);
then asked how:

- **Here** (`h`): LazySpec gives Claude Code this terminal, with the prompt - Claude Code as you know it: it can
  ask (choose 1, 2, 3 ...), you answer, approve, add to it. `/exit` (or `Ctrl+C` twice) brings you back to
  LazySpec, which reads the documents again; `u` shows what it changed.
- **In the background** (`b`): `claude -p ... --permission-mode acceptEdits`, its output in the run screen; told
  not to ask but to decide and say what it decided. When it's done, `a` answers it or has it go on (your words,
  the same conversation: `claude -c -p ...`).
- **Save the prompt** (`s`): the command to give it, copied.

The answer is the project's default next time (`lazyspec: agent: here | background | prompt` in
`openspec/config.yaml`).

**Out of date** — a change's documents are written from others (the workflow's `requires`: tasks from the specs
and the design). When one is written, LazySpec notes what those were (the change's `.lazyspec-sync.json`: a hash
of each, a delta spec's requirements); when one changes after it, the change gets `!` in the plan and an *OUT OF DATE*
section in its details: which document, and what changed (`+` added, `~` changed, `-` removed requirements).
`y` then: **update them** (the agent gets what changed, before and now; done tasks of a changed requirement are
kept and marked for review) or **mark them as in sync**. Asked once per project whether to watch for it
(`lazyspec: syncCheck: on | off`).

**The model of a sync run** — the agent runs `y`, update them, start with `--model sonnet` (here and in the
background; not the answer, `claude -c -p ...`, or other tasks). `lazyspec: syncModel: <name>` in
`openspec/config.yaml` changes it (`opus`, a full model name); empty (`syncModel: ""`) leaves it to Claude's own
default. One sync per change: while a run for a change is going, `y` on it says so and starts no second one.

When the agent is done, the change is marked as in sync by itself:

- **In the background**: when Claude Code ends with exit code 0, `openspec validate <change> --strict
  --no-interactive` runs in the same screen. If it passes, the change is marked (*updated by the agent, marked
  as in sync*). If it fails, or the agent ended with another code, the change is not marked, and the screen
  says why.
- **Here**: `/exit` also ends with 0 when you stopped it halfway, so LazySpec asks on return (*mark as in
  sync?*, yes first).
- **What it changed**: in the background, the run screen lists the files the agent changed (the out-of-date
  documents it was asked to update) or says *no file changed*; a run that left everything as it was is still
  validated and marked.
- **Saved prompt**: nothing ran, so nothing is marked. Later, when the agent has changed a document the prompt
  names and the change is still out of date, LazySpec offers to mark it, once per session.

It marks against what the agent was given, not against the files at the end. With the prompt LazySpec saves
`<prompt>.sync.json` in `.lazyspec/prompts/`: what each document is written from, as it was then. The
documents the agent was asked to update count as they are now. So:

- a document it rightly left unchanged is in sync too
- its own edits don't put the documents written from them out of date
- a spec edited by someone else during the run still shows as out of date, for that edit

**Undo** (`u`) — every change to `openspec/` since the last git commit (yours, LazySpec's or the agent's), by
file and by piece (a removed task, a changed requirement ...), the selected piece shown. `Enter` undoes the
piece; on a file's row, the whole file as committed (a new file: deleted). Several at once: `Space` marks a row,
`a` marks all or none, `Enter` undoes the marked; `A` undoes everything (each asked once). A change's out-of-date
record (`.lazyspec-sync.json`, below) isn't in the list: when you undo a document of a change whose record changed
since the last commit (it was synced, or marked as in sync), LazySpec offers to put the record back too, so what is
out of date shows again; `A` does it by itself. The list is what differs from the last commit: a commit empties it,
nothing else does. Needs git.

**Shared with the team** — the notes are kept in each change's folder (`openspec/changes/<change>/.lazyspec-sync.json`)
and committed with the change. Whoever pulls a change that was updated - or marked as in sync - sees it in sync too,
instead of `!` for work a teammate already did. LazySpec, the VS Code extension and LazySpec for Claude write the
file byte for byte the same and only when it changes; Undo leaves it out (it isn't an edit). Before 0.9.0 the notes
were one file per person, `.lazyspec/sync.json`: a change without a file of its own takes what that file noted, once.

Add `.lazyspec/` (the agent's prompts) to the project's `.gitignore`: it is your own. Commit the changes'
`.lazyspec-sync.json` with the specs.

**Changes as one** (`m`) — the changes that go to the client as one whole. On top, the **saved wholes**
(`lazyspec: bundles:` in `openspec/config.yaml`): `Enter` reads one, `Space` marks its changes (to change
them), `d` removes it (asked first). Below, the active changes: `Space` marks them (`a` all or none), `Enter`
asks a title for the whole (on the cover; nothing: the changes' titles) and, when it isn't saved yet, whether
to save it (`s` save, `n` not now) — its key is the title without accents (`Online plaćanja` →
`online-placanja`). Then Read shows them together: a tab per kind of document (*Proposal (2)*, *Specs*,
*Design (2)* ...), each change's part under its title. `x` there exports them as one document.

**Groups** — the first level of a plan: a phase, a module, any package the client can choose on its own.
The project lists them in `openspec/config.yaml`, at the top level (the OpenSpec CLI ignores these keys):

```yaml
groupLabel: "Phase"            # what the project calls a group in LazySpec and its documents (default Group)
groupLabelPlural: "Phases"     # (default Groups)
groups:
  - id: 1
    name: "Launch"
    description: "Sign-up, ordering and payment live"
    requires: []
  - id: 2
    name: "Loyalty"
    requires: [1]              # the groups it can't be delivered without
```

A change's group, in this order: `x-group: <id>` in its `.openspec.yaml` (the CLI warns about keys that don't
start with `x-`); else the line `<groupLabel>: <id> – <name>` right under the title of its first document
(also `Group`, `Grupa`, `Gruppe`, `Groep`); else its folder's prefix `g<id>-` (`g2-add-gift-cards`); else
*Ungrouped*. The plan is grouped when the change's schema has `grouping: [group]` (or `- group` as a list), or
when changes have `x-group` anyway; else it stays flat. Shown, a change has no `g<id>-` in its number, nor its
document's name (`Brief:`, `Proposal:`) or `G1 ·` in front of its title.

On Home the plan then has a row per group (by id, *Ungrouped* last; archived changes after them): its
name, its changes' count and tasks (`▾ Phase 1 – Launch (11)  0/124`), its changes under it. Selected, its
details show its description, the groups it requires and the ones requiring it, its changes, the capabilities
they touch and the changes that name a change of another group. `c` folds a group, `g` shows the plan flat (or
grouped again), `e` opens `config.yaml`. `Space` chooses groups for the client: the groups they require come
with them (`+`); `Enter` reads the chosen ones as one, `x` exports them, `Esc` unchooses them. `x` on a group
(nothing chosen) exports that group alone. `t` finds in one group: `g1` or `group 1` (or the project's word:
`phase 1`) with the words.

**Run** — the OpenSpec CLI's output, coloured (`✓` passed, `✗` failed, `⚠` warnings).

**Help** (`?`) — the keys and who made it.

It refreshes by itself when files under `openspec/` change (an editor, git, an agent).

**In VS Code** (and Cursor, Windsurf): the extension in `vscode/` of the LazySpec repository does all of this in
the editor's sidebar, on the same files and the same notes (`.lazyspec-sync.json`, `.lazyspec/`, `lazyspec:` in `config.yaml`):

- the Plan by group, the Scope, the details
- Read, formatted, with items to edit, tick, delete or hand to the agent
- find, out-of-date documents, undo, changes and groups as one
- the same exports

See [vscode/README.md](../../vscode/README.md).

## Keys

The letters are the same as LazySpec's in VS Code, where they come with `Ctrl+Alt` (Mac `⌃⌥`): `t` find, `u`
undo, `y` out of date, `r` refresh, `a` the agent, `p` `s` `d` the plan, the scope, the details, `h` back to
the document, `Enter` read.

| Screen | Keys |
|---|---|
| Home | `↑` `↓` select · `Tab` / `Shift+Tab` the next / previous pane (scope, plan, undo, details) · `→` into the details (`↑` `↓` scroll them), `←`/`Esc` back · `z` zoom the details to the whole width (again: the lists back) · `PgUp` `PgDn` `Home` `End` scroll the details · `Enter` read · `p` `s` `d` the plan, the scope, the details · `h` back to the document last read · `v` validate all · `A` (Shift) archive the change · `n` new change · `x` export (PDF, Word, HTML) · `m` changes as one · `Space` choose a group · `c` fold a group · `g` the plan by group or flat · `t` find · `y` out of date: update or mark in sync · `u` undo (`Ctrl+T` `Ctrl+U` `Ctrl+Y` on any screen) · `e` edit · `o` sort · `.` archived · `/` filter · `r` refresh · `?` help · `q` quit |
| Read | `↑` `↓` an item (a task, requirement, scenario or section; else scroll) · `Enter` edit it · `Space` a task done / not · `Del` delete it · `a` the agent · `PgUp` `PgDn` `Home` `End` scroll · `←` `→` document · `x` export this spec, change or changes as one · `e` the whole file in your editor · `t` find · `u` undo · `y` out of date · `r` refresh · `Esc` back |
| Changes as one | `↑` `↓` select · `Space` mark (a saved whole: its changes) · `a` all, none · `Enter` go on (a saved whole: read it; else a title, save it?, then Read) · `d` remove a saved whole · `Esc` cancel |
| Find | type the search · `↑` `↓` `PgUp` `PgDn` select · `Tab` all, tasks, open tasks, requirements, scenarios, sections · `Shift+Tab` the document (all, proposal, specs, design, tasks ...) · `Ctrl+U` undo · `Ctrl+Y` out of date · `Enter` open in Read, at it · `→` into the results: `Space` mark · `a` all · `g` its group · `Del` delete · `Enter` the marked: delete, change, write again, unmark · `←`/`Esc` back to typing · `Esc` back |
| Edit (Enter on an item in Read) | type · `↑` `↓` `←` `→` `Home` `End` move · `Enter` new line · `Backspace` `Del` · `Ctrl+S` save · `Esc` cancel |
| Undo | `↑` `↓` `PgUp` `PgDn` `Home` `End` select · `Enter` undo it, or the marked (asked first) · `Space` mark · `a` all / none · `A` undo all · `r` refresh · `Esc` back |
| Run | `PgUp` `PgDn` `Home` `End` scroll · `Esc` stop (asked first); when done `Enter`/`Esc` back |

## What the actions run

| Key | Command | Notes |
|---|---|---|
| `v` | `openspec validate --all --strict --no-interactive` | |
| `a` | `openspec archive <change> --yes` | asked first (with the open task count); merges the delta specs into `openspec/specs` |
| `n` | `openspec new change <name> --schema <schema>` | the name is asked (kebab-case, a space becomes `-`), then its group (when the project has groups: `x-group:` in its `.openspec.yaml`), its schema (when there is more than one), then its proposal: the agent, the template, or later |
| `Enter` (no `openspec/`) | `openspec init` | in the folder LazySpec was started in (or `-Root`), in this terminal (it asks which AI tools to set up); the OpenSpec CLI installed first when it is missing (asked). LazySpec then opens the project |
| `x` | `lazyspec -Export Pdf\|Word\|Html [-IncludeChanges] -Open` | the format is asked (`p` `w` `h`), then, with active changes, specs only or with the plan, then for the client or technical (`c` `t`); with two or more active changes also *chosen changes, as one* (`c`: marked as with `m`); no specs yet: the selected change alone or chosen changes as one; see [Export](#export-for-the-client) |
| `m`, then `x` | `lazyspec -Export Pdf\|Word\|Html -Item <change>,<change> -Title <title> -Open`, a saved whole: `-Item <its key>` | changes as one whole; see [Several changes as one](#export-for-the-client) |
| `x` (Read) | `lazyspec -Export Pdf\|Word\|Html -Item <name> -Open` | the spec or change being read, alone; the format is asked (`p` `w` `h`), then for the client or technical (`c` `t`) |
| `e` | `$env:VISUAL` / `$env:EDITOR` (in the console), else VS Code (`code`), else the file's default app | the spec, or the proposal / the document being read |

## Conventions it understands

- `openspec/specs/<name>/spec.md` — a spec; its `# Title` is shown without the project's name in front
  (`Acme Portal — Costs` → `Costs`). Specs named `platform-*` are platform pages (overview, architecture,
  costs, roadmap, decisions...).
- `openspec/changes/<name>/` — `proposal.md` (`## Why`, `## What Changes`, `## Impact`), `design.md`,
  `tasks.md` (`## 1. Group` + `- [ ]` / `- [x]`), `specs/<capability>/spec.md` (`## ADDED|MODIFIED|REMOVED|RENAMED Requirements`).
- `openspec/changes/archive/<date>-<name>/` — archived changes.
- `x-group: <id>` in a change's `.openspec.yaml`, `groups:` / `groupLabel` / `groupLabelPlural` in
  `openspec/config.yaml`, a schema's `grouping: [group]` — groups of changes; see **Groups** under [The screens](#the-screens).
- `models.md` (the v2 schemas' `models` artifact: a change's new and changed models and lookup lists) — a
  tab in Read and a chapter in the export (*Models*, *Modeli*, *Datenmodelle*). A table whose first column is
  *Change* / *Promjena* / *Änderung* is a table of changes: a row marked `+` is green, `~` yellow, `-` red
  (PDF, HTML and Word). The export draws the **models' diagram** from it, after the overview table: a box per
  model under ``### `Name` `` (new: green, all fields up to 10; changed: yellow, only its `+` `~` `-` fields;
  lookup lists: grey, dashed), and the relations from the `**Veze:**` / `**Relations:**` lines
  (`` `A` N:1 `B` (`BId`); + `C` 1:N `A` ``) and from fields typed as another model or list, with their
  cardinality; new relations green, removed red. To stay simple it leaves out a changed model's unchanged
  relations to models the document doesn't describe (they stay in its table and relations line).
- HTML comments (`<!-- ... -->`, a template's guidance) aren't shown in the export.

## The workflow (schema)

A change's documents come from its OpenSpec workflow, found as the CLI finds it: the change's
`.openspec.yaml` `schema:`, else `openspec/config.yaml` `schema:`, else `spec-driven`; its `schema.yaml`
in `openspec/schemas/<name>/`, then `%LOCALAPPDATA%\openspec\schemas\<name>\` (or
`$XDG_DATA_HOME\openspec\schemas`), then the CLI's built-in schemas.

- **`grouping: [group]`** (or `- group` as a list; Netmedia's key, the CLI ignores it) groups the plan by the
  changes' groups.
- **Read** has one tab per artifact, in the schema's order (`open-questions` → *Open questions*); an
  artifact whose `generates` is a glob shows all its files; `specs/...` is the delta specs tab.
- **Documents** (in the details) lists them as done `✓` or not yet `○`, and names the workflow when it isn't
  `spec-driven`.
- **Tasks** and progress come from the file `apply.tracks` names (`tasks.md` by default).
- Other `.md` files in the change's folder are shown after the workflow's own.
- A schema it can't find: shown as `spec-driven`, with a warning in the details.

## Export for the client

The specification as one document: a cover page, the contents, a chapter per spec in the Scope order
(requirements and scenarios formatted, tables, code). With the plan: the active changes after it (each
one's proposal and delta specs).

```
.\lazyspec.exe -Export Pdf                        # or Word, Html
.\lazyspec.exe -Export Word -IncludeChanges -Open
.\lazyspec.exe -Export Pdf -Out D:\Clients\AcmePortal.pdf
.\lazyspec.exe -Export Pdf -Item add-user-login  # one spec or change alone (x in Read)
.\lazyspec.exe -Export Word -Item add-user-signup,add-online-payments -Title "Online payments"
.\lazyspec.exe -Export Pdf -Groups 1,3          # groups 1 and 3, and the groups they require
.\lazyspec.exe -Export Pdf -Item group:2        # one group alone
```

**One spec or change** (`-Item <name>`, or `x` while reading it): a spec alone, or a change with every
document of its [workflow](#the-workflow-schema), a chapter each in its order (proposal, specifications,
design, ... tasks). Works with no specs in `openspec/specs` yet. Written to `openspec\exports\<project>-<name>-<date>.<ext>`.

**Several changes as one** (`-Item a,b,c`, or `m` / `x` *chosen changes* in the UI): changes that reach the
client as one whole, in one document. A chapter per kind of document, in the workflows' order (proposal,
specifications, models, design, ... tasks; the documents no workflow names last), each change's part under
its title; the specifications chapter has one contents of all their capabilities, each change's diagram
before its own. `-Title` is the cover's subtitle (else the changes' titles, comma-separated) and names the
file: `openspec\exports\<project>-<title>-<date>.<ext>` (without accents). Changes only; an archived one by its name
too (its folder `<date>-<name>`).

**Groups** (`-Groups 1,3` or `-Item groups:1,3`, or `Space` on groups and `x` in the UI): the chosen groups
and the ones they require, in the groups' order, a part each - its name, description and what it requires
on a page of its own, then its changes as one (a chapter per kind of document, each change under its title).
The groups' names are the cover's subtitle; the file is `<project>-groups-1-2-3-<date>` (the project's word:
`phases-1-3`). `-Item group:2` (or `x` on a group) is that group alone.

**Saved wholes** (`m` asks to save one; or by hand, in `openspec/config.yaml`):

```yaml
lazyspec:
  bundles:
    online-placanja:                       # its key: -Item online-placanja, the file's name
      title: "Online plaćanja i korisnički račun"
      changes: add-user-signup, add-online-payments
    phase-1:
      title: "Phase 1"
      groups: 1                            # groups instead of changes: theirs, and the groups they require
```

`lazyspec -Export Word -Item online-placanja` exports it with its title (`-Title` wins). Saving and
removing in the UI change only these lines; the rest of `config.yaml` stays as it is.

**For the client or technical** (asked last in the UI; `-ClientFriendly` on the command line): for the
client, a scenario's steps become one sentence (`- **WHEN** x` / `- **THEN** y` → *When x, then y.*; also
`KADA` / `TADA`, `WENN` / `DANN` ...), and the normative keywords in brackets (`MORA (MUST)`) go. The text
itself stays as written. Technical: as written. Tasks are bullets either way (done ones with `✓`).

**The language:** the workflow schema's `language:` (LazySpec's own key; the OpenSpec CLI ignores it):

```yaml
name: acme-spec-driven
version: 1
language: hr
artifacts: ...
```

else `lazyspec.json` `export.language`, else `en`. In the export, everything LazySpec writes (the chapters
*Proposal*, *Tasks* ..., *Requirement*, *Scenario*, the cover, the contents, the date) and OpenSpec's fixed
English headings (`## ADDED Requirements`, `## Purpose`, `## Why` ...) are in that language; in the
documents themselves and in the UI they stay English, as OpenSpec needs them. `en`, `hr`, `de` and `nl` are in
`tools/lazyspec/export-texts.json`: another language is another block there (`lazyspec -AddLanguage <xx>` makes one
with DeepL, below).

### Export in another language (DeepL)

`-Language <xx>` exports in that language. When the documents are written in another one (the workflow schema's
`language:`), LazySpec translates them with DeepL: the chapters, titles and capability titles; code, LazySpec's own
texts and the layout stay. The settings are the project's `translation:` block in `netmedia.yaml` (the project's
root; older projects: `openspec/config.yaml`, still read), shared with the netmedia plugin (`netmedia:translate`):

```yaml
translation:
  provider: deepl          # needed for -Language and -AddLanguage
  keyEnv: DEEPL_AUTH_KEY   # the environment variable with the key (default DEEPL_AUTH_KEY)
  english: en-GB           # DeepL's variant for English
  formality: prefer_more   # optional, where DeepL supports it
  hasek: ask               # translations into Croatian: ask | always | never
```

The key only in that environment variable (`setx DEEPL_AUTH_KEY "<key>"`, then a new terminal); a key in
`config.yaml` is refused - the file is in git. Free keys end with `:fx` (api-free.deepl.com).

```
lazyspec -Export Pdf -Language en                 # a Croatian spec for an English-speaking reader
lazyspec -Export Word -Item add-online-payments -Language de
lazyspec -Export Pdf -Language hr -Beta           # into a DeepL beta language
```

- **Beta languages:** DeepL's additional languages (Croatian among them) run on its next-generation model:
  no glossary, no formal/informal tone, often no markup handling - LazySpec then translates text by text,
  which can split a sentence around bold or links. A beta language (source or target) needs `-Beta`; without
  it LazySpec asks in a console, or stops and says so.
- **Cache:** each text is translated once per language pair (`%LOCALAPPDATA%\LazySpec\translations\`), so a
  second export costs no DeepL characters.
- **Hasek:** an export into Croatian is checked by ispravi.me (the same API as Netmedia's Hasek add-ins), as
  `translation: hasek:` says (`ask` asks in a console). The findings go to `<document>.hasek.md` next to the
  document; nothing is changed - fix the source documents, or accept them.
- **New languages:** `lazyspec -AddLanguage it` adds LazySpec's texts and OpenSpec's English headings for
  Italian to `export-texts.json`, translated from English (`-Force` replaces them; `-Beta` for a beta
  language). Have a native speaker read them, then commit the kit's `export-texts.json`.

Tests: `.\tests\Test-Translation.ps1` (no network: `LAZYSPEC_DEEPL_FAKE`, `LAZYSPEC_HASEK_FAKE`).

| Format | Made with | Notes |
|---|---|---|
| Word (`.docx`) | [netmedia-document](#netmedia-documents-word-and-pdf) (Python 3.10+ with `python-docx`) | a Netmedia document: the Netmedia cover, contents, styles, header and footer; Word fills in the contents' page numbers when it's there; editable |
| PDF | the same Word document, exported by Microsoft Word (Windows or macOS) | the same Netmedia document; without Word: an error (export Word instead) |
| HTML | LazySpec itself | one file, the styles inside, in the project's [theme](#document-theme) |

Written to `openspec\exports\<project>-specification-<date>.<ext>` (another folder: `exportDir: <path>` in
`netmedia.yaml`, relative to the project's root - older projects: `netmedia: exportDir:` or `lazyspec: exportDir:` in
`openspec/config.yaml`; add it to `.gitignore`, or
commit what was sent); `-Out` writes elsewhere, `-Open` opens it. In the UI (`x`) it runs in the run screen
and opens the document when it's done.

### Markdown documents

Any Markdown file (meeting notes, a summary, a letter, anything sent to the client) as a document: Word and
PDF as [Netmedia documents](#netmedia-documents-word-and-pdf) (the project's template copy, when it has one),
HTML in the project's [theme](#document-theme):

```
lazyspec -Export Word -Markdown "openspec_meetings\2026-11-04 summary.md"     # or Pdf, Html
lazyspec -Export Pdf -Markdown notes.md -Out D:\Clients\notes.pdf -Open
```

- **Written next to the file**, the same name (`summary.docx`); `-Out` writes elsewhere.
- **The project** is the one the file is in (an `openspec` folder above it): its template, theme, language,
  author, client. A file outside a project: the Netmedia template (`-Theme`, `-Template` still work).
- **The front matter** (all optional):

  ```markdown
  ---
  title: Acme Portal
  subtitle: Meeting summary, 4 November 2026
  client: Acme d.o.o.             # else the project's
  author: Netmedia                # else the project's
  date: 4. 11. 2026.              # else today
  language: hr                    # the cover's and contents' words; else the project's
  toc: true                       # a contents of headings 1-2 (default: none)
  cover: false                    # HTML: no cover page, the title at the top of the first page (Word, PDF: always the Netmedia cover)
  ---
  ```

  No `title`: the first `# ` heading (then not repeated in the text), else the file's name.
- **The text:** as in the export (headings, lists, tables, code, links, quotes); `# ` headings don't start
  pages here; a hard line break (`\` or two spaces at a line's end) is kept; a `|` inside a table cell is
  written `\|`.
- **Pictures:** a line with only `![caption](path)` (the path relative to the `.md` file; spaces as `%20`):
  the picture inside the document, the page's width at most, the caption under it. A
  picture that isn't there: a note in the output, its caption in its place.

Tests: `.\tests\Test-MarkdownDocument.ps1` (in the LazySpec repository).

### Netmedia documents (Word and PDF)

Every Word and PDF document LazySpec makes is a **Netmedia document**, made by the `netmedia-document`
generator (`netmedia_document.py`) from the export - the same generator as every other Netmedia document
(guides, conventions, estimates' and offers' documents): the template's cover (the logo, the title in capitals,
the subtitle and date, the cover's lines such as the client and the scope), its table of contents (in the
export's language: Table of contents, Sadržaj, Inhalt, Inhoud), its styles (Montserrat, headings 1-5), header
with the logo, footer with the page number. A requirement is a heading with its scenarios under it, a scenario
an indented sentence, a diagram a picture with its caption, tasks a list with ☑ for the done ones.

- **The generator:** the installed `netmedia-document` plugin (the newest under `~/.claude/plugins`: the latest
  Netmedia template), else the AIToolbelt clone next to LazySpec, else **LazySpec's own copy** in
  `tools/lazyspec/netmedia-document/` (LazySpec works on its own; `NETMEDIA_DOCUMENT_PLUGIN` names another).
  The export says which it used.
- **Python 3.10+ with `python-docx`:** the Netmedia environment (`~/.netmedia/python`), else `py -3`,
  `python3` or `python`. Missing: the export stops and names the command that installs it.
- **PDF:** Microsoft Word (Windows or macOS) exports the Word document. Without Word the PDF export stops with
  that reason; export Word instead. Word also fills in the contents' page numbers (without it: in Word,
  right-click the contents, Update Field).

#### The template: Netmedia's, or the project's copy

By default the generator's template, the latest Netmedia one. A project keeps **its own copy** with
`documentTemplate:` under `lazyspec:` in `openspec/config.yaml` (a `.docx` relative to the project's root;
spaces are fine), and `-Template <path>` (relative to the current folder) wins over it for one export:

```yaml
lazyspec:
  # documentTemplate: the project's copy of the Netmedia template (netmedia:openspec-init puts it there and
  # netmedia-document:theme refreshes it) - its header, footer, logo and styles in every Word and PDF document.
  documentTemplate: openspec/artifacts/Document template.docx
```

- **A copy of the Netmedia template:** it keeps the cover's `DOCUMENT TITLE` paragraph and the `Table of
  contents` title, which the generator fills in; everything after the contents' title is its sample body
  and goes. Its styles, page setup, headers and footers (with their pictures) stay.
- **Set, but missing, not a .docx or without those two:** the export stops with an error naming the path
  (exit code 1), never another look.

Tests: `.\tests\Test-WordTemplate.ps1` (in the LazySpec repository).

### Document theme

The look of **HTML** exports: `documentTheme:` under `lazyspec:` in `openspec/config.yaml`, a YAML file relative
to the project's root (spaces are fine); `-Theme <path>` (relative to the current folder) wins over it for one
export. Not set: `openspec/artifacts/document-theme.yaml` when it's there (where `netmedia:openspec-init` puts
Netmedia's theme). Word and PDF don't use it: they are [Netmedia documents](#netmedia-documents-word-and-pdf).

```yaml
lazyspec:
  # documentTheme: the look of HTML exports.
  documentTheme: openspec/artifacts/document-theme.yaml
```

The theme sets the colours, the styles (the cover's title and subtitle, headings 1-6, text, the contents'
heading, tables, links, code: font, size, bold, italic, underline, colour, spacing, line height, alignment)
and the cover's logo. Every key, explained: [`examples/document-theme/document-theme.yaml`](../../examples/document-theme/document-theme.yaml)
in the LazySpec repository. Next to the theme: `fonts/` (the fonts' `.ttf` or `.otf` files, inside the HTML
with `@font-face`) and the logos at the paths the theme names.

- **Set, but missing, broken (the error names the line) or a logo missing:** the export stops with an error
  naming the path (exit code 1), never the default look - for every format, so a broken theme is found early.
- **Not set:** LazySpec's own look.

Tests: `.\tests\Test-DocumentTheme.ps1` (in the LazySpec repository).

## The project's settings

`tools/lazyspec/lazyspec.json` in a project with the kit (`initintoproject -Update` keeps it), else
`lazyspec.json` in the project's root (LazySpec installed on the PC); optional:

```json
{
  "specOrder": ["platform-overview", "platform-functional", "platform-architecture"],
  "export": { "title": "Acme Portal", "subtitle": "Functional specification", "client": "Acme d.o.o.", "author": "Netmedia" }
}
```

`specOrder` — the order of the Scope list (spec names); the rest follow (platform pages, then capabilities).
It is the order of the exported chapters too.

**In the project's OpenSpec config** (`openspec/config.yaml`, under `lazyspec:`; the OpenSpec CLI ignores
it), the export's settings that belong to the specification; they win over `lazyspec.json`:

```yaml
lazyspec:
  name: Acme – Portal i javni API          # on the cover, instead of the folder's name
  client: Acme d.o.o.                      # also: subtitle, author, language
  documentTemplate: openspec/artifacts/Document template.docx   # Word and PDF on the project's template copy (see Export)
  documentTheme: openspec/artifacts/document-theme.yaml    # HTML in that look (see Export)
  titles:                                  # a capability's (or spec's) title in the export
    add-online-payments:                   # a group per change (its folder's name): for that change
      payment-checkout: Naplata narudžbe
    fix-erp-import:
      erp-import: Uvoz iz ERP-a
    platform-overview: Pregled platforme   # straight under titles: for every change, and for specs
```

A capability's title: its change's group first, then the ones straight under `titles`, then its name.

**Saved wholes** (`bundles:`): changes that go to the client as one document; see
[Several changes as one](#export-for-the-client).

**Diagrams** (`diagrams:`, grouped as `titles`): a FigJam (or Figma) section, or an image file, at the top
of what it belongs to. `change` in a change's group: the whole change's diagram, at the top of its
specifications; a capability's: at the top of the capability, before its purpose; straight under
`diagrams`, by a spec's name: at the top of that spec's chapter.

```yaml
lazyspec:
  diagrams:
    add-online-payments:
      change: https://www.figma.com/board/<file>/<name>?node-id=18-350      # FigJam: Copy link to selection
      payment-refunds: https://www.figma.com/board/<file>/<name>?node-id=35-2839
      payment-checkout: diagrams/checkout.png                                # or an image, in the change's folder
```

A Figma link is saved as a PNG in the change's `diagrams\` folder (`openspec\diagrams\` for specs), as
`<name>.<node>.png`, its margins cut (a FigJam section's background and frame and the space around its part
of the process). Every diagram of a change from the same Figma file is shown at the scale of the change's
whole diagram (`change`; the one at which that fits the page): the boxes as large in all of them. Without a
whole diagram: two thirds of its size on the board. Commit it, and the export
works without Figma, for everyone. The images are inside the document in every format.

**Every export** (PDF, Word, HTML; the UI and the command line), for each diagram:

- with a Figma token: the latest from Figma; when that fails, the saved image (a refused token is tried once);
- without one: the saved image;
- no saved image: no diagram (the output says so).

The token: a Figma personal access token (Figma: Settings, Security, Personal access tokens; read access to
file content is enough, give it an expiry), `figmaToken:` under `lazyspec:` in `openspec/config.yaml`, else
`FIGMA_TOKEN` (`[Environment]::SetEnvironmentVariable('FIGMA_TOKEN', '<token>', 'User')`). config.yaml is in
git: everyone with the repository can use that token; `FIGMA_TOKEN` keeps it on your PC.

With a token and diagrams, the UI asks last: the latest from Figma (`d`), or the saved ones (`s`). The
command line: `-KeepDiagrams` the saved ones only (no Figma), `-RefreshDiagrams` the latest in any case.

**Small contents** in the export: at the top of the specifications, the capabilities; under a section
with requirements (*Novi zahtjevi* ...), its requirements; under a requirement, its scenarios on one line,
comma-separated. All of them links within the document (in PDF and Word too).

`export` — the cover page of an export, all optional: `title` (default: the project folder's name),
`subtitle` (`Specification`, in the export's language), `client` (none), `author` (`Netmedia`), `language`
(when the workflow schema has none), `titles` (capability or spec name → its title in the export).

## The kit

| File | What |
|---|---|
| `tools/lazyspec/lazyspec.ps1` | The program |
| `tools/lazyspec/lazyspec.exe` | Starts it (also in the project's root) |
| `tools/lazyspec/kit.json` | Version and the kit's files |
| `tools/lazyspec/LAZYSPEC.md` | This |
| `tools/lazyspec/export-texts.json` | The export's texts and OpenSpec's headings per language (en, hr, de, nl; `-AddLanguage` adds more) |

Put into a project and updated by `initintoproject.ps1` of the LazySpec repository
(`.\initintoproject.ps1 <project> [-Update]`). Commit `tools/lazyspec/` and `lazyspec.exe`: everyone
gets it with the project. `-Remove` takes it out again, for LazySpec installed on the PC (`install.exe`):
the settings move to `lazyspec.json` in the project's root.

Testing: `lazyspec.ps1 -Keys "Down,Enter,snap" -Frames frames.txt [-Width 120 -Height 36]` presses keys
without a console and writes the screens as text.

---

LazySpec is developed by **Netmedia**  ·  https://netmedia.agency  ·  netmedia@netmedia.hr
