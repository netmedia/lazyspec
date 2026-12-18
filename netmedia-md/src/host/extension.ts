// Extension entry: registers the Word view provider, the commands and the document/config listeners,
// and exposes the Markdown preview plugin and test hooks.
import * as vscode from 'vscode';
import { imageRefs } from '../shared/imageRefs';
import { VIEW_TYPE, type HostMessage, type WebviewMessage } from '../protocol';
import { cleanUnusedImages, scanUnusedImages } from './cleanup';
import { broadcastTabSettings, diagramTabs, initDiagramTabs, onDocumentChangeForTabs, simulateTabMessage } from './diagramTab';
import { WordViewProvider, broadcastSettings, broadcastPaneLayout, postPageAction, entriesFor, onDocumentChange, requestTextSwitch, showSource, showWordAtSource } from './provider';
import { reopenActiveEditor } from './reopenEditor';
import { syncDiffAssociations, syncOpenByDefault } from './settings';
import { useTrash } from './workspace';
import { registerComparison, simulateCompareMessage } from './compare';
import { lastChangesStatus, registerChanges } from './changes';
import { backlinks } from './backlinks';
import { copyDocPath, relativePathFor } from './docPath';
import { pickTextSize, resetSize, stepSize } from './textSize';
import { registerAlwaysOpen } from './alwaysOpen';
import { openRecoveredDraft, setupDrafts } from './drafts';
import { resolveAiChat, sendSelectionToAi } from './claudeRef';
import { webviewMessage } from './webviewMessage';
import { insertClaudeMention } from './claudeMention';
import { createLinkOpener } from './links';
import { extendMarkdownIt } from './markdownPreviewLinks';
import { BOOKMARK_COMMANDS } from './bookmarks';
import { ANNOTATION_LINK_ROUTE } from './bookmarksReport';

async function copyRelativeMarkdownPath(resource: unknown): Promise<void> {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  const uri = resource instanceof vscode.Uri ? resource
    : input instanceof vscode.TabInputCustom && input.viewType === VIEW_TYPE ? input.uri : undefined;
  if (!uri) return;
  const { ok, message } = await copyDocPath(uri);
  if (ok || relativePathFor(uri)) vscode.window.setStatusBarMessage(message, ok ? 2000 : 3000);
}

/** Attach the AI-only route at provider registration; the normal Word View receiver owns all other actions. */
function withAiSelection(provider: WordViewProvider, executeMention: (command: string) => Thenable<unknown>): vscode.CustomTextEditorProvider {
  return {
    async resolveCustomTextEditor(document, panel) {
      let sending = false;
      const destination = () => resolveAiChat(vscode.workspace.getConfiguration('mdEditor').get('aiChat'));
      const entryForPanel = () => entriesFor(document.uri).find(en => en.panel === panel);
      const post = (message: HostMessage, quiet = false) => {
        entryForPanel()?.posted?.push(message);
        if (quiet) return Promise.resolve(true);
        return panel.webview.postMessage(message).then(undefined, () => false);
      };
      const setting = () => post({ type: 'aiChatSetting', destination: destination() });
      const settings = vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('mdEditor.aiChat')) void setting();
      });
      panel.onDidDispose(() => settings.dispose());
      panel.webview.onDidReceiveMessage(async (input: unknown) => {
        if (!input || typeof input !== 'object' || !('type' in input) ||
            (input.type !== 'ready' && input.type !== 'sendSelectionToAi') || !webviewMessage(input)) return;
        if (input.type === 'ready') { await setting(); return; }
        if (input.type !== 'sendSelectionToAi') return;
        const entry = entryForPanel();
        if (!entry?.ready || !panel.active) return;
        await entry.writes;
        if (!panel.active || sending) return;
        sending = true;
        try {
          const path = relativePathFor(document.uri)?.relative;
          let insertedClaude = false;
          const result = await sendSelectionToAi(document, input, path, destination(), {
            installed: id => !!vscode.extensions.getExtension(id),
            execute: (command, ...args) => vscode.commands.executeCommand(command, ...args),
            writeText: text => vscode.env.clipboard.writeText(text),
            insertClaudeMention: async (from, to) => {
              await insertClaudeMention(path ?? '', from, to, panel, vscode, executeMention);
              insertedClaude = true;
            },
            pasteShortcut: process.platform === 'darwin' ? '⌘V' : 'Ctrl+V',
          });
          if (!insertedClaude) vscode.window.setStatusBarMessage(result.message, 3000);
          // The pasted reference is its own confirmation. Keep failures and clipboard fallback visible.
          await post({ type: 'aiChatResult', message: result.message }, insertedClaude);
        } catch {
          await post({ type: 'aiChatResult', message: 'Could not send the reference' });
        } finally { sending = false; }
      });
      await provider.resolveCustomTextEditor(document, panel);
    },
  };
}

async function requestAiSelection(): Promise<void> {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (!(input instanceof vscode.TabInputCustom) || input.viewType !== VIEW_TYPE) return;
  const entry = entriesFor(input.uri).find(en => en.panel.active);
  if (entry?.ready) await entry.panel.webview.postMessage({ type: 'sendSelectionToAi' } satisfies HostMessage);
}

export function activate(context: vscode.ExtensionContext) {
  initDiagramTabs(context);
  setupDrafts(context.workspaceState);
  const { openLink, handleUri: openLinkUri } = createLinkOpener(context.globalState);
  const provider = new WordViewProvider(context, openLink);
  const handleUri = (uri: vscode.Uri) => uri.path === ANNOTATION_LINK_ROUTE ? provider.openAnnotationLink(uri) : openLinkUri(uri);
  let routing = Promise.resolve();
  const configureDiffRouting = (updateDefault: boolean) => {
    routing = routing.then(async () => {
      if (!vscode.workspace.isTrusted) return;
      if (updateDefault) await syncOpenByDefault(context.globalState);
      await syncDiffAssociations(context.globalState);
    }).catch((error) => console.warn('netmedia.md could not configure diff routing', error));
  };
  let observeMention: ((command: string) => void) | undefined;
  const executeMention = (command: string) => {
    observeMention?.(command);
    return vscode.commands.executeCommand(command);
  };
  context.subscriptions.push(
    vscode.window.registerUriHandler({ handleUri }),
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, withAiSelection(provider, executeMention), { webviewOptions: { retainContextWhenHidden: true } }),
    registerComparison(context, openLink),
    registerChanges(context.workspaceState),
    registerAlwaysOpen(),
    ...BOOKMARK_COMMANDS.map(([id, action]) => vscode.commands.registerCommand(id, () => provider.bookmarkCommand(action))),
    vscode.commands.registerCommand('mdEditor.showSource', () => showSource()),
    vscode.commands.registerCommand('mdEditor.switchToText', requestTextSwitch),
    vscode.commands.registerCommand('mdEditor.recoverDraft', () => openRecoveredDraft()),
    vscode.commands.registerCommand('mdEditor.toggleView', async () => {
      const { activeTab } = vscode.window.tabGroups.activeTabGroup;
      const input = activeTab?.input;
      if (input instanceof vscode.TabInputCustom) {
        if (input.viewType === VIEW_TYPE) return requestTextSwitch();
        if (/\.(md|markdown)$/i.test(input.uri.path)) {
          await reopenActiveEditor(VIEW_TYPE);
        }
        return;
      }
      const ed = vscode.window.activeTextEditor;
      if (input instanceof vscode.TabInputText && ed?.document.languageId === 'markdown') {
        await showWordAtSource(ed);
      }
    }),
    vscode.commands.registerCommand('mdEditor.cleanUnusedImages', () => cleanUnusedImages()),
    vscode.commands.registerCommand('mdEditor.copyRichText', () => postPageAction('copyRich')),
    vscode.commands.registerCommand('mdEditor.copyMarkdown', () => postPageAction('copyMarkdown')),
    vscode.commands.registerCommand('mdEditor.copyRelativePath', copyRelativeMarkdownPath),
    vscode.commands.registerCommand('mdEditor.sendSelectionToAi', requestAiSelection),
    vscode.commands.registerCommand('mdEditor.copyClaudeReference', () => postPageAction('copyClaudeReference')),
    vscode.commands.registerCommand('mdEditor.textSizePick', () => pickTextSize()),
    vscode.commands.registerCommand('mdEditor.textSizeLarger', () => stepSize(1)),
    vscode.commands.registerCommand('mdEditor.textSizeSmaller', () => stepSize(-1)),
    vscode.commands.registerCommand('mdEditor.textSizeReset', () => resetSize()),
    vscode.commands.registerCommand('mdEditor.find', () => postPageAction('find')),
    vscode.commands.registerCommand('mdEditor.toggleReadingMode', () => postPageAction('toggleReadingMode')),
    vscode.commands.registerCommand('mdEditor.backToReadingPosition', () => postPageAction('backToReadingPosition')),
    vscode.commands.registerCommand('mdEditor.openWishlist', () => provider.openWishlist()),
    vscode.commands.registerCommand('mdEditor.exportPdf', () => postPageAction('exportPdf')),
    vscode.commands.registerCommand('mdEditor.exportWord', () => postPageAction('docx')),
    vscode.commands.registerCommand('mdEditor.openGoogleDocs', () => postPageAction('googleDocs')),
    vscode.commands.registerCommand('mdEditor.openGoogleMarkdown', () => postPageAction('googleMarkdown')),
    vscode.workspace.onDidGrantWorkspaceTrust(() => configureDiffRouting(true)),
    vscode.workspace.onDidChangeTextDocument(onDocumentChange),
    vscode.workspace.onDidChangeTextDocument(onDocumentChangeForTabs),
    vscode.window.tabGroups.onDidChangeTabGroups(broadcastPaneLayout),
    vscode.window.tabGroups.onDidChangeTabs(broadcastPaneLayout),
    vscode.workspace.onDidChangeConfiguration((e) => {
      const updateDefault = e.affectsConfiguration('mdEditor.openByDefault');
      if (updateDefault || e.affectsConfiguration('workbench.editorAssociations')) {
        configureDiffRouting(updateDefault);
      }
      if (e.affectsConfiguration('mdEditor')) { broadcastSettings(); broadcastTabSettings(); }
    }),
  );
  configureDiffRouting(true);

  type Posted<T> = Extract<HostMessage, { type: T }>;
  const postedOfType = <T extends HostMessage['type']>(uri: vscode.Uri, type: T) =>
    (entriesFor(uri).at(-1)?.posted ?? []).filter((m): m is Posted<T> => m.type === type);
  function lastPosted(uri: vscode.Uri): HostMessage | undefined;
  function lastPosted<T extends HostMessage['type']>(uri: vscode.Uri, type: T): Posted<T> | undefined;
  function lastPosted(uri: vscode.Uri, type?: HostMessage['type']) {
    return type ? postedOfType(uri, type).at(-1) : entriesFor(uri).at(-1)?.posted?.at(-1);
  }

  const markdownPreview = {
    extendMarkdownIt: <T extends Parameters<typeof extendMarkdownIt>[0]>(md: T) =>
      extendMarkdownIt(md, vscode.env.uriScheme),
  };
  if (context.extensionMode !== vscode.ExtensionMode.Test) return markdownPreview;

  // TEST-ONLY hook for the integration suite (the webview DOM cannot be driven from the extension host).
  return {
    ...markdownPreview,
    _test: {
      handleUri,
      /** Tests delete into a temp folder, not the user's Trash. */
      setUseTrash: (v: boolean) => { useTrash.value = v; },
      observeClaudeMention: (observer?: (command: string) => void) => { observeMention = observer; },
      simulateWebviewMessage: async (uri: vscode.Uri, msg: WebviewMessage) => {
        const en = entriesFor(uri)[0];
        if (!en) throw new Error('no Word view open for ' + uri);
        await en.handle(msg);
      },
      selectText: async (uri: vscode.Uri, from: number, to: number, viaShortcut = false) => {
        const en = entriesFor(uri).at(-1);
        if (!en?.ready) throw new Error('Word view is not ready');
        await en.panel.webview.postMessage({ type: 'testSelectText', from, to, viaShortcut } satisfies HostMessage);
      },
      /** The last message posted to the newest view of `uri` (of `type`, when given). */
      lastPosted,
      lastBlame: (uri: vscode.Uri) => lastPosted(uri, 'blame'),
      lastChangesBase: (uri: vscode.Uri) => lastPosted(uri, 'changesBase'),
      lastChangesStatus,
      simulateCompareMessage,
      unusedImages: (roots?: vscode.Uri[]) => scanUnusedImages(roots),
      imageRefs: (text: string) => imageRefs(text).map((r) => r.target),
      backlinks: (doc: vscode.TextDocument) => backlinks(doc),
      postedTypes: (uri: vscode.Uri): string[] => entriesFor(uri).at(-1)?.posted?.map((m) => m.type) ?? [],
      postedCount: (uri: vscode.Uri): number => entriesFor(uri).reduce((n, x) => n + (x.posted?.length ?? 0), 0),
      diagramTabs: () => diagramTabs(),
      simulateTabMessage: (i: number, msg: WebviewMessage) => simulateTabMessage(i, msg),
    },
  };
}
