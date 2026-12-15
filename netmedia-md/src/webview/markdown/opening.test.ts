// Loading and navigating must preserve the same block boundaries and source bytes as saving.
import { expect, it } from 'vitest';
import { composeBody, docFromJSON, parse, prepareSourceMap, sourceMap } from './markdown';

it('recognizes interrupting blocks beside paragraphs, including nested task items and escaped table pipes', () => {
  const input = [
    'First', '<!-- more -->', '', 'Second', '<details><summary>Open</summary>', '', 'Body', '</details>',
    '', 'Third', '<!-- netmedia.md:toc -->', '<!-- /netmedia.md:toc -->', '', 'Fourth', '[^x]: note',
    '', '- [ ] outer', '  - [x] inner', '', '| A | B |', '| - | - |', '| `a|b` | c |',
  ].join('\n');
  const doc = docFromJSON(parse(input));
  const types: string[] = [];
  doc.forEach(child => types.push(child.type.name));
  expect(types).toEqual(['paragraph', 'commentDirective', 'paragraph', 'details', 'paragraph', 'managedToc',
    'paragraph', 'rawBlock', 'taskList', 'table']);
  expect(doc.child(8).firstChild!.lastChild!.firstChild!.attrs.checked).toBe(true);
  expect(doc.lastChild!.lastChild!.firstChild!.textContent).toBe('a|b');
});

it('a save partway through idle preparation reuses the map and preserves the original bytes', () => {
  const input = 'First\n\n*unmodified*\n\n\n\nThird\n';
  const doc = docFromJSON(parse(input));
  const map = sourceMap(input, doc);
  expect(prepareSourceMap(map, () => false)).toBe(false);
  expect(map.built).toBeUndefined();
  const changed = doc.copy(doc.content.replaceChild(0, doc.firstChild!.type.create(null, doc.type.schema.text('New'))));
  expect(composeBody(changed, map).text).toBe(input.replace('First', 'New'));
  expect(prepareSourceMap(map, () => false)).toBe(true);
  expect(composeBody(doc, map)).toEqual(composeBody(doc, sourceMap(input, doc)));
});
