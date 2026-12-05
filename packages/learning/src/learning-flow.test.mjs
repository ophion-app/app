import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  buildDailyPlan,
  checkChoice,
  findChoiceExercise,
  findCourse,
  gradeChoiceAttempt,
  sqlNullSampleCourse as course,
} from '@ophion/learning';

const courseIdentity = { courseId: 'sql-null-sample', courseRevision: '1' };
const otherRevision = { ...courseIdentity, courseRevision: '2' };
const firstTopicId = 'test-for-null';
const secondTopicId = 'filter-unknown';
const submission = ({
  attemptId = 'first', day = '2026-03-01', choiceId = 'is-null',
  exerciseId = 'open-loans', identity = courseIdentity,
} = {}) => ({
  ...identity, exerciseId, attemptId, answeredAt: `${day}T08:30:00Z`,
  answer: { kind: 'choice', choiceId },
});
const confirmed = (fields, assistance = 'independent') => {
  const attempt = submission(fields);
  return { submission: attempt,
    outcome: gradeChoiceAttempt(course, attempt, assistance) };
};

it('checks exact course revision and exercises; never falls back to newer criteria', () => {
  const resolved = findCourse(courseIdentity);
  const attempt = submission();
  assert.deepEqual(checkChoice(findChoiceExercise(resolved, attempt), {
    ...courseIdentity, exerciseId: 'open-loans', choiceId: 'is-null',
  }), { status: 'passed' });
  assert.equal(findCourse(otherRevision), undefined);
  assert.equal(findChoiceExercise(resolved, { ...attempt, ...otherRevision }), undefined);
  assert.equal(findChoiceExercise(resolved, { ...attempt, exerciseId: 'unknown' }), undefined);
  assert.deepEqual(confirmed({ identity: otherRevision }).outcome,
    { status: 'not_checked' });
});

it('awards credit only to a checked independent answer, not worked examples', () => {
  assert.deepEqual(confirmed({ choiceId: 'equals-null' }).outcome,
    { status: 'failed' });
  assert.deepEqual(confirmed({ choiceId: 'unavailable' }).outcome,
    { status: 'not_checked' });
  for (const assistance of ['assisted', 'unknown']) {
    assert.deepEqual(confirmed(undefined, assistance).outcome,
      { status: 'passed', earnedCredit: false });
  }
  assert.deepEqual(confirmed({ exerciseId: 'known-depths', choiceId: 'is-not-null' }).outcome,
    { status: 'passed', earnedCredit: true });
});

it('produces the same daily plan after reorder and offline replay', () => {
  const pass = confirmed({ attemptId: 'a' });
  const fail = confirmed({ attemptId: 'b', choiceId: 'equals-null' });
  const history = Object.freeze([Object.freeze(pass), Object.freeze(fail)]);
  const first = buildDailyPlan(course, history, '2026-03-02');
  assert.deepEqual(buildDailyPlan(course, history, '2026-03-02'), first);
  assert.deepEqual(buildDailyPlan(course, [fail, pass, fail, pass], '2026-03-02'), first);
  assert.deepEqual(first.items, [
    { kind: 'review', topicId: firstTopicId,
      exerciseId: 'known-depths', dueOn: '2026-03-02' },
    { kind: 'new', topicId: secondTopicId, exerciseId: 'negated-temperature' },
  ]);
});

it('keeps locked prerequisites out of practice and reports what is missing', () => {
  const initial = buildDailyPlan(course, [], '2026-03-01');
  assert.deepEqual(initial.items, [
    { kind: 'new', topicId: firstTopicId, exerciseId: 'open-loans' },
  ]);
  assert.deepEqual(initial.lockedTopics, [
    { topicId: secondTopicId, missingPrerequisiteTopicIds: [firstTopicId] },
    { topicId: 'count-missing', missingPrerequisiteTopicIds: [secondTopicId] },
  ]);
});

it('prioritizes repeated mistakes on a foundation before advanced practice', () => {
  const pass = confirmed();
  const mistake = confirmed({ attemptId: 'wrong-1', day: '2026-03-02',
    choiceId: 'equals-null' });
  const unchecked = confirmed({ attemptId: 'unknown', day: '2026-03-02',
    choiceId: 'absent' });
  const repeat = confirmed({ attemptId: 'wrong-2', day: '2026-03-03',
    choiceId: 'equals-null' });
  const before = buildDailyPlan(course, [pass, mistake, mistake, unchecked], '2026-03-03');
  assert.equal(before.items[0].kind, 'review');
  const after = buildDailyPlan(course, [repeat, unchecked, mistake, pass], '2026-03-03');
  assert.deepEqual(after.items, [
    { kind: 'gap', topicId: firstTopicId, exerciseId: 'known-depths' },
    { kind: 'new', topicId: secondTopicId, exerciseId: 'negated-temperature' },
  ]);
  const recovered = confirmed({ attemptId: 'recovered', day: '2026-03-04',
    exerciseId: 'known-depths', choiceId: 'is-not-null' });
  const recovery = buildDailyPlan(course, [pass, mistake, repeat, recovered], '2026-03-05');
  assert.deepEqual(recovery.items[0], {
    kind: 'review', topicId: firstTopicId, exerciseId: 'open-loans', dueOn: '2026-03-05',
  });
});

it('schedules due review from credited practice and spaces it after success', () => {
  const first = confirmed();
  const early = confirmed({ attemptId: 'same-day', exerciseId: 'known-depths',
    choiceId: 'is-not-null' });
  const solved = confirmed({ attemptId: 'reviewed', day: '2026-03-02',
    exerciseId: 'known-depths', choiceId: 'is-not-null' });
  assert.deepEqual(buildDailyPlan(course, [first], '2026-03-01').items, [
    { kind: 'new', topicId: secondTopicId, exerciseId: 'negated-temperature' },
  ]);
  const due = buildDailyPlan(course, [first, early], '2026-03-02');
  assert.deepEqual(due.items[0], {
    kind: 'review', topicId: firstTopicId, exerciseId: 'open-loans', dueOn: '2026-03-02',
  });
  assert.ok(!buildDailyPlan(course, [first, solved], '2026-03-04').items
    .some(({ kind }) => kind === 'review'));
  assert.deepEqual(buildDailyPlan(course, [solved, first], '2026-03-05').items[0], {
    kind: 'review', topicId: firstTopicId, exerciseId: 'open-loans', dueOn: '2026-03-05',
  });
});

it('ignores a pass without credit for unlocking and scheduling', () => {
  const assisted = confirmed(undefined, 'assisted');
  const unknown = confirmed({ attemptId: 'unknown' }, 'unknown');
  const day = '2026-03-08';
  assert.deepEqual(buildDailyPlan(course, [assisted, unknown], day),
    buildDailyPlan(course, [], day));
});

it('does not use stored passes or failures from a different revision', () => {
  const imported = [
    { submission: submission({ identity: otherRevision }),
      outcome: { status: 'passed', earnedCredit: true } },
    { submission: submission({ identity: otherRevision, attemptId: 'wrong-1' }),
      outcome: { status: 'failed' } },
    { submission: submission({ identity: otherRevision, attemptId: 'wrong-2' }),
      outcome: { status: 'failed' } },
  ];
  const day = '2026-03-08';
  assert.deepEqual(buildDailyPlan(course, imported, day),
    buildDailyPlan(course, [], day));
});
