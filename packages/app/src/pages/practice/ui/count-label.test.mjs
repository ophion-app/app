import assert from 'node:assert/strict';
import { it } from 'node:test';
import { countLabel } from './count-label.ts';

it('formats Russian integer counts, including teens and repeated endings', () => {
  const forms = ['упражнение', 'упражнения', 'упражнений'];
  const cases = [
    [0, '0 упражнений'],
    [1, '1 упражнение'],
    [2, '2 упражнения'],
    [5, '5 упражнений'],
    [11, '11 упражнений'],
    [12, '12 упражнений'],
    [14, '14 упражнений'],
    [21, '21 упражнение'],
    [22, '22 упражнения'],
    [25, '25 упражнений'],
    [112, '112 упражнений'],
  ];
  for (const [count, expected] of cases) {
    assert.equal(countLabel(count, forms), expected);
  }
});
