import assert from 'node:assert/strict';
import { it } from 'node:test';
import { checkChoice } from '@ophion/learning';

const identity = {
  courseId: 'ear-training',
  courseRevision: '1',
  exerciseId: 'identify-the-interval',
};
const exercise = {
  ...identity,
  choiceIds: ['third', 'fifth'],
  correctChoiceId: 'fifth',
};
const selection = { ...identity, choiceId: 'fifth' };

it('Passes the correct choice without reporting credit', () => {
  assert.deepEqual(checkChoice(exercise, selection), { status: 'passed' });
});

it('Fails an allowed but incorrect choice', () => {
  const attempt = { ...selection, choiceId: 'third' };
  assert.deepEqual(checkChoice(exercise, attempt), { status: 'failed' });
});

it('Does not check a choice outside the exercise options', () => {
  const attempt = { ...selection, choiceId: 'octave' };
  assert.deepEqual(checkChoice(exercise, attempt), { status: 'not_checked' });
});

it('Does not check an attempt without exercise criteria', () => {
  assert.deepEqual(checkChoice(undefined, selection), { status: 'not_checked' });
});

it('Does not check an older attempt against a newer revision', () => {
  const newer = { ...exercise, courseRevision: '2', correctChoiceId: 'third' };
  assert.deepEqual(checkChoice(newer, selection), { status: 'not_checked' });
  assert.deepEqual(checkChoice(exercise, selection), { status: 'passed' });
});

it('Does not check an attempt against another course', () => {
  const otherCourse = { ...exercise, courseId: 'harmony' };
  assert.deepEqual(checkChoice(otherCourse, selection), { status: 'not_checked' });
});

it('Does not check an attempt against another exercise', () => {
  const otherExercise = { ...exercise, exerciseId: 'identify-the-chord' };
  const outcome = checkChoice(otherExercise, selection);
  assert.deepEqual(outcome, { status: 'not_checked' });
});
