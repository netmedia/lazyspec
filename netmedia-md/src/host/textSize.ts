// "Aa" in the editor title bar: a QuickPick with A− / A+ / Reset that stays open and applies live. Writes `mdEditor.textSize`
// (clamped 12–40) to the highest-precedence target (workspace, then user) that already has a value, else the user settings.
import * as vscode from 'vscode';
import { effectiveTextSize, resetTarget, stepTextSize } from '../shared/textSize';

const T = vscode.ConfigurationTarget;
const cfg = () => vscode.workspace.getConfiguration('mdEditor');

/** The size the page shows right now. */
export const currentTextSize = (): number => {
  const configured = cfg().get('textSize');
  return effectiveTextSize(typeof configured === 'number' ? configured : 0, Number(vscode.workspace.getConfiguration('editor').get('fontSize')) || 14);
};

const target = (t: 'workspace' | 'global' | undefined) => (t === 'workspace' ? T.Workspace : T.Global);
const writeTarget = () => target(resetTarget(cfg().inspect<number>('textSize')));

async function writeSize(value: number): Promise<void> {
  try { await cfg().update('textSize', value, writeTarget()); } catch { void vscode.window.showWarningMessage('netmedia.md could not change the text size.'); }
}

/** Larger / smaller, one step from `from` (default: the current size). Returns the size now in effect. */
export async function stepSize(dir: 1 | -1, from = currentTextSize()): Promise<number> {
  const next = stepTextSize(from, dir);
  await writeSize(next);
  return next;
}

/** Back to 0 (follow the editor font): writes 0 at the highest-precedence target that has a value (others are left alone). */
export async function resetSize(): Promise<number> {
  await writeSize(0);
  return currentTextSize();
}

type Choice = vscode.QuickPickItem & { act: 'smaller' | 'larger' | 'reset' };

/** The picker. It keeps the size in a local variable, so rapid clicks never read a stale setting. */
export function pickTextSize(): void {
  let size = currentTextSize();
  const qp = vscode.window.createQuickPick<Choice>();
  const label = () => { qp.title = `Text size: ${size}px`; };
  qp.items = [
    { label: 'A−  Smaller', act: 'smaller' },
    { label: 'A+  Larger', act: 'larger' },
    { label: 'Reset', description: 'follow the editor font size', act: 'reset' },
  ];
  qp.placeholder = 'Enter applies and keeps this open; Esc closes';
  label();
  let chain: Promise<void> = Promise.resolve();
  qp.onDidAccept(() => {
    const choice = qp.selectedItems[0] ?? qp.activeItems[0];
    if (!choice) return;
    chain = chain.then(async () => {
      size = choice.act === 'reset' ? await resetSize() : await stepSize(choice.act === 'larger' ? 1 : -1, size);
      label();
    });
  });
  qp.onDidHide(() => qp.dispose());
  qp.show();
}
