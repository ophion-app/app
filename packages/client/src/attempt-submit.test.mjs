import assert from 'node:assert/strict';
import { once } from 'node:events';
import { it } from 'node:test';
import { WebSocketServer } from 'ws';
import {
  connectLearningHost,
  LearningHostConnectionError,
} from '@ophion/client';
import { attemptSubmitRequestSchema } from '@ophion/protocol';

const submission = {
  attemptId: 'c65ccd2c-2bf2-4e51-9697-e12752c37424',
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
  answeredAt: '2026-01-02T03:04:05.000Z',
  answer: { kind: 'choice', choiceId: 'option-a' },
};
const otherSubmission = {
  ...submission,
  attemptId: '22f10909-c42b-4ab8-9d9a-b140baa949ce',
};
const passed = { status: 'passed', earnedCredit: true };
const failed = { status: 'failed' };

const createHost = async (test) => {
  const server = new WebSocketServer({
    host: '127.0.0.1', port: 0, path: '/learning',
  });
  const { promise: closed, resolve: onClosed } = Promise.withResolvers();
  test.after(() => {
    for (const socket of server.clients) socket.terminate();
    server.close(onClosed);
    return closed;
  });
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${server.address().port}`;
  const connect = async () => {
    const connected = once(server, 'connection');
    const client = await connectLearningHost(`${url}/learning`);
    const [socket] = await connected;
    return { client, socket };
  };
  return { connect, url };
};

const receive = async (socket) => {
  const [frame, isBinary] = await once(socket, 'message');
  assert.equal(isBinary, false);
  return attemptSubmitRequestSchema.parse(JSON.parse(frame.toString()));
};

const envelope = (request) => ({
  version: 1,
  kind: 'response',
  method: 'attempt.submit',
  requestId: request.requestId,
});

const result = (attemptId, outcome) => ({ attemptId, outcome });

const sendResult = (socket, request, responseResult) => {
  socket.send(JSON.stringify({
    ...envelope(request),
    ok: true,
    result: responseResult,
  }));
};

it('preserves host conflict as a non-retryable request failure', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const incoming = receive(socket);
  const reply = client.submitAttempt(submission);
  const request = await incoming;
  const error = {
    code: 'attempt_conflict',
    message: 'Attempt ID already in use',
    canRetry: false,
  };
  socket.send(JSON.stringify({ ...envelope(request), ok: false, error }));
  assert.deepEqual(await reply, { kind: 'request_failed', error });
});

it('reports connection loss without an outcome and resends only on caller request', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const incoming = receive(socket);
  const reply = client.submitAttempt(submission);
  const original = await incoming;
  const stored = result(original.params.attemptId, passed);
  socket.terminate();

  assert.deepEqual(await reply, { kind: 'disconnected' });
  assert.deepEqual(await client.submitAttempt(submission), { kind: 'offline' });

  const retry = await host.connect();
  const replayIncoming = receive(retry.socket);
  const replayReply = retry.client.submitAttempt(submission);
  const replay = await replayIncoming;
  assert.notEqual(replay.requestId, original.requestId);
  assert.deepEqual(replay.params, submission);
  assert.deepEqual(replay.params, original.params);
  sendResult(retry.socket, replay, stored);
  assert.deepEqual(await replayReply, { kind: 'result', result: stored });
});

it('rejects a matching request ID with another attempt ID without settling its neighbor', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const incoming = receive(socket);
  const reply = client.submitAttempt(submission);
  const request = await incoming;
  const neighborIncoming = receive(socket);
  const neighborReply = client.submitAttempt(otherSubmission);
  const neighbor = await neighborIncoming;
  const otherResult = result(otherSubmission.attemptId, failed);

  sendResult(socket, request, otherResult);
  sendResult(socket, neighbor, otherResult);
  assert.equal((await reply).kind, 'protocol_error');
  assert.deepEqual(await neighborReply, { kind: 'result', result: otherResult });
});

it('correlates concurrent requests when replies arrive in reverse order', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const firstIncoming = receive(socket);
  const firstReply = client.submitAttempt(submission);
  const first = await firstIncoming;
  const secondIncoming = receive(socket);
  const secondReply = client.submitAttempt(otherSubmission);
  const second = await secondIncoming;
  const firstResult = result(submission.attemptId, passed);
  const secondResult = result(otherSubmission.attemptId, { status: 'not_checked' });

  sendResult(socket, { requestId: 'unknown' }, firstResult);
  sendResult(socket, second, secondResult);
  sendResult(socket, second, result(otherSubmission.attemptId, failed));
  sendResult(socket, first, firstResult);
  assert.deepEqual(await secondReply, { kind: 'result', result: secondResult });
  assert.deepEqual(await firstReply, { kind: 'result', result: firstResult });
});

const invalidFrames = {
  binary: () => Buffer.from('{}'),
  'invalid JSON': () => '{',
  'invalid outcome': (request) => JSON.stringify({
    ...envelope(request),
    ok: true,
    result: result(submission.attemptId, { status: 'failed', earnedCredit: true }),
  }),
};

for (const [label, frame] of Object.entries(invalidFrames)) {
  it(`rejects ${label} without yielding an exercise outcome`, { timeout: 2000 }, async (test) => {
    const host = await createHost(test);
    const { client, socket } = await host.connect();
    const incoming = receive(socket);
    const reply = client.submitAttempt(submission);
    socket.send(frame(await incoming));
    assert.equal((await reply).kind, 'protocol_error');
    assert.deepEqual(await client.submitAttempt(submission), { kind: 'offline' });
  });
}

it('rejects an upgrade failure before returning a client', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  await assert.rejects(connectLearningHost(`${host.url}/wrong-path`),
    LearningHostConnectionError);
  const { client, socket } = await host.connect();
  const incoming = receive(socket);
  const reply = client.submitAttempt(submission);
  await incoming;
  const closed = once(socket, 'close');
  client.close();
  assert.deepEqual(await reply, { kind: 'disconnected' });
  await closed;
  assert.deepEqual(await client.submitAttempt(submission), { kind: 'offline' });
});
