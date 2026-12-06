import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { connectPairedLearningHost } from '@ophion/client';
import { attemptSubmitResponseSchema } from '@ophion/protocol';
import { startLearningHost } from '@ophion/server/learning-host';
import { WebSocket } from 'ws';

const exchange = async (socket, frame) => {
  const reply = once(socket, 'message');
  socket.send(JSON.stringify(frame));
  const [data] = await reply;
  return JSON.parse(data.toString());
};

const connect = async (t, host, path) => {
  const socket = new WebSocket(`ws://127.0.0.1:${host.address.port}${path}`);
  t.after(() => socket.terminate());
  await once(socket, 'open');
  return socket;
};

const bind = async (t, host, learnerId) => {
  const { secret } = host.createPairingOffer(learnerId);
  const socket = await connect(t, host, '/pair');
  const closed = once(socket, 'close');
  const device = await exchange(socket, { type: 'pair.redeem', secret });
  assert.equal(device.type, 'pair.redeemed');
  const [code] = await closed;
  assert.equal(code, 1000);
  return device;
};

const authenticate = async (t, host, { credential, identity }) => {
  const socket = await connect(t, host, '/study');
  assert.deepEqual(
    await exchange(socket, { type: 'study.authenticate', credential }),
    { type: 'study.authenticated', identity },
  );
  return socket;
};

const request = (socket, method, params) => exchange(socket, {
  version: 1, kind: 'request', requestId: randomUUID(), method, params,
});

const submit = async (socket, submission) => {
  const frame = await request(socket, 'attempt.submit', submission);
  const response = attemptSubmitResponseSchema.parse(frame);
  assert.equal(response.ok, true);
  assert.equal(response.result.attemptId, submission.attemptId);
  return response.result.outcome;
};

const cases = [
  {
    courseId: 'test-course', exerciseId: 'library-hours',
    correctChoiceId: 'official-notice', wrongChoiceId: 'old-flyer',
  },
  {
    courseId: 'sql-null-sample', exerciseId: 'open-loans',
    correctChoiceId: 'is-null', wrongChoiceId: 'equals-null',
  },
];

const checkCourse = async (t, {
  courseId, exerciseId, correctChoiceId, wrongChoiceId,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ophion-learning-host-'));
  const options = {
    authPath: join(dir, 'auth.sqlite'),
    attemptPath: join(dir, 'study.sqlite'),
  };
  let host;
  t.after(async () => {
    try {
      await host?.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  host = await startLearningHost(options);
  const first = await bind(t, host, 'learner');
  const second = await bind(t, host, 'learner');
  assert.notEqual(first.deviceId, second.deviceId);
  assert.notEqual(first.credential, second.credential);
  assert.deepEqual(first.identity, second.identity);
  const writer = await authenticate(t, host, first);

  const correct = {
    attemptId: randomUUID(),
    courseId,
    courseRevision: '1',
    exerciseId,
    answeredAt: '2026-01-02T03:04:05.000Z',
    answer: { kind: 'choice', choiceId: correctChoiceId },
  };
  const forged = attemptSubmitResponseSchema.parse(await request(
    writer, 'attempt.submit', {
      ...correct, attemptId: randomUUID(), assistance: 'independent',
    },
  ));
  assert.equal(forged.ok, false);
  assert.equal(forged.error.code, 'invalid_request');

  const examples = [
    [{ ...correct, attemptId: randomUUID(), courseRevision: '2' },
      { status: 'not_checked' }],
    [{ ...correct, attemptId: randomUUID(), courseId: 'other-course' },
      { status: 'not_checked' }],
    [{ ...correct, attemptId: randomUUID(), answer: {
      kind: 'choice', choiceId: wrongChoiceId,
    } }, { status: 'failed' }],
    [correct, { status: 'passed', earnedCredit: true }],
  ];
  for (const [submission, outcome] of examples) {
    assert.deepEqual(await submit(writer, submission), outcome);
  }

  // Both stores survive a restart and the same attempt stays idempotent.
  await Promise.all([host.close(), host.close()]);
  host = await startLearningHost(options);
  const reader = await connectPairedLearningHost(
    `ws://127.0.0.1:${host.address.port}`, second,
  );
  t.after(() => reader.close());

  const sync = await reader.syncStudy({ checkpoint: null });
  assert.equal(sync.kind, 'result');
  assert.ok(sync.result.checkpoint);
  assert.deepEqual(sync.result.attempts, examples.map(([submission, outcome]) => ({
    submission, outcome,
  })));
  const v2 = await reader.syncStudyV2({ checkpoint: null });
  assert.equal(v2.kind, 'result');
  assert.deepEqual(v2.result.records, examples.map(([submission, outcome]) => ({
    kind: 'attempt', submission, outcome,
  })));
  assert.deepEqual(await reader.syncStudyV2({ checkpoint: v2.result.checkpoint }), {
    kind: 'result', result: { records: [], checkpoint: v2.result.checkpoint },
  });

  assert.deepEqual(await reader.submitAttempt(correct), {
    kind: 'result',
    result: { attemptId: correct.attemptId, outcome: examples.at(-1)[1] },
  });
  assert.deepEqual(await reader.syncStudy({ checkpoint: sync.result.checkpoint }), {
    kind: 'result',
    result: { attempts: [], checkpoint: sync.result.checkpoint },
  });
};

for (const example of cases) {
  it(`${example.courseId}@1 grades exact choices and syncs one credit to a second SDK`, {
    timeout: 5000,
  }, (t) => checkCourse(t, example));
}
