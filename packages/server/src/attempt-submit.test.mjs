import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import {
  attemptSubmitRequestSchema,
  attemptSubmitResponseSchema,
} from '@ophion/protocol';
import { openAttemptService } from '@ophion/server';

const params = {
  attemptId: 'c65ccd2c-2bf2-4e51-9697-e12752c37424',
  courseId: 'course',
  courseRevision: 'revision-1',
  exerciseId: 'exercise',
  answeredAt: '2026-01-02T03:04:05.000Z',
  answer: { kind: 'choice', choiceId: 'option-a' },
};

const request = (requestId, payload = params) => ({
  version: 1,
  kind: 'request',
  method: 'attempt.submit',
  requestId,
  params: payload,
});

const submit = (service, learnerId, message) => {
  const parsed = attemptSubmitRequestSchema.parse(message);
  const response = service.submit(learnerId, parsed);
  return attemptSubmitResponseSchema.parse(response);
};

const databasePath = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ophion-attempts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'study.sqlite');
};

const readTable = (db, table) =>
  db.prepare(`SELECT * FROM ${table} ORDER BY learner_id, attempt_id`).all();

const assertPassed = (response, requestId, earnedCredit) => {
  assert.equal(response.requestId, requestId);
  assert.equal(response.ok, true);
  assert.deepEqual(response.result, {
    attemptId: params.attemptId,
    outcome: { status: 'passed', earnedCredit },
  });
};

it('replays the original credit across requests and after reopening', (t) => {
  const path = databasePath(t);
  const selection = {
    courseId: params.courseId,
    courseRevision: params.courseRevision,
    exerciseId: params.exerciseId,
    choiceId: params.answer.choiceId,
  };
  const seen = [];
  const service = openAttemptService(path, {
    checkChoice(input) {
      seen.push(['check', input]);
      return { status: 'passed' };
    },
    shouldAwardCredit(learnerId, input) {
      seen.push(['credit', learnerId, input]);
      return true;
    },
  });
  try {
    assertPassed(submit(service, 'learner', request('original')), 'original', true);
    // The transport can reorder JSON properties and choose a new request ID.
    const retry = request('other-device', { answer: params.answer, ...params });
    assertPassed(submit(service, 'learner', retry), 'other-device', true);
    assert.deepEqual(seen, [
      ['check', selection],
      ['credit', 'learner', selection],
    ]);
  } finally {
    service.close();
  }

  const reopened = openAttemptService(path, {
    checkChoice: () => assert.fail('replayed checker'),
    shouldAwardCredit: () => assert.fail('replayed credit decision'),
  });
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assertPassed(submit(reopened, 'learner', request('reopened')), 'reopened', true);
    assert.equal(readTable(db, 'attempts').length, 1);
    assert.equal(readTable(db, 'attempt_credits').length, 1);
  } finally {
    db.close();
    reopened.close();
  }
});

it('leaves stored data intact on conflict and isolates learner scopes', (t) => {
  const path = databasePath(t);
  let checks = 0;
  let credits = 0;
  const service = openAttemptService(path, {
    checkChoice() {
      checks++;
      return { status: 'passed' };
    },
    shouldAwardCredit(learnerId) {
      credits++;
      return learnerId === 'first';
    },
  });
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assertPassed(submit(service, 'first', request('first')), 'first', true);
    const changed = [
      { ...params, courseId: 'other-course' },
      { ...params, courseRevision: 'revision-2' },
      { ...params, exerciseId: 'other-exercise' },
      { ...params, answeredAt: '2026-01-02T03:04:06.000Z' },
      { ...params, answer: { kind: 'choice', choiceId: 'option-b' } },
    ];
    const attemptsBefore = readTable(db, 'attempts');
    const creditsBefore = readTable(db, 'attempt_credits');
    for (const payload of changed) {
      const conflict = submit(service, 'first', request('conflict', payload));
      assert.equal(conflict.requestId, 'conflict');
      assert.equal(conflict.ok, false);
      assert.equal(conflict.error.code, 'attempt_conflict');
      assert.equal(conflict.error.canRetry, false);
    }
    assert.equal(checks, 1);
    assert.equal(credits, 1);
    assert.deepEqual(readTable(db, 'attempts'), attemptsBefore);
    assert.deepEqual(readTable(db, 'attempt_credits'), creditsBefore);

    const otherLearner = request('other-learner', changed[4]);
    assertPassed(submit(service, 'second', otherLearner), 'other-learner', false);
    assertPassed(submit(service, 'second', otherLearner), 'other-learner', false);
    assert.equal(checks, 2);
    assert.equal(credits, 2);
    assert.equal(readTable(db, 'attempts').length, 2);
    assert.deepEqual(readTable(db, 'attempt_credits'), creditsBefore);
  } finally {
    db.close();
    service.close();
  }
});

it('rolls back the attempt and result if writing credit fails', (t) => {
  const path = databasePath(t);
  let checks = 0;
  const service = openAttemptService(path, {
    checkChoice() {
      checks++;
      return { status: 'passed' };
    },
    shouldAwardCredit: () => true,
  });
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      CREATE TRIGGER reject_credit BEFORE INSERT ON attempt_credits
      BEGIN
        SELECT RAISE(ABORT, 'credit write rejected');
      END;
    `);
    assert.throws(
      () => submit(service, 'learner', request('failed-write')),
      /credit write rejected/,
    );
    assert.deepEqual(readTable(db, 'attempts'), []);
    assert.deepEqual(readTable(db, 'attempt_credits'), []);

    db.exec('DROP TRIGGER reject_credit');
    assertPassed(submit(service, 'learner', request('retry')), 'retry', true);
    assert.equal(checks, 2);
    assert.equal(readTable(db, 'attempts').length, 1);
    assert.equal(readTable(db, 'attempt_credits').length, 1);
  } finally {
    db.close();
    service.close();
  }
});

for (const status of ['failed', 'not_checked']) {
  it(`persists and replays ${status} without a credit decision`, (t) => {
    const path = databasePath(t);
    let checks = 0;
    const service = openAttemptService(path, {
      checkChoice() {
        checks++;
        return { status };
      },
      shouldAwardCredit: () => assert.fail('credit decision on non-pass'),
    });
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      for (const requestId of ['original', 'retry']) {
        const response = submit(service, 'learner', request(requestId));
        assert.equal(response.ok, true);
        assert.deepEqual(response.result.outcome, { status });
      }
      assert.equal(checks, 1);
      assert.deepEqual(readTable(db, 'attempt_credits'), []);
    } finally {
      db.close();
      service.close();
    }
  });
}
