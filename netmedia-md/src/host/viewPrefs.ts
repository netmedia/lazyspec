// Reading preferences a webview can change (text size, line spacing, font): one place for the editor and the compare view.
// The message must already have passed webviewMessage().
import type { WebviewMessage } from '../protocol';
import { setReadingPref } from './settings';
import { resetSize, stepSize } from './textSize';

/** Handles 'textSize' and 'setReadingPref'; resolves true when the message was one of them. */
export async function applyReadingMessage(m: WebviewMessage): Promise<boolean> {
  if (m.type === 'textSize') {
    if (m.action === 'reset') await resetSize(); else await stepSize(m.action === 'larger' ? 1 : -1);
    return true;
  }
  if (m.type === 'setReadingPref') { await setReadingPref(m.key, m.value); return true; }
  return false;
}
