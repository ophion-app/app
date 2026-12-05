import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { connectLearningHost } from '@ophion/client';
import {
  attemptSubmitResponseSchema, studySyncResponseSchema, studySyncV2ResponseSchema,
} from '@ophion/protocol';
import { attachAttemptWebSocket, openAttemptService } from '@ophion/server';
import { WebSocket, WebSocketServer } from 'ws';
import { openStudyStore } from '../../app/src/shared/study-sync/study-store.ts';
import { runStudySync } from '../../app/src/shared/study-sync/study-sync.ts';

const submission = {
  attemptId: '4c9a07dc-9ec8-46a9-9efb-193500a1fc3a',
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
  answeredAt: '2026-01-02T03:04:05.000Z',
  answer: { kind: 'choice', choiceId: 'option-a' },
};

const learnerId = 'authenticated-learner';

const startHost = async (t, {
  authenticated = true,
  intercept,
  assessChoice = () => ({ status: 'passed' }),
} = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ophion-websocket-'));
  const path = join(dir, 'study.sqlite');
  const checks = [];
  const creditDecisions = [];
  const errors = [];
  const service = openAttemptService(path, {
    checkChoice(selection) {
      checks.push(selection);
      return assessChoice(selection);
    },
    shouldAwardCredit(identity) {
      creditDecisions.push(identity);
      return true;
    },
  });
  const reader = new DatabaseSync(path, { readOnly: true });
  const count = (table) =>
    reader.prepare(`SELECT count(*) AS total FROM ${table}`).get().total;
  const readState = () => ({
    attempts: count('attempts'),
    credit: count('attempt_credits'),
  });
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    for (const socket of server.clients) socket.terminate();
    await new Promise((resolve) => server.close(resolve));
    reader.close();
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const context = authenticated ? { learnerId } : null;
  server.on('connection', (socket) => {
    intercept?.(socket, readState);
    attachAttemptWebSocket(socket, context, service, (error) => {
      errors.push(error);
    });
  });
  await once(server, 'listening');
  const { port } = server.address();
  return {
    url: `ws://127.0.0.1:${port}`,
    readState,
    checks,
    creditDecisions,
    errors,
  };
};

it('replays a committed attempt after the reply is lost', { timeout: 5000 }, async (t) => {
  const responses = [];
  let stateAtDrop;
  const host = await startHost(t, {
    intercept(socket, readState) {
      const send = socket.send.bind(socket);
      socket.send = (frame) => {
        responses.push(JSON.parse(frame));
        if (responses.length === 1) {
          // Observe the commit from a separate connection before dropping the reply.
          stateAtDrop = readState();
          socket.terminate();
          return;
        }
        send(frame);
      };
    },
  });
  const first = await connectLearningHost(host.url);
  assert.deepEqual(await first.submitAttempt(submission), { kind: 'disconnected' });
  assert.deepEqual(stateAtDrop, { attempts: 1, credit: 1 });

  const second = await connectLearningHost(host.url);
  try {
    const reply = await second.submitAttempt(submission);
    assert.deepEqual(reply, {
      kind: 'result',
      result: {
        attemptId: submission.attemptId,
        outcome: { status: 'passed', earnedCredit: true },
      },
    });
    const [lost, replayed] = responses.map((frame) =>
      attemptSubmitResponseSchema.parse(frame),
    );
    assert.notEqual(replayed.requestId, lost.requestId);
    assert.deepEqual(replayed.result, lost.result);

    const synced = await second.syncStudy({ checkpoint: null });
    assert.equal(synced.kind, 'result');
    assert.deepEqual(synced.result.attempts, [{ submission, outcome: replayed.result.outcome }]);
    assert.deepEqual(await second.syncStudy({ checkpoint: synced.result.checkpoint }), {
      kind: 'result',
      result: { attempts: [], checkpoint: synced.result.checkpoint },
    });

    const conflict = await second.submitAttempt({
      ...submission,
      answer: { ...submission.answer, choiceId: 'option-b' },
    });
    assert.equal(conflict.kind, 'request_failed');
    assert.equal(conflict.error.code, 'attempt_conflict');
    assert.equal(conflict.error.canRetry, false);
    assert.deepEqual(host.readState(), { attempts: 1, credit: 1 });
    assert.equal(host.checks.length, 1);
    assert.deepEqual(host.creditDecisions, [learnerId]);
    assert.deepEqual(host.errors, []);
  } finally {
    second.close();
  }
});

const openDeviceStores = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ophion-study-devices-'));
  const connections = new Set();
  t.after(() => {
    for (const sqlite of connections) sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return (device) => {
    const sqlite = new DatabaseSync(join(dir, `${device}.sqlite`));
    connections.add(sqlite);
    return openStudyStore({
      execAsync: async (sql) => sqlite.exec(sql),
      runAsync: async (sql, ...params) => sqlite.prepare(sql).run(...params),
      getFirstAsync: async (sql, ...params) =>
        sqlite.prepare(sql).get(...params) ?? null,
      getAllAsync: async (sql, ...params) => sqlite.prepare(sql).all(...params),
      closeAsync: async () => {
        sqlite.close();
        connections.delete(sqlite);
      },
    }, device);
  };
};

const uncreditedAttempt = (number) => ({
  ...submission,
  attemptId: `12345678-1234-4123-8123-${String(number).padStart(12, '0')}`,
  answer: { kind: 'choice', choiceId: 'option-b' },
});

it('reconciles two study stores after losing a committed ACK and a continuation page', { timeout: 5000 }, async (t) => {
  const openDevice = openDeviceStores(t);
  let phone = await openDevice('phone');
  const desktop = await openDevice('desktop');
  const requests = [];
  let dropReply;
  let lost;
  const host = await startHost(t, {
    assessChoice: ({ choiceId }) => ({
      status: choiceId === 'option-a' ? 'passed' : 'failed',
    }),
    intercept(socket, readState) {
      let request;
      socket.on('message', (frame) => {
        request = JSON.parse(frame.toString());
        requests.push(request);
      });
      const send = socket.send.bind(socket);
      socket.send = (frame) => {
        const reply = JSON.parse(frame);
        if (dropReply?.(request)) {
          dropReply = undefined;
          // Read the committed state from a separate SQLite connection.
          lost = { reply, state: readState() };
          socket.terminate();
        } else {
          send(frame);
        }
      };
    },
  });
  const sync = async (store) => {
    const client = await connectLearningHost(host.url);
    try {
      return await runStudySync(store, { scopeId: store.scopeId, client });
    } finally {
      client.close();
    }
  };
  const complete = { kind: 'complete' };
  const disconnected = { kind: 'disconnected' };
  const credited = { submission, outcome: { status: 'passed', earnedCredit: true } };
  const failed = (submission) => ({ submission, outcome: { status: 'failed' } });
  const draft = {
    courseId: submission.courseId,
    courseRevision: submission.courseRevision,
    exerciseId: submission.exerciseId,
    text: 'Offline draft',
  };

  assert.deepEqual(await sync(phone), complete);
  const initialPosition = await phone.syncPosition();
  assert.ok(initialPosition.checkpoint);
  await phone.saveDraft(draft);
  await phone.enqueue(submission, 'passed');

  dropReply = ({ method }) => method === 'attempt.submit';
  assert.deepEqual(await sync(phone), { kind: 'submit_failed', reply: disconnected });
  assert.deepEqual(lost.state, { attempts: 1, credit: 1 });
  const firstUpload = requests.at(-1);
  assert.deepEqual(firstUpload.params, submission);
  assert.deepEqual(lost.reply.result, {
    attemptId: submission.attemptId, outcome: credited.outcome,
  });
  await phone.close();
  phone = await openDevice('phone');
  assert.deepEqual(await phone.snapshotPending(), [{ submission, localCheck: 'passed' }]);
  assert.deepEqual(await phone.listConfirmed(), []);
  assert.deepEqual(await phone.syncPosition(), initialPosition);

  // Together with the phone's attempt, this exceeds one host page.
  const desktopAttempts = Array.from({ length: 64 }, (_, i) => uncreditedAttempt(i));
  for (const attempt of desktopAttempts) await desktop.enqueue(attempt);
  assert.deepEqual(await sync(desktop), complete);

  const queued = uncreditedAttempt(64);
  const retryStart = requests.length;
  let enqueuedDuringPull;
  dropReply = ({ method, params }) => {
    if (method !== 'study.sync' || !('cursor' in params)) return false;
    enqueuedDuringPull = phone.enqueue(queued, 'failed');
    return true;
  };
  assert.deepEqual(await sync(phone), { kind: 'pull_failed', reply: disconnected });
  assert.equal(await enqueuedDuringPull, 'pending');
  const [retry, firstPull, continuation] = requests.slice(retryStart);
  assert.equal(retry.method, 'attempt.submit');
  assert.notEqual(retry.requestId, firstUpload.requestId);
  assert.deepEqual(retry.params, firstUpload.params);
  assert.deepEqual(firstPull.params, initialPosition);
  assert.ok(continuation.params.cursor);
  assert.deepEqual(lost.reply.result.attempts, [failed(desktopAttempts.at(-1))]);
  assert.ok(lost.reply.result.checkpoint);
  assert.deepEqual(lost.state, { attempts: 65, credit: 1 });

  const compareAttempts = (a, b) =>
    a.submission.attemptId.localeCompare(b.submission.attemptId);
  const firstPage = [credited, ...desktopAttempts.slice(0, -1).map(failed)]
    .sort(compareAttempts);
  await phone.close();
  phone = await openDevice('phone');
  assert.deepEqual(await phone.syncPosition(), continuation.params);
  assert.deepEqual((await phone.listConfirmed()).sort(compareAttempts), firstPage);
  assert.deepEqual(await phone.snapshotPending(), [{ submission: queued, localCheck: 'failed' }]);

  const resumeStart = requests.length;
  assert.deepEqual(await sync(phone), complete);
  assert.deepEqual(requests.slice(resumeStart).map(({ method, params }) => [method, params]), [
    ['attempt.submit', queued],
    ['study.sync', continuation.params],
    ['study.sync', { checkpoint: lost.reply.result.checkpoint }],
  ]);
  assert.deepEqual(await sync(desktop), complete);

  const expected = [...firstPage, failed(desktopAttempts.at(-1)), failed(queued)]
    .sort(compareAttempts);
  for (const store of [phone, desktop]) {
    assert.deepEqual((await store.listConfirmed()).sort(compareAttempts), expected);
    assert.deepEqual(await store.snapshotPending(), []);
    assert.deepEqual(await store.listConflicts(), []);
  }
  const finalPosition = await phone.syncPosition();
  assert.ok(finalPosition.checkpoint);
  assert.notEqual(finalPosition.checkpoint, lost.reply.result.checkpoint);
  assert.deepEqual(await desktop.syncPosition(), finalPosition);
  assert.deepEqual({ ...await phone.readDraft(draft) }, draft);
  assert.equal(await desktop.readDraft(draft), null);
  assert.deepEqual(host.readState(), { attempts: 66, credit: 1 });
  assert.equal(host.checks.length, 66);
  assert.deepEqual(host.creditDecisions, [learnerId]);
  assert.deepEqual(host.errors, []);
});

const wireRequest = (params) => JSON.stringify({
  version: 1,
  kind: 'request',
  method: 'attempt.submit',
  requestId: 'raw-request',
  params,
});

it('rejects a payload-supplied learner before calling the service', { timeout: 5000 }, async (t) => {
  const host = await startHost(t);
  const socket = new WebSocket(host.url);
  await once(socket, 'open');
  const message = once(socket, 'message');
  socket.send(wireRequest({ ...submission, learnerId: 'other-learner' }));
  const [frame] = await message;
  const reply = attemptSubmitResponseSchema.parse(JSON.parse(frame.toString()));
  assert.equal(reply.requestId, 'raw-request');
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, 'invalid_request');
  assert.deepEqual(host.readState(), { attempts: 0, credit: 0 });
  assert.deepEqual(host.checks, []);
  assert.deepEqual(host.creditDecisions, []);
});

it('denies a socket without learner context', { timeout: 5000 }, async (t) => {
  const host = await startHost(t, { authenticated: false });
  const socket = new WebSocket(host.url);
  socket.once('open', () => socket.send(wireRequest(submission)));
  const [code] = await once(socket, 'close');
  assert.equal(code, 1008);
  assert.deepEqual(host.readState(), { attempts: 0, credit: 0 });
  assert.deepEqual(host.checks, []);
  assert.deepEqual(host.creditDecisions, []);
});

for (const [label, frame, code] of [
  ['binary frames', Buffer.from(wireRequest(submission)), 1003],
  ['malformed JSON', '{', 1007],
]) {
  it(`rejects ${label}`, { timeout: 5000 }, async (t) => {
    const host = await startHost(t);
    const socket = new WebSocket(host.url);
    await once(socket, 'open');
    const closed = once(socket, 'close');
    socket.send(frame);
    assert.equal((await closed)[0], code);
    assert.deepEqual(host.readState(), { attempts: 0, credit: 0 });
    assert.deepEqual(host.checks, []);
  });
}

it('syncs committed outcomes on the submit socket without rerunning decisions', { timeout: 5000 }, async (t) => {
  const host = await startHost(t);
  const socket = new WebSocket(host.url);
  await once(socket, 'open');
  const exchange = async (frame) => {
    const reply = once(socket, 'message');
    socket.send(frame);
    const [data] = await reply;
    return JSON.parse(data.toString());
  };
  const syncRequest = (params, method = 'study.sync') => JSON.stringify({
    version: 1, kind: 'request', method, requestId: 'sync', params,
  });
  const attempt = attemptSubmitResponseSchema.parse(await exchange(wireRequest(submission)));
  assert.equal(attempt.ok, true);
  for (const params of [{ checkpoint: null, learnerId: 'other' }, { cursor: 'not+base64url' }]) {
    const invalid = studySyncResponseSchema.parse(await exchange(syncRequest(params)));
    assert.equal(invalid.error.code, 'invalid_request');
    assert.equal(invalid.error.canRetry, false);
  }
  const reply = studySyncResponseSchema.parse(await exchange(syncRequest({ checkpoint: null })));
  assert.equal(reply.requestId, 'sync');
  assert.deepEqual(reply.result.attempts, [{ submission, outcome: attempt.result.outcome }]);
  assert.ok(reply.result.checkpoint);
  const readV2 = async (params) => studySyncV2ResponseSchema.parse(
    await exchange(syncRequest(params, 'study.sync.v2')),
  );
  assert.equal((await readV2({ checkpoint: null, learnerId: 'other' })).error.code, 'invalid_request');
  assert.equal((await readV2({ checkpoint: reply.result.checkpoint })).error.code, 'sync_reset_required');
  assert.deepEqual((await readV2({ checkpoint: null })).result.records,
    [{ kind: 'attempt', submission, outcome: attempt.result.outcome }]);
  assert.deepEqual(host.readState(), { attempts: 1, credit: 1 });
  assert.equal(host.checks.length, 1);
  assert.deepEqual(host.creditDecisions, [learnerId]);
});
