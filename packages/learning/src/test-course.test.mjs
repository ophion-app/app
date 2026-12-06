import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildDailyPlan, findCourse, gradeChoiceAttempt } from '@ophion/learning';

const identity = { courseId: 'test-course', courseRevision: '1' };
const course = findCourse(identity);
const foundation = 'check-the-source';
const followUp = 'compare-the-sources';
const firstDay = '2026-03-01';
const nextDay = '2026-03-02';

const confirm = (attemptId, exerciseId, choiceId, {
  day = firstDay, assistance = 'independent', ...identityOverrides
} = {}) => {
  const submission = {
    ...identity,
    ...identityOverrides,
    attemptId,
    exerciseId,
    answeredAt: `${day}T08:30:00Z`,
    answer: { kind: 'choice', choiceId },
  };
  return { submission, outcome: gradeChoiceAttempt(course, submission, assistance) };
};

const plan = (attempts, day = firstDay, exposure) =>
  buildDailyPlan(course, attempts, day, exposure);
const exposed = (exerciseId, overrides) => ({ ...identity, exerciseId, ...overrides });
const newLibrary = { kind: 'new', topicId: foundation, exerciseId: 'library-hours' };
const newMarket = { kind: 'new', topicId: followUp, exerciseId: 'market-location' };
const lockedMarket = { topicId: followUp, missingPrerequisiteTopicIds: [foundation] };

it('starts with the foundation and keeps the follow-up locked without credit', () => {
  const initial = plan([]);
  assert.deepEqual(initial.items, [newLibrary]);
  assert.deepEqual(initial.lockedTopics, [lockedMarket]);

  const noCredit = ['assisted', 'unknown'].map((assistance) => {
    const attempt = confirm(assistance, 'library-hours', 'official-notice', { assistance });
    assert.deepEqual(attempt.outcome, { status: 'passed', earnedCredit: false });
    return attempt;
  });
  assert.deepEqual(plan(noCredit), initial);
});

it('reports unchecked answers without changing progress', () => {
  const otherRevision = { ...identity, courseRevision: '2' };
  assert.equal(findCourse(otherRevision), undefined);
  const unchecked = [
    confirm('wrong-revision', 'library-hours', 'official-notice', otherRevision),
    confirm('missing-exercise', 'missing', 'official-notice'),
    confirm('foreign-choice', 'pool-hours', 'official-notice'),
  ];
  for (const { outcome } of unchecked) assert.deepEqual(outcome, { status: 'not_checked' });
  assert.deepEqual(plan(unchecked), plan([]));
});

it('opens a gap after two distinct errors and unlocks on independent transfer', () => {
  const wrong = confirm('1', 'library-hours', 'old-flyer');
  const repeat = confirm('2', 'library-hours', 'old-flyer');
  assert.deepEqual(wrong.outcome, { status: 'failed' });
  assert.deepEqual(repeat.outcome, { status: 'failed' });
  const replayed = plan([wrong, wrong]);
  assert.deepEqual(replayed.items, [
    { kind: 'new', topicId: foundation, exerciseId: 'pool-hours' },
  ]);
  const gap = plan([repeat, wrong, wrong]);
  assert.deepEqual(gap.items, [
    { kind: 'gap', topicId: foundation, exerciseId: 'pool-hours' },
  ]);
  assert.deepEqual(gap.lockedTopics, [lockedMarket]);

  const assisted = confirm('3', 'pool-hours', 'pool-announcement', { assistance: 'assisted' });
  assert.deepEqual(plan([wrong, repeat, assisted]), gap);
  const transfer = confirm('4', 'pool-hours', 'pool-announcement');
  assert.deepEqual(transfer.outcome, { status: 'passed', earnedCredit: true });
  const recovered = plan([wrong, repeat, assisted, transfer]);
  assert.deepEqual(recovered.items, [newMarket]);
  assert.deepEqual(recovered.lockedTopics, []);

  const followUpPass = confirm('5', 'market-location', 'new-notice');
  assert.deepEqual(followUpPass.outcome, { status: 'passed', earnedCredit: true });
  assert.deepEqual(plan([wrong, repeat, assisted, transfer, followUpPass]).items, []);
});

it('rotates to another question at review and spaces the next review', () => {
  const pass = confirm('1', 'library-hours', 'official-notice');
  assert.deepEqual(plan([pass]).items, [newMarket]);
  assert.deepEqual(plan([pass], nextDay).items, [
    { kind: 'review', topicId: foundation, exerciseId: 'pool-hours', dueOn: nextDay },
    newMarket,
  ]);

  const review = confirm('2', 'pool-hours', 'pool-announcement', { day: nextDay });
  assert.deepEqual(plan([pass, review], '2026-03-04').items, [newMarket]);
  assert.deepEqual(plan([review, pass], '2026-03-05').items, [
    { kind: 'review', topicId: foundation, exerciseId: 'library-hours', dueOn: '2026-03-05' },
    newMarket,
  ]);
});

it('plans only next-day reviews after all course exercises earn credit', () => {
  const attempts = [
    confirm('1', 'library-hours', 'official-notice'),
    confirm('2', 'pool-hours', 'pool-announcement'),
    confirm('3', 'market-location', 'new-notice'),
  ];
  assert.deepEqual(plan(attempts), {
    day: firstDay, items: [], lockedTopics: [], blockedTopics: [],
  });
  assert.deepEqual(plan(attempts, nextDay), {
    day: nextDay,
    items: [
      {
        kind: 'review', topicId: foundation, exerciseId: 'library-hours',
        dueOn: nextDay,
      },
      {
        kind: 'review', topicId: followUp, exerciseId: 'market-location',
        dueOn: nextDay,
      },
    ],
    lockedTopics: [],
    blockedTopics: [],
  });
});

it('reviews the unexposed pool exercise again and advances its spacing', () => {
  const exposure = [exposed('library-hours')];
  const explained = confirm('1', 'library-hours', 'official-notice', { assistance: 'assisted' });
  assert.deepEqual(plan([explained], firstDay, exposure), {
    day: firstDay,
    items: [{ kind: 'new', topicId: foundation, exerciseId: 'pool-hours' }],
    lockedTopics: [lockedMarket],
    blockedTopics: [],
  });

  const transfer = confirm('2', 'pool-hours', 'pool-announcement');
  const attempts = [explained, transfer];
  const firstReview = {
    kind: 'review', topicId: foundation, exerciseId: 'pool-hours', dueOn: nextDay,
  };
  const noCredit = confirm('3', 'library-hours', 'official-notice', {
    day: nextDay, assistance: 'unknown',
  });
  assert.deepEqual(plan([...attempts, noCredit], nextDay, exposure).items, [
    firstReview, newMarket,
  ]);

  const review = confirm('4', firstReview.exerciseId, 'pool-announcement', { day: nextDay });
  assert.deepEqual(review.outcome, { status: 'passed', earnedCredit: true });
  attempts.push(review);
  assert.deepEqual(plan(attempts, '2026-03-04', exposure).items, [newMarket]);
  assert.deepEqual(plan(attempts, '2026-03-05', exposure).items, [
    { ...firstReview, dueOn: '2026-03-05' }, newMarket,
  ]);
});

it('reports new, gap and overdue review as blocked only when they are actionable', () => {
  const library = exposed('library-hours');
  const pool = exposed('pool-hours');
  const market = exposed('market-location');
  const allFoundation = [library, pool];
  const blocked = { topicId: foundation, reason: 'all_exercises_exposed' };
  assert.deepEqual(plan([], firstDay, [...allFoundation, market]), {
    day: firstDay,
    items: [],
    lockedTopics: [lockedMarket],
    blockedTopics: [{ ...blocked, kind: 'new' }],
  });

  const failures = [
    confirm('1', 'library-hours', 'old-flyer'),
    confirm('2', 'library-hours', 'old-flyer'),
  ];
  assert.deepEqual(plan(failures, firstDay, [pool]).items, [
    { kind: 'gap', topicId: foundation, exerciseId: 'library-hours' },
  ]);
  assert.deepEqual(plan(failures, firstDay, allFoundation).blockedTopics, [
    { ...blocked, kind: 'gap' },
  ]);

  const mastery = [confirm('3', 'pool-hours', 'pool-announcement')];
  assert.deepEqual(plan(mastery, firstDay, allFoundation), {
    day: firstDay, items: [newMarket], lockedTopics: [], blockedTopics: [],
  });
  const overdueDay = '2026-03-04';
  assert.deepEqual(plan(mastery, overdueDay, allFoundation), {
    day: overdueDay,
    items: [newMarket],
    lockedTopics: [],
    blockedTopics: [{ ...blocked, kind: 'review', dueOn: nextDay }],
  });
});

it('ignores exposure for a different course or revision', () => {
  const pass = confirm('1', 'pool-hours', 'pool-announcement');
  const otherExposure = [
    exposed('library-hours', { courseRevision: '2' }),
    exposed('library-hours', { courseId: 'other-course' }),
  ];
  assert.deepEqual(plan([pass], nextDay, otherExposure), {
    day: nextDay,
    items: [
      { kind: 'review', topicId: foundation, exerciseId: 'library-hours', dueOn: nextDay },
      newMarket,
    ],
    lockedTopics: [],
    blockedTopics: [],
  });
});

it('keeps eligible rotation and blocked topics stable under reordered inputs', () => {
  const attempts = [
    confirm('1', 'library-hours', 'official-notice'),
    confirm('2', 'pool-hours', 'pool-announcement'),
  ];
  const exposure = [exposed('library-hours'), exposed('market-location')];
  const expected = {
    day: nextDay,
    items: [{ kind: 'review', topicId: foundation, exerciseId: 'pool-hours', dueOn: nextDay }],
    lockedTopics: [],
    blockedTopics: [{ topicId: followUp, kind: 'new', reason: 'all_exercises_exposed' }],
  };
  assert.deepEqual(plan(attempts, nextDay, exposure), expected);
  assert.deepEqual(plan(attempts.toReversed(), nextDay, exposure.toReversed()), expected);
});
