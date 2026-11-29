import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswer, parseAnswer } from '../src/answers.js';

const A = "{Bronze Horseman} [accept Falconet's statue or Medny Vsadnik; prompt on statue; do not accept \"Peter the Great\"]";

test('exact and required-part matches', () => {
  assert.equal(checkAnswer('bronze horseman', A), 'correct');
  assert.equal(checkAnswer('The Bronze Horseman', A), 'correct');
  assert.equal(checkAnswer('Medny Vsadnik', A), 'correct');
});
test('typo tolerance scales with length', () => {
  assert.equal(checkAnswer('bronze horsman', A), 'correct');
  assert.equal(checkAnswer('cat', '{Cap}'), 'wrong'); // short answers are exact
});
test('prompt, reject, wrong', () => {
  assert.equal(checkAnswer('statue', A), 'prompt');
  assert.equal(checkAnswer('Peter the Great', A), 'wrong');
  assert.equal(checkAnswer('', A), 'wrong');
  assert.equal(checkAnswer('Lenin', A), 'wrong');
});
test('plain answers and alternates', () => {
  assert.equal(checkAnswer('mitochondrion', 'Mitochondria [or mitochondrion; prompt on organelle]'), 'correct');
  assert.deepEqual(parseAnswer('Foo [prompt on bar]').prompt, ['bar']);
});
