import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { openStudyStore } from './study-store.ts';
import { runStudySync, runStudySyncV2 } from './study-sync.ts';

const practiceUrl = new URL('../../pages/practice/model/practice.ts', import.meta.url);
const studyIndexUrl = new URL('./index.ts', import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === practiceUrl.href && specifier === '@/shared/study-sync') {
      return next(studyIndexUrl.href, context);
    }
    if (context.parentURL === studyIndexUrl.href && specifier.startsWith('./')) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
const NativeBroadcastChannel = globalThis.BroadcastChannel;
// Reatom creates a process-wide channel at import time; do not keep Node alive.
globalThis.BroadcastChannel = class extends NativeBroadcastChannel {
  constructor(name) {
    super(name);
    this.unref();
  }
};
const { reatomPracticeModel, findTutorTransfer } = await import(practiceUrl.href).finally(() => {
  globalThis.BroadcastChannel = NativeBroadcastChannel;
  hooks.deregister();
});

const attempt = (number, time = '05') => ({
  attemptId: `12345678-1234-4123-8123-${String(number).padStart(12, '0')}`,
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
  answeredAt: `2026-01-02T03:04:${time}.000Z`,
  answer: { kind: 'choice', choiceId: 'option-a' },
});
const passed = { status: 'passed', earnedCredit: true };
const record = (submission, outcome = passed) => ({ submission, outcome });
const attemptRecord = (submission, outcome = passed) => ({ kind: 'attempt', submission, outcome });
const exposureRecord = (exercise) => ({ kind: 'tutor_exposure', ...exercise });
const ack = ({ attemptId }) => ({ kind: 'result', result: { attemptId, outcome: passed } });
const page = (result) => ({ kind: 'result', result });
const reset = {
  kind: 'request_failed',
  error: { code: 'sync_reset_required', message: 'expired', canRetry: false },
};
const rejected = (code, canRetry = false) => ({
  kind: 'request_failed', error: { code, canRetry, message: code },
});
const ids = (rows) => rows.map(({ submission }) => submission.attemptId);
const unexpected = () => assert.fail('Unexpected client operation');
const connection = (client, scopeId = 'pairing-a') => ({
  scopeId,
  client: {
    close: unexpected, submitAttempt: unexpected, syncStudy: unexpected,
    syncStudyV2: unexpected, ...client,
  },
});

const fixture = async (test) => {
  const dir = await mkdtemp(join(tmpdir(), 'ophion-study-'));
  const file = join(dir, 'study.sqlite');
  const connections = new Set();
  test.after(async () => {
    for (const sqlite of connections) sqlite.close();
    await rm(dir, { recursive: true, force: true });
  });
  const open = async (scope = 'pairing-a') => {
    const sqlite = new DatabaseSync(file);
    connections.add(sqlite);
    return openStudyStore({
      execAsync: async (sql) => sqlite.exec(sql),
      runAsync: async (sql, ...params) => sqlite.prepare(sql).run(...params),
      getFirstAsync: async (sql, ...params) => sqlite.prepare(sql).get(...params) ?? null,
      getAllAsync: async (sql, ...params) => sqlite.prepare(sql).all(...params),
      closeAsync: async () => {
        sqlite.close();
        connections.delete(sqlite);
      },
    }, scope);
  };
  const exec = (sql) => {
    const sqlite = new DatabaseSync(file);
    try {
      sqlite.exec(sql);
    } finally {
      sqlite.close();
    }
  };
  return { open, exec };
};

it('reopens an immutable offline submission and retries a lost ACK without duplicate credit', async (test) => {
  const { open } = await fixture(test);
  let store = await open();
  const original = attempt(1);
  const edited = structuredClone(original);
  const enqueued = store.enqueue(edited, 'passed');
  edited.answer.choiceId = 'changed';
  assert.equal(await enqueued, 'pending');
  assert.equal(await store.enqueue(edited), 'conflict');
  const draft = { ...original, text: 'Requires a host check' };
  await store.saveDraft(draft);
  await store.close();

  store = await open();
  assert.deepEqual(await store.snapshotPending(), [{ submission: original, localCheck: 'passed' }]);
  assert.deepEqual(await store.listConfirmed(), []);
  let sent = 0;
  assert.deepEqual(await runStudySync(store, connection({
    submitAttempt: async (submission) => {
      assert.deepEqual(submission, original);
      sent++;
      return { kind: 'disconnected' };
    },
  })), { kind: 'submit_failed', reply: { kind: 'disconnected' } });
  await store.close();
  store = await open();
  const requests = [];
  assert.deepEqual(await runStudySync(store, connection({
    submitAttempt: async (submission) => {
      assert.deepEqual(submission, original);
      sent++;
      return ack(submission);
    },
    syncStudy: async (params) => {
      requests.push(params);
      assert.deepEqual(await store.snapshotPending(), []);
      assert.deepEqual(await store.listConfirmed(), [record(original)]);
      return page({ attempts: [record(original)], checkpoint: 'cp1' });
    },
  })), { kind: 'complete' });
  assert.equal(sent, 2);
  assert.deepEqual(requests, [{ checkpoint: null }]);
  await store.acknowledge(original, { status: 'failed' });
  await store.applyPage({ checkpoint: 'cp1' }, { attempts: [record(original)], checkpoint: 'cp1' });
  assert.deepEqual(await store.listConfirmed(), [record(original)]);
  assert.equal((await store.readDraft(original)).text, draft.text);
});

it('quarantines mismatches in every submission field, but matching reordered keys reconcile', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  const changes = [
    { courseId: 'other' }, { courseRevision: 'other' }, { exerciseId: 'other' },
    { answeredAt: attempt(0, '06').answeredAt },
    { answer: { kind: 'choice', choiceId: 'other' } },
  ];
  const pairs = changes.map((change, index) => {
    const local = attempt(index + 1);
    return { local, host: { ...local, ...change } };
  });
  const matching = attempt(6);
  for (const { local } of pairs) await store.enqueue(local);
  await store.enqueue(matching);
  const { answer, ...fields } = matching;
  assert.equal(await store.applyPage({ checkpoint: null }, {
    attempts: [...pairs.map(({ host }) => record(host)), record({ answer, ...fields })],
    checkpoint: 'merged',
  }), true);
  assert.deepEqual(await store.snapshotPending(), []);
  assert.deepEqual(await store.listConflicts(), pairs.map(({ local }) => ({
    submission: local, localCheck: null, conflict: 'submission_mismatch',
  })));
  const confirmed = await store.listConfirmed();
  assert.deepEqual(new Set(ids(confirmed)).size, confirmed.length);
  assert.deepEqual(confirmed.find(({ submission }) => submission.attemptId === matching.attemptId), record(matching));
});

it('continues after permanent submit failures and stops after a retryable one', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  const ordered = [attempt(4, '09'), attempt(3, '08'), attempt(2, '07'), attempt(1, '06')];
  for (const submission of ordered) await store.enqueue(submission);
  const sent = [];
  const failure = rejected('host_unavailable', true);
  assert.deepEqual(await runStudySync(store, connection({
    submitAttempt: async (submission) => {
      sent.push(submission);
      if (sent.length === 1) return rejected('attempt_conflict');
      if (sent.length === 2) return { kind: 'invalid_submission' };
      return failure;
    },
    syncStudy: async () => page({ attempts: [record(ordered[2])], checkpoint: 'cp' }),
  })), { kind: 'submit_failed', reply: failure });
  assert.deepEqual(sent, ordered.slice(0, 3));
  assert.deepEqual(await store.snapshotPending(), [{ submission: ordered[3], localCheck: null }]);
  assert.deepEqual((await store.listConflicts()).map(({ conflict }) => conflict), [
    'attempt_conflict', 'invalid_submission',
  ]);
  assert.deepEqual(await store.listConfirmed(), [record(ordered[2])]);
});

it('rolls back the projection, pending reconciliation and position when a page cannot commit', async (test) => {
  const { open, exec } = await fixture(test);
  let store = await open();
  const local = attempt(1);
  const remote = attempt(2);
  await store.enqueue(local);
  exec(`CREATE TRIGGER fail_position BEFORE UPDATE OF cursor ON study_position
        BEGIN SELECT RAISE(ABORT, 'injected position failure'); END;`);
  const result = { attempts: [record(local), record(remote)], nextCursor: 'cursor' };
  await assert.rejects(store.applyPage({ checkpoint: null }, result), /injected position failure/);
  await store.close();
  store = await open();
  assert.deepEqual(await store.syncPosition(), { checkpoint: null });
  assert.deepEqual(await store.listConfirmed(), []);
  assert.deepEqual(ids(await store.snapshotPending()), [local.attemptId]);
  exec('DROP TRIGGER fail_position');
  assert.equal(await store.applyPage({ checkpoint: null }, result), true);
  assert.equal(await store.applyPage({ checkpoint: null }, result), false);
  assert.equal(await store.applyPage({ cursor: 'cursor' }, {
    attempts: result.attempts, checkpoint: 'cp',
  }), true);
  assert.deepEqual(ids(await store.listConfirmed()).sort(), [local.attemptId, remote.attemptId]);
  assert.deepEqual(await store.snapshotPending(), []);
});

it('retains old host rows during reset; reopens staging and follows the resumed pass with a fresh pass', async (test) => {
  const { open } = await fixture(test);
  let store = await open();
  const local = attempt(1);
  const oldHost = attempt(2);
  const newHost = attempt(3);
  const queued = attempt(4);
  const conflict = attempt(5);
  const draft = { courseId: 'course', courseRevision: 'revision', exerciseId: 'exercise', text: 'draft' };
  await store.enqueue(local);
  await store.acknowledge(local, passed);
  await store.enqueue(queued);
  await store.enqueue(conflict);
  await store.quarantine(conflict, 'attempt_conflict');
  await store.saveDraft(draft);
  await store.applyPage({ checkpoint: null }, { attempts: [record(oldHost)], checkpoint: 'old' });
  const firstRequests = [];
  const unavailable = rejected('host_unavailable', true);
  assert.deepEqual(await runStudySync(store, connection({
    submitAttempt: async (submission) => {
      assert.deepEqual(submission, queued);
      return unavailable;
    },
    syncStudy: async (params) => {
      firstRequests.push(params);
      if ('cursor' in params) return { kind: 'timeout' };
      return params.checkpoint === 'old' ? reset : page({ attempts: [record(newHost)], nextCursor: 'reset-cursor' });
    },
  })), { kind: 'submit_failed', reply: unavailable, pullFailure: { kind: 'timeout' } });
  assert.deepEqual(firstRequests, [{ checkpoint: 'old' }, { checkpoint: null }, { cursor: 'reset-cursor' }]);
  await store.close();
  store = await open();
  assert.deepEqual(await store.listConfirmed(), [record(local), record(oldHost)]);
  assert.deepEqual(await store.syncPosition(), { cursor: 'reset-cursor' });
  const secondRequests = [];
  assert.deepEqual(await runStudySync(store, connection({
    submitAttempt: async (submission) => {
      assert.deepEqual(submission, queued);
      return unavailable;
    },
    syncStudy: async (params) => {
      secondRequests.push(params);
      return page({ attempts: [], checkpoint: 'cursor' in params ? 'rebuilt' : 'fresh' });
    },
  })), { kind: 'submit_failed', reply: unavailable });
  assert.deepEqual(secondRequests, [{ cursor: 'reset-cursor' }, { checkpoint: 'rebuilt' }]);
  assert.deepEqual(await store.listConfirmed(), [record(local), record(newHost)]);
  assert.deepEqual(await store.syncPosition(), { checkpoint: 'fresh' });
  assert.deepEqual(ids(await store.snapshotPending()), [queued.attemptId]);
  assert.deepEqual(ids(await store.listConflicts()), [conflict.attemptId]);
  assert.equal((await store.readDraft(draft)).text, draft.text);
});

it('isolates pairing scopes even when they share a database and refuses the wrong connection', async (test) => {
  const { open } = await fixture(test);
  const first = await open();
  const second = await open('pairing-b');
  const submission = attempt(1);
  const draft = { ...submission, text: 'first' };
  await first.saveDraft(draft);
  await first.enqueue(submission);
  await second.applyPage({ checkpoint: null }, { attempts: [record(submission)], checkpoint: 'second' });
  assert.deepEqual(await runStudySync(first, connection({}, second.scopeId)), { kind: 'scope_mismatch' });
  assert.deepEqual(await first.syncPosition(), { checkpoint: null });
  assert.deepEqual(await second.syncPosition(), { checkpoint: 'second' });
  assert.deepEqual(ids(await first.snapshotPending()), [submission.attemptId]);
  assert.deepEqual(await first.listConfirmed(), []);
  assert.deepEqual(await second.listConfirmed(), [record(submission)]);
  assert.equal(await second.readDraft(draft), null);
});

it('bounds the upload snapshot and leaves submissions enqueued during upload for another run', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  const anotherHandle = await open();
  const original = Array.from({ length: 65 }, (_, index) => attempt(index + 1));
  for (const submission of original) await store.enqueue(submission);
  const added = attempt(66);
  const sent = [];
  const client = connection({
    submitAttempt: async (submission) => {
      if (sent.length === 0) {
        await store.enqueue(added);
        assert.deepEqual(await runStudySync(anotherHandle, connection({})), { kind: 'busy' });
        assert.equal((await anotherHandle.listPending()).length, 66);
      }
      sent.push(submission);
      return ack(submission);
    },
    syncStudy: async () => page({ attempts: [], checkpoint: 'cp' }),
  });
  assert.deepEqual(await runStudySync(store, client), { kind: 'complete' });
  assert.deepEqual(sent, original.slice(0, 64));
  assert.deepEqual(ids(await store.snapshotPending()), [original[64].attemptId, added.attemptId]);
});

it('closes a hung submit without pulling and retries its exact payload on a new connection', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  const submission = attempt(1);
  await store.enqueue(submission);
  const late = Promise.withResolvers();
  let closes = 0;
  assert.deepEqual(await runStudySync(store, connection({
    submitAttempt: () => late.promise,
    close: () => { closes++; },
  }), { submitTimeoutMs: 5 }), { kind: 'submit_failed', reply: { kind: 'timeout' } });
  assert.equal(closes, 1);
  late.resolve(ack(submission));
  assert.deepEqual(ids(await store.snapshotPending()), [submission.attemptId]);
  assert.deepEqual(await store.listConfirmed(), []);
  assert.deepEqual(await store.syncPosition(), { checkpoint: null });
  assert.deepEqual(await runStudySync(store, connection({
    submitAttempt: async (payload) => {
      assert.deepEqual(payload, submission);
      return ack(payload);
    },
    syncStudy: async () => page({ attempts: [], checkpoint: 'cp' }),
  })), { kind: 'complete' });
  assert.deepEqual(await store.listConfirmed(), [record(submission)]);
});

it('does not reset on protocol or network failure, and attempts at most one explicit reset per run', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  await store.applyPage({ checkpoint: null }, { attempts: [record(attempt(1))], nextCursor: 'cursor' });
  for (const reply of [{ kind: 'disconnected' }, { kind: 'protocol_error', message: 'bad frame' }]) {
    assert.deepEqual(await runStudySync(store, connection({
      syncStudy: async (params) => {
        assert.deepEqual(params, { cursor: 'cursor' });
        return reply;
      },
    })), { kind: 'pull_failed', reply });
    assert.deepEqual(await store.syncPosition(), { cursor: 'cursor' });
  }
  const requests = [];
  assert.deepEqual(await runStudySync(store, connection({
    syncStudy: async (params) => {
      requests.push(params);
      return reset;
    },
  })), { kind: 'pull_failed', reply: reset });
  assert.deepEqual(requests, [{ cursor: 'cursor' }, { checkpoint: null }]);
  assert.deepEqual(await store.listConfirmed(), [record(attempt(1))]);
});

it('cannot expose an ACK or replacement projection from a failed transaction', async (test) => {
  const { open, exec } = await fixture(test);
  const store = await open();
  const pending = attempt(1);
  const oldHost = attempt(2);
  const newHost = attempt(3);
  await store.enqueue(pending);
  exec(`CREATE TRIGGER fail_ack AFTER UPDATE OF outcome ON study_local_attempt
        BEGIN SELECT RAISE(ABORT, 'injected ACK failure'); END;`);
  await assert.rejects(store.acknowledge(pending, passed), /injected ACK failure/);
  assert.deepEqual(ids(await store.snapshotPending()), [pending.attemptId]);
  assert.deepEqual(await store.listConfirmed(), []);
  exec('DROP TRIGGER fail_ack');

  await store.applyPage({ checkpoint: null }, { attempts: [record(oldHost)], checkpoint: 'old' });
  await store.beginReset({ checkpoint: 'old' });
  await store.applyPage({ checkpoint: null }, {
    attempts: [record(newHost), record(pending)], nextCursor: 'staged',
  });
  assert.deepEqual(ids(await store.snapshotPending()), [pending.attemptId]);
  assert.deepEqual(await store.listConfirmed(), [record(oldHost)]);
  exec(`CREATE TRIGGER fail_reset BEFORE UPDATE OF checkpoint ON study_position
        BEGIN SELECT RAISE(ABORT, 'injected reset failure'); END;`);
  const final = { attempts: [], checkpoint: 'rebuilt' };
  await assert.rejects(store.applyPage({ cursor: 'staged' }, final), /injected reset failure/);
  assert.deepEqual(await store.syncPosition(), { cursor: 'staged' });
  assert.deepEqual(ids(await store.snapshotPending()), [pending.attemptId]);
  assert.deepEqual(await store.listConfirmed(), [record(oldHost)]);
  exec('DROP TRIGGER fail_reset');
  await store.applyPage({ cursor: 'staged' }, final);
  assert.deepEqual(await store.snapshotPending(), []);
  assert.deepEqual(await store.listConfirmed(), [record(pending), record(newHost)]);
});

it('does not accept a page whose cursor fails to advance', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  const original = record(attempt(1));
  await store.applyPage({ checkpoint: null }, { attempts: [original], nextCursor: 'same' });
  let closed = false;
  const reply = await runStudySync(store, connection({
    close: () => { closed = true; },
    syncStudy: async () => page({ attempts: [record(attempt(2))], nextCursor: 'same' }),
  }));
  assert.equal(reply.kind, 'pull_failed');
  assert.equal(reply.reply.kind, 'protocol_error');
  assert.equal(closed, true);
  assert.deepEqual(await store.syncPosition(), { cursor: 'same' });
  assert.deepEqual(await store.listConfirmed(), [original]);
});

const openLoans = {
  courseId: 'sql-null-sample', courseRevision: '1', exerciseId: 'open-loans',
};
const knownDepths = { ...openLoans, exerciseId: 'known-depths' };

it('restores exact-revision drafts across switches and upgrades an existing file without dropping data', async (test) => {
  const { open, exec } = await fixture(test);
  let store = await open('local-profile');
  await store.saveDraft({ ...openLoans, text: 'Previous draft' });
  await store.close();
  exec('ALTER TABLE study_draft DROP COLUMN choiceId');

  store = await open('local-profile');
  const practice = reatomPracticeModel(store, randomUUID);
  await practice.selectExercise(openLoans);
  assert.equal(practice.active().draft.text, 'Previous draft');
  assert.equal(practice.active().exercise.exerciseId, 'open-loans');
  assert.deepEqual(await practice.checkAndQueue(), { kind: 'not_checked' });

  const wrongRevision = { ...openLoans, courseRevision: '2' };
  const saving = practice.saveDraft(openLoans, { text: 'Notes', choiceId: 'is-null' });
  await Promise.all([
    practice.selectExercise(knownDepths), practice.selectExercise(wrongRevision),
  ]);
  assert.equal(await saving, true);
  assert.equal(practice.active().exercise, null);
  assert.equal(practice.active().draft, null);
  assert.equal(await practice.saveDraft(openLoans, { text: 'Stale event' }), false);
  await practice.saveDraft(wrongRevision, { text: 'Other revision', choiceId: 'is-null' });
  assert.deepEqual(await practice.checkAndQueue(), { kind: 'not_checked' });

  await practice.selectExercise(knownDepths);
  await practice.saveDraft(knownDepths, { text: 'Needs host', choiceId: 'unknown' });
  assert.deepEqual(await practice.checkAndQueue(), { kind: 'not_checked' });
  assert.deepEqual(await store.listPending(), []);
  await store.close();

  store = await open('local-profile');
  const restored = reatomPracticeModel(store, randomUUID);
  await restored.selectExercise(openLoans);
  assert.deepEqual(restored.active().draft, {
    ...openLoans, text: 'Notes', choiceId: 'is-null', unsubmitted: true,
  });
  await restored.selectExercise(knownDepths);
  assert.equal(restored.active().draft.text, 'Needs host');
  await restored.selectExercise(wrongRevision);
  assert.equal(restored.active().draft.text, 'Other revision');
});

it('keeps offline checks pending through restart, first pairing and a lost ACK; only the host grants credit', async (test) => {
  const { open } = await fixture(test);
  const profile = 'local-profile';
  // Enqueue in reverse UUID order to distinguish FIFO from index order.
  const attemptIds = [attempt(1).attemptId, attempt(2).attemptId];
  let store = await open(profile);
  let practice = reatomPracticeModel(store, () => attemptIds.pop());
  await practice.selectExercise(openLoans);
  const saving = practice.saveDraft(openLoans, { text: 'Keep this', choiceId: 'is-null' });
  const checking = practice.checkAndQueue();
  assert.deepEqual(await practice.checkAndQueue(), { kind: 'busy' });
  await saving;
  const queued = await checking;
  assert.equal(queued.kind, 'queued');
  assert.equal(queued.localCheck, 'passed');
  assert.match(queued.attemptId, /^[\da-f]{8}-(?:[\da-f]{4}-)4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  const [{ submission }] = practice.history().pending;
  assert.equal(submission.attemptId, queued.attemptId);
  assert.equal(new Date(submission.answeredAt).toISOString(), submission.answeredAt);
  assert.equal(practice.connection(), 'offline');
  assert.deepEqual(practice.history().confirmed, []);

  await practice.saveDraft(openLoans, { text: 'Edited later', choiceId: 'equals-null' });
  const second = await practice.checkAndQueue();
  assert.equal(second.localCheck, 'failed');
  const pending = practice.history().pending;
  assert.deepEqual(ids(pending), [queued.attemptId, second.attemptId]);
  await store.close();

  store = await open(profile);
  practice = reatomPracticeModel(store, randomUUID);
  await practice.refreshHistory();
  assert.deepEqual(practice.history().pending, pending);
  assert.deepEqual(practice.history().confirmed, []);
  await practice.selectExercise(openLoans);
  assert.equal(practice.active().draft.choiceId, 'equals-null');
  assert.deepEqual(await practice.sync(connection({}, 'another-profile')), { kind: 'scope_mismatch' });

  const disconnected = { kind: 'disconnected' };
  assert.deepEqual(await practice.sync(connection({
    submitAttempt: async (sent) => {
      assert.deepEqual(sent, submission);
      return disconnected;
    },
  }, profile)), { kind: 'submit_failed', reply: disconnected });
  assert.equal(practice.connection(), 'offline');
  assert.deepEqual(practice.history().pending, pending);
  assert.deepEqual(practice.history().confirmed, []);

  const sent = [];
  const failed = { status: 'failed' };
  const hostRecords = [record(submission), record(pending[1].submission, failed)];
  const assertConfirmed = (rows) => {
    assert.deepEqual(rows.toSorted((a, b) =>
      a.submission.attemptId.localeCompare(b.submission.attemptId),
    ), hostRecords.toReversed());
  };
  assert.deepEqual(await practice.sync(connection({
    submitAttempt: async (attempt) => {
      const { outcome } = hostRecords[sent.length];
      sent.push(attempt);
      return { kind: 'result', result: { attemptId: attempt.attemptId, outcome } };
    },
    syncStudyV2: async () => page({
      records: hostRecords.map(({ submission, outcome }) => attemptRecord(submission, outcome)),
      checkpoint: 'confirmed',
    }),
  }, profile)), { kind: 'complete' });
  assert.deepEqual(sent, pending.map((row) => row.submission));
  assert.equal(practice.connection(), 'online');
  assert.deepEqual(practice.history().pending, []);
  assertConfirmed(practice.history().confirmed);
  assert.deepEqual(await practice.sync(null), { kind: 'offline' });
  assert.equal(practice.active().draft.text, 'Edited later');
  assertConfirmed(practice.history().confirmed);

  await store.close();
  store = await open(profile);
  const restored = reatomPracticeModel(store, randomUUID);
  await restored.refreshHistory();
  assert.equal(restored.connection(), 'offline');
  assertConfirmed(restored.history().confirmed);
});

it('does not show online after a late sync completes following disconnect', async (test) => {
  const { open } = await fixture(test);
  const store = await open('local-profile');
  const practice = reatomPracticeModel(store, randomUUID);
  const pull = Promise.withResolvers();
  const syncing = practice.sync(connection({ syncStudyV2: () => pull.promise }, store.scopeId));
  assert.equal(practice.connection(), 'syncing');
  await practice.sync(null);
  assert.equal(practice.connection(), 'offline');
  pull.resolve(page({ records: [], checkpoint: 'confirmed' }));
  assert.deepEqual(await syncing, { kind: 'complete' });
  assert.equal(practice.connection(), 'offline');
});

it('resumes the saved course draft and unlocks the market only from confirmed credit', async (test) => {
  const { open } = await fixture(test);
  let store = await open();
  const library = { courseId: 'test-course', courseRevision: '1', exerciseId: 'library-hours' };
  const pool = { ...library, exerciseId: 'pool-hours' };
  const now = () => new Date('2026-03-01T12:00:00.000Z');
  const assertLocked = (course) => {
    assert.equal(course.completed, 0);
    assert.deepEqual(course.plan.lockedTopics.map(({ topicId }) => topicId), ['compare-the-sources']);
  };
  const practice = reatomPracticeModel(store, randomUUID, now);
  await practice.restoreCourse();
  await practice.selectExercise(library);
  await practice.saveDraft(library, { text: '', choiceId: 'official-notice' });
  await practice.checkAndQueue();
  await practice.selectExercise(pool);
  await practice.saveDraft(pool, { text: '', choiceId: 'pool-announcement' });
  assertLocked(practice.course());
  await store.close();

  store = await open();
  const resumed = reatomPracticeModel(store, randomUUID, now);
  await resumed.restoreCourse();
  assertLocked(resumed.course());
  assert.equal(resumed.course().next.exercise.exerciseId, pool.exerciseId);
  await resumed.selectExercise(resumed.course().next.exercise);
  assert.equal(resumed.active().draft.choiceId, 'pool-announcement');

  const [{ submission }] = resumed.history().pending;
  await store.acknowledge(submission, passed);
  await resumed.refreshHistory();
  assert.equal(resumed.course().completed, 1);
  assert.deepEqual(resumed.course().plan.lockedTopics, []);
  assert.equal(resumed.course().plan.items[0].exerciseId, 'market-location');
  assert.equal(resumed.active().identity.exerciseId, pool.exerciseId);
});

it('completes only with exact host credit and opens the next-day review', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  const library = { courseId: 'test-course', courseRevision: '1', exerciseId: 'library-hours' };
  const market = { ...library, exerciseId: 'market-location' };
  let date = '2026-03-01T12:00:00.000Z';
  const practice = reatomPracticeModel(store, randomUUID, () => new Date(date));
  await practice.restoreCourse();

  const submit = async (exercise, choiceId) => {
    await practice.selectExercise(exercise);
    await practice.saveDraft(exercise, { text: '', choiceId });
    const result = await practice.checkAndQueue();
    assert.equal(result.localCheck, 'passed');
    return practice.history().pending.find(({ submission }) => submission.attemptId === result.attemptId).submission;
  };

  const first = await submit(library, 'official-notice');
  assert.equal(practice.course().completed, 0);
  assert.equal(practice.course().plan.lockedTopics[0]?.topicId, 'compare-the-sources');
  await store.acknowledge(first, passed);
  await practice.refreshHistory();
  assert.equal(practice.course().next.exercise.exerciseId, 'market-location');
  assert.equal(practice.course().isComplete, false);

  const last = await submit(market, 'new-notice');
  const historical = { ...last, attemptId: randomUUID(), courseRevision: '2' };
  const assisted = { ...last, attemptId: randomUUID() };
  await store.applyPage({ checkpoint: null }, {
    attempts: [record(historical), record(assisted, { status: 'passed', earnedCredit: false })],
    checkpoint: 'confirmed',
  });
  await practice.refreshHistory();
  assert.equal(practice.course().completed, 1);
  assert.equal(practice.course().isComplete, false);
  assert.equal(practice.course().review, undefined);

  date = '2026-03-02T12:00:00.000Z';
  await practice.refreshHistory();
  assert.equal(practice.course().isComplete, false);
  assert.equal(practice.course().review.exercise.exerciseId, 'pool-hours');

  // The host can acknowledge yesterday's pending answer after the day rolls over.
  await store.acknowledge(last, passed);
  await practice.refreshHistory();
  assert.equal(practice.course().isComplete, true);
  assert.equal(practice.course().completed, 2);
  assert.equal(practice.course().review.dueOn, '2026-03-02');
  assert.equal(practice.course().review.exercise.exerciseId, 'pool-hours');

  date = '2026-03-01T12:00:00.000Z';
  await practice.refreshHistory();
  assert.equal(practice.course().isComplete, true);
  assert.equal(practice.course().next, undefined);
  assert.equal(practice.course().review, undefined);
  assert.deepEqual(practice.course().plan.items, []);
});

it('restores the last exercise and an unsubmitted repeat of the same answer', async (test) => {
  const { open } = await fixture(test);
  const pool = { courseId: 'test-course', courseRevision: '1', exerciseId: 'pool-hours' };
  const now = () => new Date('2026-03-01T12:00:00.000Z');
  let store = await open();
  let practice = reatomPracticeModel(store, randomUUID, now);
  await practice.restoreCourse();
  await practice.selectExercise(pool);
  await store.close();

  store = await open();
  practice = reatomPracticeModel(store, randomUUID, now);
  await practice.restoreCourse();
  assert.equal(practice.course().next.exercise.exerciseId, pool.exerciseId);
  await practice.selectExercise(pool);
  const answer = { text: '', choiceId: 'pool-announcement' };
  await practice.saveDraft(pool, answer);
  await practice.checkAndQueue();
  assert.equal(practice.course().next.hasDraft, false);
  await practice.saveDraft(pool, answer);
  await store.close();

  store = await open();
  assert.equal(await store.readResume({ ...pool, courseRevision: '2' }), null);
  practice = reatomPracticeModel(store, randomUUID, now);
  await practice.restoreCourse();
  const { next } = practice.course();
  assert.equal(next.exercise.exerciseId, pool.exerciseId);
  assert.equal(next.hasDraft, true);
  await practice.selectExercise(next.exercise);
  assert.equal(practice.active().draft.unsubmitted, true);
  assert.equal(practice.active().draft.choiceId, answer.choiceId);
});

const library = { courseId: 'test-course', courseRevision: '1', exerciseId: 'library-hours' };
const pool = { ...library, exerciseId: 'pool-hours' };

it('resnapshots only the verified scope, preserving v1 evidence until the final v2 page commits', async (test) => {
  const { open, exec } = await fixture(test);
  let store = await open();
  const other = await open('pairing-b');
  const [old, replacement, local, pending, conflict] = [1, 2, 3, 4, 5].map((id) => attempt(id));
  await store.applyPage({ checkpoint: null }, { attempts: [record(old)], checkpoint: 'v1' });
  await store.applyPage({ checkpoint: 'v1' }, { attempts: [record(attempt(6))], nextCursor: 'v1-cursor' });
  await other.applyPage({ checkpoint: null }, { attempts: [record(old)], checkpoint: 'other-v1' });
  await store.enqueue(local);
  await store.acknowledge(local, passed);
  await store.enqueue(pending);
  await store.enqueue(conflict);
  await store.quarantine(conflict, 'attempt_conflict');
  await store.saveDraft({ ...library, text: 'Keep', choiceId: 'old-flyer' });
  const retry = rejected('host_unavailable', true);
  assert.deepEqual(await runStudySyncV2(store, connection({
    submitAttempt: async () => retry,
    syncStudyV2: async (params) => {
      if ('cursor' in params) {
        assert.deepEqual(params, { cursor: 'v2-cursor' });
        return { kind: 'timeout' };
      }
      assert.deepEqual(params, { checkpoint: null });
      return page({ records: [exposureRecord(library), attemptRecord(replacement)], nextCursor: 'v2-cursor' });
    },
  })), { kind: 'submit_failed', reply: retry, pullFailure: { kind: 'timeout' } });
  await store.close();
  store = await open();
  assert.deepEqual(await store.syncPosition(), { cursor: 'v1-cursor' });
  assert.deepEqual(await store.syncPositionV2(), { cursor: 'v2-cursor' });
  assert.deepEqual(await store.listTutorExposure(), []);
  assert.deepEqual(ids(await store.listConfirmed()).sort(), ids([record(old), record(local), record(attempt(6))]).sort());

  const final = { records: [exposureRecord(pool)], checkpoint: 'v2' };
  exec(`CREATE TRIGGER fail_v2 BEFORE UPDATE OF checkpoint ON study_position_v2
        BEGIN SELECT RAISE(ABORT, 'v2 commit failed'); END;`);
  await assert.rejects(store.applyPageV2({ cursor: 'v2-cursor' }, final), /v2 commit failed/);
  assert.deepEqual(await store.syncPositionV2(), { cursor: 'v2-cursor' });
  assert.deepEqual(await store.listTutorExposure(), []);
  assert.ok(ids(await store.listConfirmed()).includes(old.attemptId));
  exec('DROP TRIGGER fail_v2');
  assert.equal(await store.applyPageV2({ cursor: 'v2-cursor' }, final), true);
  assert.deepEqual(ids(await store.listConfirmed()).sort(), [replacement.attemptId, local.attemptId]);
  assert.deepEqual(await store.listTutorExposure(), [library, pool]);
  assert.equal((await store.readDraft(library)).choiceId, 'old-flyer');
  assert.deepEqual(ids(await store.listPending()), [pending.attemptId]);
  assert.deepEqual(ids(await store.listConflicts()), [conflict.attemptId]);
  assert.deepEqual(await other.listConfirmed(), [record(old)]);
  assert.deepEqual(await other.syncPositionV2(), { checkpoint: null });
  assert.deepEqual(await other.listTutorExposure(), []);
});

it('applies exposure-only pages, deduplicates reordered marks, and retains them through a restart and reset', async (test) => {
  const { open } = await fixture(test);
  let store = await open();
  await store.applyPageV2({ checkpoint: null }, { records: [], checkpoint: 'start' });
  const requests = [];
  await runStudySyncV2(store, connection({ syncStudyV2: async (params) => {
    requests.push(params);
    return 'cursor' in params ? { kind: 'timeout' } :
      page({ records: [exposureRecord(pool)], nextCursor: 'more' });
  } }));
  assert.deepEqual(await store.listTutorExposure(), [pool]);
  await store.close();
  store = await open();
  await runStudySyncV2(store, connection({ syncStudyV2: async (params) => {
    requests.push(params);
    return 'cursor' in params ? page({ records: [exposureRecord(library), exposureRecord(pool)], checkpoint: 'end' }) :
      page({ records: [], checkpoint: 'end' });
  } }));
  assert.deepEqual(requests, [{ checkpoint: 'start' }, { cursor: 'more' }, { cursor: 'more' }, { checkpoint: 'end' }]);
  assert.deepEqual(await store.listConfirmed(), []);
  assert.equal(await store.recordTutorExposure(pool), false);
  await store.beginResetV2({ checkpoint: 'end' });
  await store.applyPageV2({ checkpoint: null }, { records: [exposureRecord(library)], nextCursor: 'reset' });
  const newer = { ...library, exerciseId: 'market-location' };
  assert.equal(await store.recordTutorExposure(newer), true);
  await store.applyPageV2({ cursor: 'reset' }, { records: [exposureRecord(pool)], checkpoint: 'rebuilt' });
  assert.deepEqual(await store.listTutorExposure(), [library, newer, pool]);
});

it('keeps an open exposed draft, recommends pool review, and exposes the exhausted topic as blocked', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  const now = () => new Date('2026-03-02T12:00:00.000Z');
  const sut = reatomPracticeModel(store, randomUUID, now);
  const poolCredit = { ...attempt(1), ...pool, answeredAt: '2026-03-01T10:00:00.000Z' };
  await sut.restoreCourse();
  await sut.selectExercise(library);
  await sut.saveDraft(library, { text: 'Keep', choiceId: 'old-flyer' });
  await sut.sync(connection({ syncStudyV2: async () => page({
    records: [attemptRecord(poolCredit), exposureRecord(library)], checkpoint: 'v2',
  }) }));
  const progress = sut.course();
  const [foundation] = progress.topics;
  assert.equal(progress.review.exercise.exerciseId, pool.exerciseId);
  assert.equal(findTutorTransfer(foundation.exercises, progress.review.exercise), undefined);
  assert.equal(
    findTutorTransfer(foundation.exercises, foundation.exercises[0].exercise).exercise.exerciseId,
    pool.exerciseId,
  );
  assert.equal(sut.active().draft.text, 'Keep');
  assert.equal(progress.next.hasDraft, true);
  assert.equal(progress.next.isExposed, true);
  await sut.sync(connection({ syncStudyV2: async () => page({
    records: [exposureRecord(pool)], checkpoint: 'v3',
  }) }));
  assert.equal(sut.course().review, undefined);
  assert.deepEqual([...sut.course().plan.blockedTopics], [{
    kind: 'review', dueOn: '2026-03-02', topicId: foundation.topic.topicId,
    reason: 'all_exercises_exposed',
  }]);
  assert.ok(sut.course().plan.items.every(
    ({ exerciseId }) => exerciseId !== pool.exerciseId && exerciseId !== library.exerciseId,
  ));
});

it('queues one follow-up sync for a durable reservation observed during a pull, not for duplicate acknowledgments', async (test) => {
  const { open } = await fixture(test);
  const store = await open();
  const sut = reatomPracticeModel(store, randomUUID);
  const first = Promise.withResolvers();
  const calls = [];
  const pulling = sut.sync(connection({ syncStudyV2: async (params) => {
    calls.push(params);
    if (calls.length === 1) return first.promise;
    return page({ records: [exposureRecord(library)], checkpoint: 'after-mark' });
  } }));
  await sut.recordTutorExposure(library);
  assert.equal(await sut.recordTutorExposure(library), undefined);
  first.resolve(page({ records: [], checkpoint: 'before-mark' }));
  await pulling;
  for (let i = 0; i < 20 && calls.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
  await sut.recordTutorExposure(library);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls, [{ checkpoint: null }, { checkpoint: 'before-mark' }]);
  assert.deepEqual(sut.history().tutorExposure, [library]);
});
