// LazySpec's openspec Markdown association: never overrides an editor the user chose.

import * as assert from 'assert';
import { test } from 'node:test';
import { associationValue } from '../src/association';

const ours = 'lazyspec.formatted';

test('sets the formatted editor only while the pattern is unset', () => {
  assert.strictEqual(associationValue(true, undefined, ours), ours);
  assert.strictEqual(associationValue(true, ours, ours), 'keep');
  assert.strictEqual(associationValue(true, 'mdEditor.word', ours), 'keep');
});

test('takes out only its own value when turned off', () => {
  assert.strictEqual(associationValue(false, ours, ours), undefined);
  assert.strictEqual(associationValue(false, 'mdEditor.word', ours), 'keep');
  assert.strictEqual(associationValue(false, undefined, ours), 'keep');
});
