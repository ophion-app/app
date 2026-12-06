import assert from 'node:assert/strict';
import { once } from 'node:events';
import { it } from 'node:test';
import { WebSocketServer } from 'ws';
import { connectLearningHost } from '@ophion/client';

const submission = {
  attemptId: 'c65ccd2c-2bf2-4e51-9697-e12752c37424',
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
  answeredAt: '2026-01-02T03:04:05.000Z',
  answer: { kind: 'choice', choiceId: 'option-a' },
};
const passed = { status: 'passed', earnedCredit: true };
const exposure = {
  kind: 'tutor_exposure',
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
};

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
  return { connect };
};

const receive = async (socket) => {
  const [frame, isBinary] = await once(socket, 'message');
  assert.equal(isBinary, false);
  return JSON.parse(frame.toString());
};

const syncEnvelope = (request) => ({
  version: 1,
  kind: 'response',
  requestId: request.requestId,
  method: request.method,
});

const submitEnvelope = (request) => ({
  version: 1,
  kind: 'response',
  requestId: request.requestId,
  method: 'attempt.submit',
});

const sendSync = (socket, request, result) => {
  socket.send(JSON.stringify({
    ...syncEnvelope(request), ok: true, result,
  }));
};

const syncErrorFrame = (request, message) => JSON.stringify({
  ...syncEnvelope(request),
  ok: false,
  error: { code: 'invalid_request', message, canRetry: false },
});

const padSyncErrorFrame = (request, sizeBytes) => {
  const base = Buffer.byteLength(syncErrorFrame(request, 'x'));
  return syncErrorFrame(request, 'x'.repeat(1 + sizeBytes - base));
};

const padUtf8SyncErrorFrame = (request, sizeBytes) => {
  const remaining = sizeBytes - Buffer.byteLength(syncErrorFrame(request, ''));
  const message = '💡'.repeat(Math.floor(remaining / 4)) + 'x'.repeat(remaining % 4);
  return syncErrorFrame(request, message);
};

const remainsPending = async (reply) => {
  const marker = Symbol('pending');
  const first = await Promise.race([
    reply,
    new Promise((resolve) => setTimeout(() => resolve(marker), 25)),
  ]);
  return first === marker;
};

it('correlates mixed concurrent responses and ignores other methods', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();

  const submitIncoming = receive(socket);
  const submitReply = client.submitAttempt(submission);
  const submitRequest = await submitIncoming;

  const syncIncoming = receive(socket);
  const syncReply = client.syncStudy({ checkpoint: null });
  const syncRequest = await syncIncoming;
  assert.equal(syncRequest.method, 'study.sync');
  assert.deepEqual(syncRequest.params, { checkpoint: null });

  const v2Incoming = receive(socket);
  const v2Reply = client.syncStudyV2({ checkpoint: null });
  const v2Request = await v2Incoming;
  assert.deepEqual(v2Request, {
    version: 1, kind: 'request', requestId: v2Request.requestId,
    method: 'study.sync.v2', params: { checkpoint: null },
  });

  const submitResult = {
    attemptId: submission.attemptId,
    outcome: passed,
  };
  const syncResult = {
    attempts: [{ submission, outcome: passed }],
    nextCursor: 'cursor-1',
  };

  const v2Result = { records: [exposure], nextCursor: 'v2-cursor-1' };

  sendSync(socket, { ...v2Request, method: 'study.sync' }, syncResult);
  sendSync(socket, { ...syncRequest, method: 'study.sync.v2' }, v2Result);
  assert.equal(await remainsPending(v2Reply), true);
  assert.equal(await remainsPending(syncReply), true);
  sendSync(socket, v2Request, v2Result);
  assert.deepEqual(await v2Reply, { kind: 'result', result: v2Result });

  sendSync(socket, { ...submitRequest, method: 'study.sync' }, syncResult);
  assert.equal(await remainsPending(submitReply), true);
  assert.equal(await remainsPending(syncReply), true);

  socket.send(JSON.stringify({
    ...submitEnvelope(syncRequest), ok: true, result: submitResult,
  }));
  assert.equal(await remainsPending(syncReply), true);

  sendSync(socket, syncRequest, syncResult);
  socket.send(JSON.stringify({
    ...submitEnvelope(submitRequest), ok: true, result: submitResult,
  }));
  assert.deepEqual(await syncReply, { kind: 'result', result: syncResult });
  assert.deepEqual(await submitReply, {
    kind: 'result', result: submitResult,
  });
});

it('preserves transport failure semantics for sync calls', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const incoming = receive(socket);
  const reply = client.syncStudy({ checkpoint: 'ck' });
  await incoming;
  socket.terminate();

  assert.deepEqual(await reply, { kind: 'disconnected' });
  assert.deepEqual(await client.syncStudy({ checkpoint: null }), {
    kind: 'offline',
  });
});

it('rejects malformed and oversize frames without a sync result', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();

  const malformedIncoming = receive(socket);
  const malformedReply = client.syncStudy({ cursor: 'page-2' });
  await malformedIncoming;
  socket.send('{');
  assert.equal((await malformedReply).kind, 'protocol_error');
  assert.deepEqual(await client.syncStudy({ checkpoint: null }), {
    kind: 'offline',
  });

  const next = await host.connect();
  const oversizeIncoming = receive(next.socket);
  const oversizeReply = next.client.syncStudy({ checkpoint: null });
  const oversizeRequest = await oversizeIncoming;
  const frame = padSyncErrorFrame(oversizeRequest, 65_537);
  assert.equal(Buffer.byteLength(frame), 65_537);
  next.socket.send(frame);
  assert.equal((await oversizeReply).kind, 'protocol_error');
  assert.deepEqual(await next.client.syncStudy({ checkpoint: null }), {
    kind: 'offline',
  });
});

it('accepts exactly 65536 UTF-8 bytes and keeps the socket usable', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const incoming = receive(socket);
  const reply = client.syncStudy({ checkpoint: null });
  const request = await incoming;
  const frame = padSyncErrorFrame(request, 65_536);
  assert.equal(Buffer.byteLength(frame), 65_536);
  const expected = JSON.parse(frame);

  socket.send(frame);
  assert.deepEqual(await reply, {
    kind: 'request_failed', error: expected.error,
  });

  const nextIncoming = receive(socket);
  const nextReply = client.syncStudy({ checkpoint: null });
  const nextRequest = await nextIncoming;
  const result = { attempts: [], checkpoint: 'checkpoint-2' };
  sendSync(socket, nextRequest, result);
  assert.deepEqual(await nextReply, { kind: 'result', result });
});

it('returns an intermediate and then a final page, one call at a time', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();

  const firstIncoming = receive(socket);
  const firstReply = client.syncStudy({ checkpoint: null });
  const firstRequest = await firstIncoming;
  const firstResult = {
    attempts: [{ submission, outcome: passed }],
    nextCursor: 'page-2',
  };
  sendSync(socket, firstRequest, firstResult);
  assert.deepEqual(await firstReply, {
    kind: 'result', result: firstResult,
  });

  const secondIncoming = receive(socket);
  const secondReply = client.syncStudy({ cursor: 'page-2' });
  const secondRequest = await secondIncoming;
  assert.deepEqual(secondRequest.params, { cursor: 'page-2' });
  const finalResult = { attempts: [], checkpoint: 'checkpoint-2' };
  sendSync(socket, secondRequest, finalResult);
  assert.deepEqual(await secondReply, {
    kind: 'result', result: finalResult,
  });
});

it('surfaces sync_reset_required as a non-retryable request failure', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const incoming = receive(socket);
  const reply = client.syncStudy({ cursor: 'stale' });
  const request = await incoming;
  const error = {
    code: 'sync_reset_required',
    message: 'Cursor is no longer valid',
    canRetry: false,
  };
  socket.send(JSON.stringify({ ...syncEnvelope(request), ok: false, error }));
  assert.deepEqual(await reply, { kind: 'request_failed', error });
});

it('bounds a silent sync call and ignores its late response', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const incoming = receive(socket);
  const reply = client.syncStudy({ cursor: 'page-2' }, { timeoutMs: 40 });
  const request = await incoming;
  assert.deepEqual(await reply, { kind: 'timeout' });

  const nextIncoming = receive(socket);
  const nextReply = client.syncStudy({ checkpoint: null });
  const nextRequest = await nextIncoming;
  sendSync(socket, request, {
    attempts: [{ submission, outcome: passed }],
    nextCursor: 'stale',
  });
  const finalResult = { attempts: [], checkpoint: 'checkpoint-2' };
  sendSync(socket, nextRequest, finalResult);
  assert.deepEqual(await nextReply, {
    kind: 'result', result: finalResult,
  });
});

it('validates v2 request and response shapes without interpreting v1 as v2', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  assert.deepEqual(await client.syncStudyV2({ checkpoint: null, cursor: 'x' }), {
    kind: 'invalid_params',
  });
  const incoming = receive(socket);
  const reply = client.syncStudyV2({ cursor: 'v2-page-2' });
  const request = await incoming;
  assert.deepEqual(request.params, { cursor: 'v2-page-2' });
  sendSync(socket, request, { attempts: [], checkpoint: 'v1-checkpoint' });
  assert.equal((await reply).kind, 'protocol_error');
  assert.deepEqual(await client.syncStudyV2({ checkpoint: null }), { kind: 'offline' });
});

it('shares the inclusive UTF-8 frame bound with v1', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  for (const sizeBytes of [65_536, 65_537]) {
    const incoming = receive(socket);
    const reply = client.syncStudyV2({ checkpoint: null });
    const request = await incoming;
    const frame = padUtf8SyncErrorFrame(request, sizeBytes);
    assert.equal(Buffer.byteLength(frame), sizeBytes);
    assert.ok(frame.length < 65_536);
    socket.send(frame);
    if (sizeBytes === 65_536) {
      assert.deepEqual(await reply, {
        kind: 'request_failed', error: JSON.parse(frame).error,
      });
    } else {
      assert.equal((await reply).kind, 'protocol_error');
    }
  }
});

it('does not repeat v2 pages or fall back on rejection or timeout', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect();
  const requests = [];
  socket.on('message', (frame) => requests.push(JSON.parse(frame.toString())));

  const firstIncoming = receive(socket);
  const firstReply = client.syncStudyV2({ checkpoint: null });
  const first = await firstIncoming;
  const firstResult = { records: [exposure], nextCursor: 'v2-page-2' };
  sendSync(socket, first, firstResult);
  assert.deepEqual(await firstReply, { kind: 'result', result: firstResult });

  const secondIncoming = receive(socket);
  const secondReply = client.syncStudyV2({ cursor: 'v2-page-2' });
  const second = await secondIncoming;
  const error = {
    code: 'invalid_request', message: 'Method not supported', canRetry: false,
  };
  socket.send(JSON.stringify({ ...syncEnvelope(second), ok: false, error }));
  assert.deepEqual(await secondReply, { kind: 'request_failed', error });

  const thirdIncoming = receive(socket);
  const thirdReply = client.syncStudyV2({ checkpoint: null }, { timeoutMs: 40 });
  const third = await thirdIncoming;
  assert.deepEqual(await thirdReply, { kind: 'timeout' });

  const lastIncoming = receive(socket);
  const lastReply = client.syncStudyV2({ checkpoint: 'v2-checkpoint' });
  const last = await lastIncoming;
  sendSync(socket, third, firstResult);
  const lastResult = {
    records: [{ kind: 'attempt', submission, outcome: passed }, exposure],
    checkpoint: 'v2-end',
  };
  sendSync(socket, last, lastResult);
  assert.deepEqual(await lastReply, { kind: 'result', result: lastResult });

  const closed = once(socket, 'close');
  client.close();
  await closed;
  assert.deepEqual(requests.map(({ method, params }) => [method, params]), [
    ['study.sync.v2', { checkpoint: null }],
    ['study.sync.v2', { cursor: 'v2-page-2' }],
    ['study.sync.v2', { checkpoint: null }],
    ['study.sync.v2', { checkpoint: 'v2-checkpoint' }],
  ]);
});
