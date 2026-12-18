// A change's stories (Netmedia's stories schema): which files they are made from - shared by the tree and Read.

import { Change, readText } from './model';
import { ChangeFiles, hasStories } from './stories';

/** The files a change's story pages are made from. */
export function storyFiles(c: Change): ChangeFiles {
  const doc = (id: string) => c.docs.find(d => d.id === id)?.files[0] || '';
  return { dir: c.dir, specs: c.caps.map(x => x.path), tasks: c.tasksDoc?.files[0] || '', design: doc('design'), brief: doc('brief') || doc('proposal') };
}
/** A change written as stories (Netmedia's stories schema): its specs have "**Story**:" requirements. */
export function isStoryChange(c: Change): boolean { return c.caps.some(x => hasStories(readText(x.path))); }
