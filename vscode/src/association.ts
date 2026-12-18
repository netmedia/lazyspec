// LazySpec's openspec Markdown association: set it only while nobody has, so an editor the user chose stays.

/** The pattern's next value in workbench.editorAssociations: 'keep' leaves the user settings untouched, undefined removes it. */
export function associationValue(on: boolean, current: string | undefined, viewType: string): string | undefined | 'keep' {
  if (on) return current === undefined ? viewType : 'keep';
  return current === viewType ? undefined : 'keep';
}
