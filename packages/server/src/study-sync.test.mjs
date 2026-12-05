import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import {
  attemptSubmitRequestSchema,
  attemptSubmitResponseSchema,
  studySyncRequestSchema,
  studySyncResponseSchema,
  studySyncV2RequestSchema,
  studySyncV2ResponseSchema,
} from '@ophion/protocol';
import { openAttemptService } from '@ophion/server';

const deps = {
  checkChoice: () => ({ status: 'passed' }),
  shouldAwardCredit: () => false,
};

const submission = (id, fields = {}) => ({
  attemptId: `12345678-1234-4234-8234-${String(id).padStart(12, '0')}`,
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
  answeredAt: '2026-01-02T03:04:05.000Z',
  answer: { kind: 'choice', choiceId: 'option-a' },
  ...fields,
});

const envelope = (method, params, requestId) => ({
  version: 1, kind: 'request', method, requestId, params,
});

const submit = (host, params, learner = 'learner') => {
  const request = envelope('attempt.submit', params, 'submit');
  const reply = host.submit(learner, attemptSubmitRequestSchema.parse(request));
  return attemptSubmitResponseSchema.parse(reply);
};

const sync = (host, params, learner = 'learner', requestId = 'sync') => {
  const request = envelope('study.sync', params, requestId);
  return studySyncResponseSchema.parse(
    host.sync(learner, studySyncRequestSchema.parse(request)),
  );
};

const syncV2 = (host, params, learner = 'learner', requestId = 'sync') => {
  const request = envelope('study.sync.v2', params, requestId);
  return studySyncV2ResponseSchema.parse(
    host.syncV2(learner, studySyncV2RequestSchema.parse(request)),
  );
};

const native = (submission, outcome = { status: 'passed', earnedCredit: false }) =>
  ({ submission, outcome });

const attemptRecord = (submission, outcome) => ({ kind: 'attempt', ...native(submission, outcome) });
const exposure = (exerciseId, courseRevision = 'revision', courseId = 'course') => ({
  kind: 'tutor_exposure', courseId, courseRevision, exerciseId,
});

// Storage fixtures for pagination; the tutor-host tests exercise the reservation writer.
const insertExposure = (db, learner, { courseId, courseRevision, exerciseId }) => {
  db.exec('UPDATE study_sync_history SET last_seq = last_seq + 1');
  db.prepare(`
    INSERT INTO tutor_assistance VALUES (?, ?, ?, ?, (SELECT last_seq FROM study_sync_history))
  `).run(learner, courseId, courseRevision, exerciseId);
};

const dbPath = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ophion-study-sync-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'study.sqlite');
};

const seedLegacy = (db, rows) => {
  db.exec(`
    CREATE TABLE attempts (
      learner_id TEXT NOT NULL, attempt_id TEXT NOT NULL, submission TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'not_checked')),
      PRIMARY KEY (learner_id, attempt_id)
    ) STRICT;
    CREATE TABLE attempt_credits (
      learner_id TEXT NOT NULL, attempt_id TEXT NOT NULL,
      PRIMARY KEY (learner_id, attempt_id),
      FOREIGN KEY (learner_id, attempt_id)
        REFERENCES attempts (learner_id, attempt_id) ON DELETE CASCADE
    ) STRICT;
  `);
  const attempt = db.prepare('INSERT INTO attempts VALUES (?, ?, ?, ?)');
  const credit = db.prepare('INSERT INTO attempt_credits VALUES (?, ?)');
  for (const { submission, outcome } of rows) {
    attempt.run('learner', submission.attemptId, JSON.stringify(submission), outcome.status);
    if (outcome.earnedCredit) credit.run('learner', submission.attemptId);
  }
};

it('migrates in stored order, preserving outcomes, credits and replay after reopening', (t) => {
  const path = dbPath(t);
  const first = submission(9);
  const earlier = submission(1, { answeredAt: '2025-01-01T00:00:00Z' });
  const rows = [
    native(first, { status: 'passed', earnedCredit: true }),
    native(earlier, { status: 'failed' }),
    native(submission(4), { status: 'not_checked' }),
  ];
  const legacy = new DatabaseSync(path);
  seedLegacy(legacy, rows);
  legacy.close();
  const migrated = openAttemptService(path, deps);
  const { attempts, checkpoint } = sync(migrated, { checkpoint: null }).result;
  assert.deepEqual(attempts, rows);
  migrated.close();

  const reopened = openAttemptService(path, {
    checkChoice: ({ exerciseId }) => {
      assert.equal(exerciseId, 'after migration', 'must not recheck stored attempts');
      return { status: 'passed' };
    },
    shouldAwardCredit: deps.shouldAwardCredit,
  });
  t.after(() => reopened.close());
  assert.deepEqual(sync(reopened, { checkpoint }).result, { attempts: [], checkpoint });
  assert.deepEqual(submit(reopened, first).result.outcome, rows[0].outcome);
  const appended = submission(10, { exerciseId: 'after migration' });
  assert.equal(submit(reopened, appended).ok, true);
  assert.deepEqual(sync(reopened, { checkpoint }).result.attempts, [native(appended)]);
});

it('resumes a 64-row page after restart and defers concurrent backdated writes', (t) => {
  const path = dbPath(t);
  const host = openAttemptService(path, deps);
  const expected = Array.from({ length: 65 }, (_, i) => native(submission(i)));
  for (const { submission } of expected) assert.equal(submit(host, submission).ok, true);
  const first = sync(host, { checkpoint: null }).result;
  assert.deepEqual(first.attempts, expected.slice(0, 64));
  assert.ok(first.nextCursor);

  const writer = openAttemptService(path, deps);
  const late = submission(90, { answeredAt: '2025-01-01T00:00:00Z' });
  assert.equal(submit(writer, late).ok, true);
  assert.equal(submit(writer, submission(91), 'other').ok, true);
  writer.close();
  host.close();

  const reopened = openAttemptService(path, deps);
  t.after(() => reopened.close());
  const tail = sync(reopened, { cursor: first.nextCursor }).result;
  assert.deepEqual(tail.attempts, expected.slice(64));
  assert.deepEqual(sync(reopened, { cursor: first.nextCursor }).result, tail);
  assert.deepEqual(sync(reopened, { checkpoint: tail.checkpoint }).result.attempts, [native(late)]);
});

it('returns a reusable empty checkpoint and reads the first uncredited attempt', (t) => {
  const host = openAttemptService(':memory:', deps);
  t.after(() => host.close());
  assert.equal(submit(host, submission(1), 'other').ok, true);
  const empty = sync(host, { checkpoint: null }).result;
  assert.deepEqual(empty.attempts, []);
  assert.deepEqual(sync(host, { checkpoint: empty.checkpoint }).result, empty);
  const uncredited = submission(1);
  assert.equal(submit(host, uncredited).ok, true);
  assert.deepEqual(sync(host, { checkpoint: empty.checkpoint }).result.attempts, [native(uncredited)]);
});

const sizedSubmission = (id, bytes) => {
  const base = submission(id, { courseId: '💡'.repeat(63), answeredAt: '2026-01-02T03:04:05.0Z' });
  const extra = bytes - Buffer.byteLength(JSON.stringify(base));
  return { ...base, answeredAt: `${base.answeredAt.slice(0, -1)}${'0'.repeat(extra)}Z` };
};

it('bounds canonical UTF-8 submissions and full JSON pages inclusively', (t) => {
  let checks = 0;
  const host = openAttemptService(':memory:', {
    ...deps,
    checkChoice() {
      checks++;
      return { status: 'passed' };
    },
  });
  t.after(() => host.close());
  const requestId = '\u0000💡'.repeat(42);
  const empty = sync(host, { checkpoint: null }, 'learner', requestId);
  const max = sizedSubmission(1, 16_384);
  const rejected = sizedSubmission(2, 16_385);
  assert.deepEqual(submit(host, rejected).error, {
    code: 'invalid_request', message: 'Attempt submission exceeds 16384 UTF-8 bytes', canRetry: false,
  });
  assert.equal(checks, 0);
  assert.equal(submit(host, max).ok, true);
  const fixed = Buffer.byteLength(JSON.stringify(empty)) + 3 +
    4 * (Buffer.byteLength(JSON.stringify(native(max))) - 16_384);
  const exact = [max, sizedSubmission(2, 16_384), sizedSubmission(3, 16_384),
    sizedSubmission(4, 65_536 - fixed - 3 * 16_384)];
  for (const entry of exact.slice(1)) assert.equal(submit(host, entry).ok, true);
  const spill = submission(5);
  assert.equal(submit(host, spill).ok, true);
  const page = sync(host, { checkpoint: null }, 'learner', requestId);
  assert.deepEqual(page.result.attempts, exact.map((entry) => native(entry)));
  assert.equal(Buffer.byteLength(JSON.stringify(page)), 65_536);
  assert.deepEqual(sync(host, { cursor: page.result.nextCursor }).result.attempts, [native(spill)]);
  const over = sync(host, { checkpoint: null }, 'learner', `${requestId}x`);
  assert.deepEqual(over.result.attempts, exact.slice(0, 3).map((entry) => native(entry)));
  assert.deepEqual(sync(host, { cursor: over.result.nextCursor }).result.attempts,
    [native(exact[3]), native(spill)]);
});

it('rejects a legacy oversized submission without partially migrating or dropping data', (t) => {
  const path = dbPath(t);
  const exact = native(sizedSubmission(1, 16_384), { status: 'passed', earnedCredit: true });
  const oversized = native(sizedSubmission(2, 16_385), { status: 'passed', earnedCredit: true });
  const legacy = new DatabaseSync(path);
  t.after(() => legacy.close());
  seedLegacy(legacy, [exact, oversized]);
  assert.throws(() => openAttemptService(path, deps), /over 16384 UTF-8 bytes/);
  assert.equal(legacy.prepare('PRAGMA user_version').get().user_version, 0);
  assert.deepEqual(legacy.prepare('SELECT submission FROM attempts ORDER BY rowid').all()
    .map(({ submission }) => JSON.parse(submission)), [exact.submission, oversized.submission]);
  assert.equal(legacy.prepare('SELECT count(*) AS total FROM attempt_credits').get().total, 2);
});

it('rejects foreign, wrong-role, tampered, and restored-generation tokens', (t) => {
  const path = dbPath(t);
  const host = openAttemptService(path, deps);
  const empty = sync(host, { checkpoint: null }).result;
  for (let i = 0; i < 65; i++) assert.equal(submit(host, submission(i)).ok, true);
  const { nextCursor } = sync(host, { checkpoint: empty.checkpoint }).result;
  assert.equal(syncV2(host, { cursor: nextCursor }).error.code, 'sync_reset_required');
  const tampered = `${nextCursor[0] === 'A' ? 'B' : 'A'}${nextCursor.slice(1)}`;
  const reset = {
    code: 'sync_reset_required', message: 'Restart study sync with a null checkpoint', canRetry: false,
  };
  for (const params of [{ cursor: empty.checkpoint }, { checkpoint: nextCursor },
    { cursor: tampered }, { checkpoint: 'nonsense' }]) {
    assert.deepEqual(sync(host, params).error, reset);
  }
  assert.deepEqual(sync(host, { cursor: nextCursor }, 'other').error, reset);
  assert.deepEqual(sync(host, { checkpoint: empty.checkpoint }, 'other').error, reset);
  const independent = openAttemptService(':memory:', deps);
  assert.deepEqual(sync(independent, { checkpoint: empty.checkpoint }).error, reset);
  independent.close();
  host.close();

  const restored = openAttemptService(path, deps, { restoredFromBackup: true });
  assert.deepEqual(sync(restored, { checkpoint: empty.checkpoint }).error, reset);
  assert.deepEqual(sync(restored, { cursor: nextCursor }).error, reset);
  const first = sync(restored, { checkpoint: null }).result;
  assert.deepEqual(first.attempts[0], native(submission(0)));
  restored.close();

  const reopened = openAttemptService(path, deps);
  t.after(() => reopened.close());
  assert.deepEqual(sync(reopened, { cursor: first.nextCursor }).result.attempts, [native(submission(64))]);
});

it('migrates v2 database marks in exact-key order and keeps v1 checkpoints and credits', (t) => {
  const path = dbPath(t);
  const creditDeps = { ...deps, shouldAwardCredit: () => true };
  const first = submission(1);
  const initial = openAttemptService(path, creditDeps);
  assert.deepEqual(submit(initial, first).result.outcome, { status: 'passed', earnedCredit: true });
  const { checkpoint } = sync(initial, { checkpoint: null }).result;
  initial.close();

  const legacy = new DatabaseSync(path);
  legacy.exec(`
    DROP TABLE tutor_assistance;
    CREATE TABLE tutor_assistance (
      learner_id TEXT NOT NULL, course_id TEXT NOT NULL,
      course_revision TEXT NOT NULL, exercise_id TEXT NOT NULL,
      PRIMARY KEY (learner_id, course_id, course_revision, exercise_id)
    ) STRICT;
    INSERT INTO tutor_assistance VALUES
      ('learner', 'course', 'revision', 'other'),
      ('other', 'course', 'revision', 'exclusive'),
      ('learner', 'course', 'revision', 'exercise');
    PRAGMA user_version = 2;
  `);
  legacy.close();

  const migrated = openAttemptService(path, creditDeps);
  assert.deepEqual(sync(migrated, { checkpoint }).result, { attempts: [], checkpoint });
  assert.deepEqual(syncV2(migrated, { checkpoint: null }).result.records, [
    attemptRecord(first, { status: 'passed', earnedCredit: true }),
    exposure('exercise'), exposure('other'),
  ]);
  assert.deepEqual(syncV2(migrated, { checkpoint: null }, 'other').result.records,
    [exposure('exclusive')]);
  assert.deepEqual(submit(migrated, first).result.outcome, { status: 'passed', earnedCredit: true });
  assert.deepEqual(submit(migrated, submission(2)).result.outcome,
    { status: 'passed', earnedCredit: false });
  assert.deepEqual(submit(migrated, submission(3, { courseRevision: 'new' })).result.outcome,
    { status: 'passed', earnedCredit: true });
  assert.deepEqual(submit(migrated, submission(4, { courseId: 'other-course' })).result.outcome,
    { status: 'passed', earnedCredit: true });
  assert.deepEqual(submit(migrated, submission(5), 'other').result.outcome,
    { status: 'passed', earnedCredit: true });
  const final = syncV2(migrated, { checkpoint: null }).result;
  migrated.close();

  const reopened = openAttemptService(path, creditDeps);
  t.after(() => reopened.close());
  assert.deepEqual(syncV2(reopened, { checkpoint: final.checkpoint }).result, {
    records: [], checkpoint: final.checkpoint,
  });
});

it('v2 merges 64 relevant records per page, resumes after restart and defers late writes', (t) => {
  const path = dbPath(t);
  const host = openAttemptService(path, deps);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const v1Start = sync(host, { checkpoint: null }).result;
  const v2Start = syncV2(host, { checkpoint: null }).result;
  const expected = [];
  for (let index = 0; index < 33; index++) {
    const entry = submission(index);
    assert.equal(submit(host, entry).ok, true);
    expected.push(attemptRecord(entry));
    assert.equal(submit(host, entry, 'other').ok, true);
    const mark = exposure(`e-${index}`);
    insertExposure(db, 'learner', mark);
    insertExposure(db, 'other', mark);
    expected.push(mark);
  }
  const first = syncV2(host, { checkpoint: v2Start.checkpoint }).result;
  assert.deepEqual(first.records, expected.slice(0, 64));
  assert.ok(first.nextCursor);
  assert.deepEqual(sync(host, { checkpoint: v1Start.checkpoint }).result.attempts,
    expected.filter(({ kind }) => kind === 'attempt').map(({ submission, outcome }) => ({ submission, outcome })));
  for (const [params, learner] of [
    [{ checkpoint: v1Start.checkpoint }, 'learner'],
    [{ checkpoint: first.nextCursor }, 'learner'],
    [{ cursor: v2Start.checkpoint }, 'learner'],
    [{ cursor: first.nextCursor }, 'other'],
    [{ checkpoint: v2Start.checkpoint }, 'other'],
    [{ cursor: `${first.nextCursor}a` }, 'learner'],
  ]) {
    assert.equal(syncV2(host, params, learner).error.code, 'sync_reset_required');
  }
  assert.equal(sync(host, { checkpoint: v2Start.checkpoint }).error.code, 'sync_reset_required');
  assert.equal(sync(host, { cursor: first.nextCursor }).error.code, 'sync_reset_required');
  const independent = openAttemptService(':memory:', deps);
  assert.equal(syncV2(independent, { cursor: first.nextCursor }).error.code, 'sync_reset_required');
  independent.close();

  const late = exposure('late');
  insertExposure(db, 'learner', late);
  const backdated = submission(33, { answeredAt: '2020-01-01T00:00:00Z' });
  assert.equal(submit(host, backdated).ok, true);
  host.close();
  const reopened = openAttemptService(path, deps);
  const tail = syncV2(reopened, { cursor: first.nextCursor }).result;
  assert.deepEqual(tail.records, expected.slice(64));
  assert.deepEqual(syncV2(reopened, { checkpoint: tail.checkpoint }).result.records,
    [late, attemptRecord(backdated)]);
  reopened.close();

  const restored = openAttemptService(path, deps, { restoredFromBackup: true });
  t.after(() => restored.close());
  assert.equal(syncV2(restored, { cursor: first.nextCursor }).error.code, 'sync_reset_required');
  assert.equal(syncV2(restored, { checkpoint: tail.checkpoint }).error.code, 'sync_reset_required');
  assert.deepEqual(syncV2(restored, { checkpoint: null }).result.records, expected.slice(0, 64));
});

it('v2 accounts for escaped and multibyte mixed records at the inclusive byte cap', (t) => {
  const path = dbPath(t);
  const host = openAttemptService(path, deps);
  const db = new DatabaseSync(path);
  t.after(() => { db.close(); host.close(); });
  const requestId = '\u0000💡'.repeat(42);
  const empty = syncV2(host, { checkpoint: null }, 'learner', requestId);
  const large = [1, 2, 3].map((id) => sizedSubmission(id, 16_384));
  const mark = exposure('💡'.repeat(64), '\u0001'.repeat(128), '"'.repeat(128));
  const prefix = [attemptRecord(large[0]), mark, ...large.slice(1).map((entry) => attemptRecord(entry))];
  const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
  const fixed = bytes(empty) + bytes(prefix) - 1 +
    bytes(attemptRecord(large[0])) - 16_384;
  const exact = sizedSubmission(4, 65_536 - fixed);
  const spill = submission(5);
  assert.equal(submit(host, large[0]).ok, true);
  insertExposure(db, 'learner', mark);
  for (const entry of [...large.slice(1), exact, spill]) assert.equal(submit(host, entry).ok, true);
  const page = syncV2(host, { checkpoint: null }, 'learner', requestId);
  assert.deepEqual(page.result.records, [...prefix, attemptRecord(exact)]);
  assert.equal(bytes(page), 65_536);
  assert.deepEqual(syncV2(host, { cursor: page.result.nextCursor }).result.records, [attemptRecord(spill)]);
  const smallerPage = syncV2(host, { checkpoint: null }, 'learner', `${requestId}x`);
  assert.deepEqual(smallerPage.result.records, prefix);
  assert.deepEqual(syncV2(host, { cursor: smallerPage.result.nextCursor }).result.records,
    [attemptRecord(exact), attemptRecord(spill)]);
});
