// Tracks permission for an unfamiliar app scheme in this window or across sessions.
import type { Memento } from 'vscode';

export function schemePermission(state: Pick<Memento, 'get' | 'update'>,
  prompt: (scheme: string) => Promise<'allow' | 'always' | undefined>) {
  const allowed = new Set<string>();
  const prompting = new Set<string>();
  return async (scheme: string): Promise<boolean> => {
    const key = `links.allowedScheme.${scheme}`;
    if (allowed.has(scheme) || state.get(key) === true) return true;
    if (prompting.has(scheme)) return false;
    prompting.add(scheme);
    try {
      const answer = await prompt(scheme);
      if (!answer) return false;
      if (answer === 'always') await state.update(key, true);
      allowed.add(scheme);
      return true;
    } finally {
      prompting.delete(scheme);
    }
  };
}
