// Shared label for text projected from a Git revision.
export const GIT_READ_ONLY = 'From Git · read-only';

function describe(node: HTMLElement) {
  node.title = node.title ? `${node.title}\n${GIT_READ_ONLY}` : GIT_READ_ONLY;
  const description = node.getAttribute('aria-description');
  node.setAttribute('aria-description', description ? `${description}. ${GIT_READ_ONLY}` : GIT_READ_ONLY);
}

export function markGitHistory(node: HTMLElement): HTMLElement {
  node.classList.add('md-from-git');
  describe(node);
  for (const child of node.querySelectorAll<HTMLElement>('.md-change-removed, [title]')) {
    if (child.classList.contains('md-change-removed')) child.classList.add('md-from-git');
    describe(child);
  }
  return node;
}
