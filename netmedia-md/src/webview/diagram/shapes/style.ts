// Owns render-time styling of a flowchart block: appends the family classDef lines and `class ... fam_x` lines for nodes the
// author did not style. The markdown on disk is never touched; only the text handed to Mermaid. Pure, no DOM.

import type { DiagramTheme } from '../model/types';
import type { DiagramStyle } from '../../../protocol';
import { parseFlowchartCached } from '../model/parse';
import { directiveRefs } from '../model/lexer';
import { laneStyle, readLaneStyle } from '../model/laneBackground';
import { resolveShape } from './catalog';
import { classDefsFor, type FamilyKey, type Palette } from './families';

/** Ids the author already styled: `class a,b x`, `style a …` or `a:::x` in raw lines. */
function authoredIds(raw: readonly { text: string }[]): Set<string> {
  const ids = new Set<string>();
  for (const { text } of raw) {
    const t = text.trim();
    const d = directiveRefs(t);
    if (d && d.kind !== 'click') d.ids.forEach((id) => ids.add(id));
    for (const mm of t.matchAll(/([A-Za-z_][\w-]*):::/g)) ids.add(mm[1]);
  }
  return ids;
}

export function styleForRender(text: string, theme: DiagramTheme | Palette, style: DiagramStyle = 'report'): string {
  if (theme === 'high-contrast') return text;
  const parsed = parseFlowchartCached(text);
  if (!parsed.ok) return text;
  const { graph } = parsed;
  if (theme === 'dark' && graph.lanes.some((lane) => lane.background)) {
    const lanes = new Set(graph.lanes.map((lane) => lane.id));
    const lines = text.split(/(\r?\n)/);
    for (const raw of graph.raw) {
      const preset = readLaneStyle(raw.text);
      if (preset && lanes.has(preset.id)) {
        lines[raw.line * 2] = /^\s*/.exec(raw.text)![0] + laneStyle(preset.id, preset.preset, 2);
      }
    }
    text = lines.join('');
  }
  const authored = authoredIds(graph.raw);
  const groups = new Map<FamilyKey, string[]>();
  for (const n of graph.nodes) {
    if (authored.has(n.id)) continue;
    const fam = resolveShape(n.shape)?.family ?? 'process';
    const ids = groups.get(fam);
    if (ids) ids.push(n.id);
    else groups.set(fam, [n.id]);
  }
  if (groups.size === 0) return text;
  const classNames = new Set<string>();
  for (const { text: raw } of graph.raw) {
    for (const found of raw.matchAll(/(?:^|;)\s*classDef\s+([\w-]+(?:\s*,\s*[\w-]+)*)/gi)) {
      found[1].split(/\s*,\s*/).forEach(name => classNames.add(name));
    }
  }
  const names = new Map([...groups.keys()].map(family => {
    let name = `fam_${family}`;
    while (classNames.has(name)) name += '_';
    return [family, name] as const;
  }));
  const { indent, eol } = graph;
  const lines = [
    ...classDefsFor(theme, new Set(groups.keys()), style).map(line =>
      line.replace(/^classDef fam_(\w+)/, (_, family: FamilyKey) => `classDef ${names.get(family)}`)),
    ...[...groups].map(([fam, ids]) => `class ${ids.join(',')} ${names.get(fam)}`),
  ].map((l) => indent + l);
  const endsWithEol = text.endsWith(eol);
  return (endsWithEol ? text : text + eol) + lines.join(eol) + (endsWithEol ? eol : '');
}
