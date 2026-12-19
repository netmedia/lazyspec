# LazySpec

**A Netmedia product.** Made and maintained by [Netmedia](https://netmedia.agency)
(netmedia@netmedia.hr) for the projects Netmedia builds with spec-driven development.

A project's **OpenSpec** specifications and changes in **one terminal screen** — the sibling of
[LazyBicep](https://github.com/netmedia/lazybicep), with the same look, keys and technology.

- **Specifications** (`openspec/specs/`): platform pages (`platform-*`: overview, architecture, costs,
  roadmap, decisions) and capability specs, with their purpose and requirements.
- **Changes** (`openspec/changes/`): stage, task progress, why / what changes / impact, the capabilities
  they add, modify or remove requirements in, tasks by group; archived ones on `.`.
- **Read** any of them in full (proposal, design, tasks, delta specs, or whatever documents the change's
  OpenSpec workflow schema defines), formatted for the terminal.
- **Actions** through the OpenSpec CLI: validate all, archive a change, new change; the output in the
  same screen. Edit opens your editor.
- **Find** (`t`, or `Ctrl+T` on any screen): a task by its number (`1.3`, `01 1.3`) or words, a requirement, a
  scenario, a section (`## Why` ...) - in the specs and the changes, with the document each is in (filter by kind
  `Tab`, by document `Shift+Tab`); `Enter` opens it in Read, at it.
- **Item ids** (`OSN-T-04`: `<KEY>-<KIND>-<nn>`, kinds T task, R requirement, S scenario, Q open question, D
  decision) at the start of a task, a requirement or scenario heading, or a `- OSN-Q-02 ...` list line: shown as a
  label of their own, and found by the id or its beginning - `OSN-T-04` (then `OSN-T-040` ...), `OSN-T-0`, `OSN-T`,
  `osn`, or by its parts with spaces - `REZ 15` (REZ-R-15 first), `rez r 15`, `osn 4`; the exact id first. A
  retired id (`openspec/keys.yaml`) shows what became of it and its successors.
  `openspec/project-tasks.md` (the project's own tasks: pre-project, infra ...) is found as *Project tasks*.
- **The same keys everywhere**: `t` find, `u` undo, `y` out of date - the letter where nothing is typed,
  `Ctrl+T` `Ctrl+U` `Ctrl+Y` on any screen (`Alt+` too; on a Mac `⌃` or `⌥`).
- **Edit in place**: in Read, `↑` `↓` pick a task, requirement, scenario or section; `Enter` edits only it in a window
  (`Ctrl+S`), `Space` ticks a task, `Del` deletes it, `a` hands it to the agent (Claude Code). Several at once
  from Find: mark them, then delete, change or write them again. A main spec is changed through a change
  (`REMOVED` / `MODIFIED`), as OpenSpec wants it.
- **Out of date**: tasks (or a design) older than the specs they're written from get `!` and what changed;
  `y` has the agent update them, or marks them as in sync.
- **Undo** (`u`): every change to `openspec/` since the last git commit, piece by piece; undo one, a whole
  file, the marked ones (`Space`) or everything (`A`); a synced change's out-of-date record offered back with it.
- **Documents for the client**: PDF, Word, HTML in the company look (a theme), one spec or change, several
  changes as one, any Markdown file; written to `openspec/exports/`.

**In VS Code** (and Cursor, Windsurf): the [LazySpec extension](vscode/README.md) does all of it in the editor,
on the same files. It has:

- the Plan by group, the Scope, the details
- Read, formatted, with items to edit, tick, delete or hand to the agent; or the Markdown source
- find, out-of-date documents, undo, changes and groups as one
- validate, new change, archive
- the same exports for the client
 Install it with `.\install-vscode.exe` (macOS, Linux: `./install-vscode.sh`): in every
VS Code, Cursor, Windsurf and VSCodium found, together with netmedia.md (Markdown edited as a document); again
after a `git pull` to update both.

**In Claude Desktop and Claude Code** ([LazySpec for Claude](desktop/README.md)): the same specs and changes as
tools for Claude, for product managers who refine, clarify and investigate specs in a chat.
- Read, find, write and tick; out of date, validate, undo.
- Read the code, read-only.
- Save as a pull request (`openspec/` only).
- The same exports for the client.

In Claude Desktop, install `lazyspec.mcpb` from the releases. In Claude Code: `/plugin install lazyspec@netmedia`.

In a project's `.gitignore`: `.lazyspec/` (the agent's prompts; each change's `.lazyspec-sync.json` is committed, so
the team shares what is in sync) and, unless you commit
what went to the client, `openspec/exports/`. The Netmedia conventions keep the document theme in
`openspec/artifacts/` (`document-theme.yaml`, used when `documentTheme:` isn't set).

**Windows and macOS.** Windows PowerShell 5.1 or PowerShell 7 on Windows, PowerShell 7 on macOS; no
modules. The OpenSpec CLI for the actions (`npm install -g @fission-ai/openspec`). It works alongside other
OpenSpec tools (the CLI, openspec-ui, coding agents): it reads the same files and refreshes when they change.

## Windows and macOS

The program is the same `.ps1` on both; only how it starts and what the exports use differ.

| | Windows | macOS |
|---|---|---|
| PowerShell | Windows PowerShell 5.1 (built in) or PowerShell 7 | PowerShell 7: `brew install powershell` |
| Start in a project | `.\lazyspec.exe` (or `.\tools\lazyspec\lazyspec.ps1`) | `pwsh tools/lazyspec/lazyspec.ps1` |
| The `.exe` files | start the `.ps1` next to them | Windows only: use `pwsh <script>.ps1` |
| Kit into a project | `.\initintoproject.exe <project>` | `pwsh initintoproject.ps1 <project>` |
| Plain `lazyspec` | `.\install.exe Profile` / `Global` / `Both` | an alias in your shell (below); `install` is for Windows |
| Word export | a Netmedia document by netmedia-document: Python 3.10+ with `python-docx`; Word fills in the contents' page numbers | the same; page numbers: open it in Word, right-click the contents, Update Field |
| PDF export | the Netmedia document, exported by Microsoft Word | the same (Word for Mac); without Word: export Word |
| Data-model diagram | a picture in Word and PDF made by Edge/Chrome; vector in HTML | the same (Chrome or Edge) |
| Your per-user data (translation cache) | `%LOCALAPPDATA%\LazySpec` | `~/Library/Application Support/LazySpec` |
| Keys | `Ctrl+T` `Ctrl+U` `Ctrl+Y` `Ctrl+S` (or `Alt+`) | `⌃T` `⌃U` `⌃Y` `⌃S` (LazySpec turns the terminal's own uses off while it runs), or `⌥` with *Option as Meta*; `Del` is `fn ⌫` |

### Starting on macOS

```
brew install powershell                          # once
cd ~/Development/MyProject
pwsh tools/lazyspec/lazyspec.ps1                 # the project's own kit (initintoproject put it there)
```

A project without the kit: LazySpec from this repository, inside the project or pointed at it.

```
pwsh <this repository>/tools/lazyspec/lazyspec.ps1
pwsh <this repository>/tools/lazyspec/lazyspec.ps1 -Root ~/Development/MyProject
```

Plain `lazyspec` in every terminal: an alias to this repository's copy (a `git pull` here updates it).

```
# zsh (the macOS default)
echo "alias lazyspec='pwsh -NoProfile -File <this repository>/tools/lazyspec/lazyspec.ps1'" >> ~/.zshrc
# fish
alias --save lazyspec 'pwsh -NoProfile -File <this repository>/tools/lazyspec/lazyspec.ps1'
```

The alias always runs this repository's version; in a project with its own kit,
`pwsh tools/lazyspec/lazyspec.ps1` runs the team's. Paths in `openspec/config.yaml` (theme, template) may
use `/` or `\`: both work on both systems.

## How to use it

Two ways; a PC can use both (a project's own copy always wins):

| | **Installed on the PC** | **In the project** |
|---|---|---|
| What | LazySpec from this repository; nothing goes into the projects | The kit in the project (`tools\lazyspec\`), committed with it |
| Set up | `.\install.exe Profile` (or `Global`, `Both`), once per PC | `.\initintoproject.exe <project>`, once per project |
| Start | `lazyspec`, anywhere inside a project | `.\lazyspec.exe` in its root (or `lazyspec` with the profile function) |
| Version | this repository's (`git pull`), or the global copy's | the project's: everyone on the team has the same one |
| Settings | `lazyspec.json` in the project's root | `tools\lazyspec\lazyspec.json` |

Every script explains itself: run it with `-Help` (or `-h`).

| Script | What it is for |
|---|---|
| `install.exe` / `.ps1` | (this repository) Installs LazySpec on this PC, or removes it |
| `initintoproject.exe` / `.ps1` | (this repository) Puts the kit into a project, or updates it there |
| `lazyspec.exe`, `tools\lazyspec\lazyspec.exe` / `.ps1` | The terminal UI (in a project: its root and `tools\lazyspec`); `?` shows the keys |

**The .exe files** start the `.ps1` of the same name next to them (or in `tools\lazyspec\` below them),
with the same arguments, in the same console (no execution policy to think about; double-click works
too). The `.ps1` stays the program: changing it needs no new build. Their file properties say Netmedia,
LazySpec and the version; `.\build-exe.ps1` rebuilds them (only after `launcher\launcher.cs` or the
version changes). They aren't code-signed, so Windows SmartScreen may ask once on a new PC.

**For the client:** `x` in the UI, or `lazyspec -Export Pdf` (or `Word`, `Html`), makes one document
of the whole specification: a cover, the contents, a chapter per spec. See
[Export for the client](tools/lazyspec/LAZYSPEC.md#export-for-the-client). Changes that go to the client as
one whole: `m` (mark them, read them together, `x` exports them; saved as a named whole in
`openspec/config.yaml` for next time) or `lazyspec -Export Word -Item <change>,<change> -Title "<title>"`
(a saved one: `-Item <its key>`). Projects that group their changes (phases, modules: `groups:` in
`openspec/config.yaml`, `x-group: <id>` in a change's `.openspec.yaml`) see the plan by group; `Space` chooses
groups (with the ones they require) and `x` exports them, or `lazyspec -Export Pdf -Groups 1,3`; see
[Groups](tools/lazyspec/LAZYSPEC.md#the-screens). Word and PDF documents are **Netmedia documents**, made by
the `netmedia-document` generator as every Netmedia document (the Netmedia cover, contents, styles, header and
footer): the installed plugin's (the latest Netmedia template), else LazySpec's own copy in
`tools/lazyspec/netmedia-document/` (`tools/update-netmedia-document.ps1` refreshes it from AIToolbelt). A
project's own copy of the template: `documentTemplate: <path to a .docx>` under `lazyspec:` in
`openspec/config.yaml`, or `-Template <path>` for one export; see
[Netmedia documents](tools/lazyspec/LAZYSPEC.md#netmedia-documents-word-and-pdf). HTML exports in the project's
look: `documentTheme: <path to a .yaml>` (or `-Theme <path>`); see [Document theme](tools/lazyspec/LAZYSPEC.md#document-theme) and
the example [`examples/document-theme/document-theme.yaml`](examples/document-theme/document-theme.yaml).
Any Markdown file (meeting notes, a summary) as a document: `lazyspec -Export Word -Markdown <file.md>`
(or `Pdf`, `Html`; its front matter: title, subtitle, toc ...); see
[Markdown documents](tools/lazyspec/LAZYSPEC.md#markdown-documents).
In another language: `lazyspec -Export Pdf -Language en` translates the documents with DeepL (`translation:` in
`netmedia.yaml` in the project's root - older projects: `openspec/config.yaml`; the key in `DEEPL_AUTH_KEY`; `-Beta` for DeepL beta languages such as Croatian; an export into
Croatian is checked by Hasek/ispravi.me); `lazyspec -AddLanguage it` adds LazySpec's texts for a new language. See
[Export in another language](tools/lazyspec/LAZYSPEC.md#export-in-another-language-deepl).
Tests: `.\tests\Test-WordTemplate.ps1`, `.\tests\Test-DocumentTheme.ps1`, `.\tests\Test-MarkdownDocument.ps1`, `.\tests\Test-Translation.ps1`, `.\tests\Test-Search.ps1`, `.\tests\Test-Revise.ps1`, `.\tests\Test-ChangeBundles.ps1`, `.\tests\Test-Groups.ps1`, `.\tests\Test-SyncAgent.ps1`
(macOS: `pwsh tests/Test-WordTemplate.ps1` and so on). They use the system's Georgia, which Windows and macOS both have,
and Python with `python-docx` for Word (PDF: Word).

### 1. Installed on the PC (not in the project)

```
.\install.exe Profile               # in this repository
cd D:\Development\Netmedia\MyProject
lazyspec                            # in a new terminal
```

| Command (in this repository) | What it does |
|---|---|
| `.\install.exe Profile` | A `lazyspec` function in your PowerShell profiles: the project's own copy when it has one, else this repository's `tools\lazyspec\lazyspec.exe` (a `git pull` here updates it). |
| `.\install.exe Global` | A copy in `%LOCALAPPDATA%\Programs\LazySpec`, on your user PATH, like lazygit: works in cmd and other shells too. A fixed version: install again to update. |
| `.\install.exe Both` | Both: the function runs the project's own copy, else the global one. |
| `.\install.exe Update` | After a `git pull` here: the global copy gets this repository's version (old → new shown), the profile function is rewritten as this version writes it. |
| `.\install.exe -Uninstall` | Removes them. |

Open a new terminal afterwards. The profile needs an execution policy that runs local scripts
(`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`); `install.exe Profile` says so when it doesn't.
The same from a project's kit: `.\lazyspec.exe -Install Profile|Global|Both`, `.\lazyspec.exe -Uninstall`
(installed from a project, the function runs only projects' own copies, and the global one if installed).

### 2. In the project

```
.\initintoproject.exe D:\Development\Netmedia\MyProject
cd D:\Development\Netmedia\MyProject
openspec init                       # once, if the project has no openspec\ yet
.\lazyspec.exe
```

Commit `tools\lazyspec\` and `lazyspec.exe`: everyone gets it with the project. In PowerShell type
`.\lazyspec.exe` (or `.\lazyspec`): PowerShell never runs a program from the current folder by its name
alone, for safety. In cmd, `lazyspec` is enough; in PowerShell too with the profile function (above).

### 3. Updating a project's kit

```
.\initintoproject.ps1 D:\Development\Netmedia\MyProject -Update
```

Replaces the kit's files (`tools/lazyspec/kit.json` lists them); the project's `openspec/` is never touched.

### 4. Taking the kit out of a project

```
.\initintoproject.ps1 D:\Development\Netmedia\MyProject -Remove [-DryRun]
```

For a project that should use LazySpec installed on the PC (1.) instead of its own copy. It removes the kit's
files (`tools\lazyspec\` and `lazyspec.exe` in the root) and moves the project's settings from
`tools\lazyspec\lazyspec.json` to `lazyspec.json` in the root, where installed LazySpec reads them (when the
root has a different one already, it keeps both and says so). Folders with anything else in them stay;
`openspec\` is never touched. It tells you when LazySpec isn't installed on this PC yet. Commit the
removal: the team then installs LazySpec on their PCs too.

Everything else (screens, keys, conventions): [`tools/lazyspec/LAZYSPEC.md`](tools/lazyspec/LAZYSPEC.md).
Step by step for developers, with diagrams and screenshots: [`docs/developer-guide.md`](docs/developer-guide.md) (as Word: [`docs/LazySpec-Developer-Guide.docx`](docs/LazySpec-Developer-Guide.docx)).

## In this repository

| Path | What |
|---|---|
| `install.exe`, `install.ps1` | Installs LazySpec on this PC, not into a project (the .exe starts the .ps1) |
| `initintoproject.exe`, `initintoproject.ps1` | Puts the kit into a project, or updates it (the .exe starts the .ps1) |
| `install-vscode.exe`, `install-vscode.ps1`, `install-vscode.sh` | Installs or updates the VS Code extensions - LazySpec (`vscode/lazyspec.vsix`) and netmedia.md (the newest `netmedia-md/releases/netmedia.md-<version>.vsix`) - in VS Code, Cursor, Windsurf, VSCodium |
| `build-exe.ps1`, `launcher/launcher.cs` | Builds the .exe launchers |
| `tools/lazyspec/` | The kit, as it lands in a project (and what `install` runs) |
| `tools/lazyspec/LAZYSPEC.md` | Everything about it |
| `docs/developer-guide.md` | Developer guide: install, add to a project, every workflow, with diagrams and screenshots |
| `docs/LazySpec-Developer-Guide.docx` / `.pdf` | The developer guide as Word and PDF |
| `docs/LazySpec-Reference.docx` / `.pdf`, `docs/LazySpec-README.docx` / `.pdf` | `LAZYSPEC.md` and this README as Word and PDF |
| `docs/examples/` | What a client gets: the demo project's specification with the plan, one change (PDF, Word), a saved bundle |
| `docs/build-documents.ps1` | Makes all of the above with LazySpec itself, in a document theme (Netmedia's: the AIToolbelt repository's `plugins/netmedia-document/theme/`) |
| `examples/acme-portal/` | A made-up demo project (specs, changes, models): the guide's screenshots and `docs/examples/` come from it |
| `examples/document-theme/` | An example document theme (every key explained) |
| `vscode/` | The VS Code extension (TypeScript): `npm install`, `npm test`, `npm run test:vscode`, `npm run package` |
| `tests/` | Tests of the export (Word template, document theme): `.\tests\Test-*.ps1` |

---

LazySpec is developed by **Netmedia**  ·  https://netmedia.agency  ·  netmedia@netmedia.hr
