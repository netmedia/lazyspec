// Opt-in wishlist lifecycle, native capture, and one file watcher per extension host.
import { watch, type FSWatcher } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { WISH_TITLE_LIMIT, type HostMessage, type WishlistAction, type WishlistSnapshot } from '../protocol';
import { cleanWishTitle, WishlistFiles } from './wishlistFiles';

export const WISHLIST_SETTING = 'mdEditor.wishlist.enabled';
type WishlistMessage = Extract<HostMessage, { type: 'wishlist' }>;

export class WishlistController implements vscode.Disposable {
  private readonly files: WishlistFiles;
  private enabled = false;
  private snapshot?: WishlistSnapshot;
  private watchLocation?: { path: string; watcher: FSWatcher };
  private timer?: ReturnType<typeof setTimeout>;
  private scan?: AbortController;
  private capture?: vscode.CancellationTokenSource;

  constructor(context: vscode.ExtensionContext, private readonly publish: (message: WishlistMessage) => void) {
    const root = context.extensionMode === vscode.ExtensionMode.Test
      ? process.env.MD_TEST_WISHLIST_ROOT ?? context.globalStorageUri.fsPath
      : join(homedir(), '.wishlist');
    this.files = new WishlistFiles(root);
    context.subscriptions.push(this,
      vscode.workspace.onDidChangeConfiguration((event) => { if (event.affectsConfiguration(WISHLIST_SETTING)) this.configure(); }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.configure()),
    );
    this.configure();
  }

  message(): WishlistMessage {
    return { type: 'wishlist', enabled: this.enabled, ...(this.snapshot ? { snapshot: this.snapshot } : {}) };
  }

  private configure(): void {
    const enabled = vscode.workspace.isTrusted && !vscode.env.remoteName
      && vscode.workspace.getConfiguration().inspect<boolean>(WISHLIST_SETTING)?.globalValue === true;
    if (enabled === this.enabled) return;
    if (!enabled) this.dispose();
    this.enabled = enabled;
    this.publish(this.message());
  }

  dispose(): void {
    this.enabled = false;
    this.snapshot = undefined;
    this.scan?.abort();
    this.capture?.cancel();
    this.stopWatching();
    clearTimeout(this.timer);
  }

  private stopWatching(): void {
    this.watchLocation?.watcher.close();
    this.watchLocation = undefined;
  }

  private observe({ path, child }: { path: string; child?: string }): void {
    if (this.watchLocation?.path === path) return;
    this.stopWatching();
    try {
      const watcher = watch(path, { persistent: false }, (_event, filename) => {
        if (child && filename && child !== filename) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => { void this.refresh(); }, 100);
      });
      this.watchLocation = { path, watcher };
      watcher.on('error', () => {
        if (this.watchLocation?.watcher === watcher) this.stopWatching();
      });
    } catch (error) {
      console.warn('netmedia.md could not watch its wishlist', error);
    }
  }

  private async refresh(): Promise<void> {
    if (!this.enabled) return;
    this.scan?.abort();
    const scan = new AbortController();
    this.scan = scan;
    try {
      // Observe the closest existing parent while the wishlist is empty.
      const location = await this.files.watchLocation();
      if (scan.signal.aborted) return;
      this.observe(location);
      const snapshot = await this.files.list(scan.signal);
      if (!snapshot || scan.signal.aborted) return;
      this.update(snapshot);
    } catch {
      if (!scan.signal.aborted) this.update({
        items: this.snapshot?.items ?? [], folderExists: false, notice: 'Could not read ~/.wishlist/md/.',
      });
    } finally {
      if (this.scan === scan) this.scan = undefined;
    }
  }

  private update(snapshot: WishlistSnapshot): void {
    if (JSON.stringify(snapshot) === JSON.stringify(this.snapshot)) return;
    this.snapshot = snapshot;
    this.publish(this.message());
  }

  private async addWish(): Promise<void> {
    if (this.capture) return;
    const capture = new vscode.CancellationTokenSource();
    this.capture = capture;
    try {
      const title = await vscode.window.showInputBox({
        title: 'Add wish', prompt: 'What would you improve in netmedia.md?',
        validateInput: (value) => !cleanWishTitle(value) ? 'Enter a short title.'
          : cleanWishTitle(value).length > WISH_TITLE_LIMIT ? `Use ${WISH_TITLE_LIMIT} characters or fewer.` : undefined,
      }, capture.token);
      if (title === undefined || capture.token.isCancellationRequested) return;
      await this.files.add(title);
      vscode.window.setStatusBarMessage('Wish saved', 2500);
      await this.refresh();
    } finally {
      this.capture = undefined;
      capture.dispose();
    }
  }

  async handle(action: WishlistAction): Promise<void> {
    if (!this.enabled) return;
    switch (action.type) {
      case 'listWishes': return this.refresh();
      case 'addWish': return this.addWish();
      case 'openWish': {
        if (!this.snapshot?.items.some((wish) => wish.id === action.id)) return;
        const path = await this.files.resolve(action.id);
        if (path && this.enabled) await vscode.window.showTextDocument(vscode.Uri.file(path));
        return;
      }
      case 'openWishlistFolder':
        if (await this.files.exists() && this.enabled) {
          await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(this.files.project));
        }
        return;
    }
  }
}
