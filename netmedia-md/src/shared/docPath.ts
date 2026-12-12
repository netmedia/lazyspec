// Pure helpers for the in-page path line: the breadcrumb segments of a workspace-relative path.
/** Breadcrumb segments of a POSIX path ("openspec/changes/x/proposal.md" → 4 segments). */
export const pathSegments = (relative: string): string[] => relative.split('/').filter(Boolean);
