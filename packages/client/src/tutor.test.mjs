import assert from 'node:assert/strict';
import { once } from 'node:events';
import { it } from 'node:test';
import { WebSocketServer } from 'ws';
import {
  connectLearningHost,
  connectPairedLearningHost,
  createTutorPreview,
  reduceTutorPreview,
} from '@ophion/client';

const association = {
  credential: `od1_${'a'.repeat(43)}`,
  identity: {
    hostId: '4a6ba49e-1e4d-40c6-9802-2e642ece0c44',
    learnerScope: '27113cd1-f91d-4c50-8866-402ba32ea13e',
  },
};
const anchor = {
  attemptId: 'c65ccd2c-2bf2-4e51-9697-e12752c37424',
  courseId: 'course', courseRevision: 'revision', exerciseId: 'exercise',
};
const model = {
  providerId: 'local-provider', modelId: 'exact-model', providerKind: 'local',
  providerLabel: 'Local', modelLabel: 'Test model', cost: { kind: 'unknown' },
};
const start = {
  anchor,
  operationId: '02465f0b-233c-4901-af91-d9d2c17fe2eb',
  consent: {
    approved: true, disclosure: 'failed_attempt',
    providerId: model.providerId, modelId: model.modelId,
  },
};
const clarify = {
  anchor, text: ' Why? ',
  operationId: '91e04e03-08a1-41c5-86fa-adaa0199fd8b',
  consent: { ...start.consent, disclosure: 'clarification_with_prior_context' },
};
const key = {
  attemptId: anchor.attemptId, operationId: start.operationId, turn: 'initial',
};
const pending = {
  anchor, model, clarification: null,
  initial: { status: 'pending', operationId: start.operationId },
};
const completed = {
  ...pending, initial: { ...pending.initial, status: 'completed', text: 'full answer' },
};
const delta = (seq, text, identity = key) => ({
  version: 1, kind: 'event', event: 'tutor.delta', ...identity, seq, text,
});
const settled = { version: 1, kind: 'event', event: 'tutor.settled', ...key };
const syncResult = { attempts: [], checkpoint: 'checkpoint' };

const createHost = async (test) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  test.after(() => {
    for (const socket of server.clients) socket.terminate();
    return new Promise((resolve) => server.close(resolve));
  });
  const frames = [];
  server.on('connection', (socket, request) => {
    socket.on('message', (frame) => {
      const message = JSON.parse(frame.toString());
      frames.push(message);
      if (message.type !== 'study.authenticate') return;
      assert.equal(request.url, '/study');
      assert.equal(message.credential, association.credential);
      send(socket, { type: 'study.authenticated', identity: association.identity });
    });
  });
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${server.address().port}`;
  return {
    frames,
    async connect(paired = true) {
      const connected = once(server, 'connection');
      const client = paired
        ? await connectPairedLearningHost(url, association)
        : await connectLearningHost(url);
      const [socket] = await connected;
      return { client, socket };
    },
  };
};

const receive = async (socket) => {
  const [frame, binary] = await once(socket, 'message');
  assert.equal(binary, false);
  return JSON.parse(frame.toString());
};
const send = (socket, frame) => socket.send(JSON.stringify(frame));
const response = (request, method = request.method) => ({
  version: 1, kind: 'response', requestId: request.requestId, method,
});
const reply = (socket, request, result, method) => {
  send(socket, { ...response(request, method), ok: true, result });
};

it('multiplexes authenticated study and tutor, delivering pre-ACK events', { timeout: 2000 }, async (test) => {
  const { client, socket } = await (await createHost(test)).connect();
  let preview = createTutorPreview(key);
  let deliveries = 0;
  const unsubscribe = client.subscribeTutorEvents((event) => {
    deliveries += 1;
    preview = reduceTutorPreview(preview, event);
  });
  const firstPreview = Promise.withResolvers();
  const stopObserving = client.subscribeTutorEvents((event) => {
    if (event.attemptId === key.attemptId &&
      event.operationId === key.operationId && event.turn === key.turn) {
      firstPreview.resolve(preview);
    }
  });
  const submission = {
    ...anchor, answeredAt: '2026-01-02T03:04:05.000Z',
    answer: { kind: 'choice', choiceId: 'a' },
  };
  const submitIncoming = receive(socket);
  const submitReply = client.submitAttempt(submission);
  const submitRequest = await submitIncoming;
  const syncIncoming = receive(socket);
  const syncReply = client.syncStudy({ checkpoint: null });
  const syncRequest = await syncIncoming;
  const modelsIncoming = receive(socket);
  const modelsReply = client.tutorModels({});
  const modelsRequest = await modelsIncoming;
  assert.equal(modelsRequest.method, 'tutor.models');
  reply(socket, modelsRequest, { models: [model] });
  const listed = (await modelsReply).result.models[0];
  assert.deepEqual(listed, model);

  const startIncoming = receive(socket);
  const startReply = client.tutorStart(start);
  const startRequest = await startIncoming;
  assert.equal(startRequest.method, 'tutor.start');
  assert.deepEqual(startRequest.params, start);

  const unrelated = [
    { ...key, operationId: clarify.operationId },
    { ...key, attemptId: clarify.operationId },
    { ...key, turn: 'clarification' },
  ];
  for (const identity of unrelated) send(socket, delta(1, 'wrong', identity));
  send(socket, delta(1, 'pre-ACK'));
  assert.equal((await firstPreview.promise).text, 'pre-ACK');
  stopObserving();

  // Matching requestId without matching method must not complete the call.
  reply(socket, startRequest, { dialogue: null }, 'tutor.get');
  reply(socket, syncRequest, { models: [] }, 'tutor.models');
  send(socket, delta(1, 'duplicate'));
  reply(socket, startRequest, { dialogue: pending });
  reply(socket, syncRequest, syncResult);
  const submitResult = { attemptId: anchor.attemptId, outcome: { status: 'failed' } };
  reply(socket, submitRequest, submitResult);
  assert.deepEqual(await startReply, { kind: 'result', result: { dialogue: pending } });
  assert.deepEqual(await syncReply, { kind: 'result', result: syncResult });
  assert.deepEqual(await submitReply, { kind: 'result', result: submitResult });
  assert.equal(preview.text, 'pre-ACK');

  const gap = Promise.withResolvers();
  const stopGap = client.subscribeTutorEvents((event) => {
    if (event.seq === 3) gap.resolve(preview);
  });
  send(socket, delta(3, 'gap'));
  assert.deepEqual(await gap.promise, {
    ...key, status: 'gap', seq: 1, text: '',
  });
  stopGap();

  const getIncoming = receive(socket);
  const getReply = client.tutorGet({ anchor });
  const getRequest = await getIncoming;
  assert.equal(getRequest.method, 'tutor.get');
  send(socket, delta(2, 'missing'));
  send(socket, settled);
  send(socket, delta(4, 'late'));
  reply(socket, getRequest, { dialogue: completed });
  assert.deepEqual(await getReply, { kind: 'result', result: { dialogue: completed } });
  assert.deepEqual(preview, { ...key, status: 'settled', seq: 1, text: '' });

  unsubscribe();
  const before = deliveries;
  const nextIncoming = receive(socket);
  const nextReply = client.syncStudy({ checkpoint: null });
  const nextRequest = await nextIncoming;
  send(socket, delta(1, 'ignored'));
  reply(socket, nextRequest, syncResult);
  assert.deepEqual(await nextReply, { kind: 'result', result: syncResult });
  assert.equal(deliveries, before);
});

it('recovers a timed-out start and disconnected clarify via get, without sending model work again', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const first = await host.connect();
  assert.deepEqual(await first.client.tutorStart({ ...start, operationId: undefined }), {
    kind: 'invalid_params',
  });
  assert.deepEqual(await first.client.tutorStart({ ...start, consent: undefined }), {
    kind: 'invalid_params',
  });

  const startIncoming = receive(first.socket);
  const startReply = first.client.tutorStart(start, { timeoutMs: 40 });
  const startRequest = await startIncoming;
  assert.deepEqual(await startReply, { kind: 'timeout' });
  const getIncoming = receive(first.socket);
  const getReply = first.client.tutorGet({ anchor });
  const getRequest = await getIncoming;
  reply(first.socket, startRequest, { dialogue: pending });
  reply(first.socket, getRequest, { dialogue: completed });
  assert.deepEqual(await getReply, { kind: 'result', result: { dialogue: completed } });

  const clarifyKey = { ...key, operationId: clarify.operationId, turn: 'clarification' };
  let oldEvents = 0;
  first.client.subscribeTutorEvents(() => { oldEvents += 1; });
  const clarifyIncoming = receive(first.socket);
  const clarifyReply = first.client.tutorClarify(clarify);
  const clarifyRequest = await clarifyIncoming;
  assert.deepEqual(clarifyRequest.params, clarify);
  first.socket.terminate();
  assert.deepEqual(await clarifyReply, { kind: 'disconnected' });
  assert.deepEqual(await first.client.tutorGet({ anchor }), { kind: 'offline' });

  const second = await host.connect();
  const reconnectIncoming = receive(second.socket);
  const reconnectReply = second.client.tutorGet({ anchor });
  const reconnectRequest = await reconnectIncoming;
  const dialogue = {
    ...completed,
    clarification: {
      text: clarify.text,
      turn: { operationId: clarify.operationId, status: 'completed', text: 'second answer' },
    },
  };
  send(second.socket, { ...settled, ...clarifyKey });
  reply(second.socket, reconnectRequest, { dialogue });
  assert.deepEqual(await reconnectReply, { kind: 'result', result: { dialogue } });
  assert.equal(oldEvents, 0);
  assert.deepEqual(host.frames.filter(({ method }) => method).map(({ method }) => method), [
    'tutor.start', 'tutor.get', 'tutor.clarify', 'tutor.get',
  ]);
});

it('preserves host errors and rejects mismatched snapshots without failing unrelated work', { timeout: 2000 }, async (test) => {
  const { client, socket } = await (await createHost(test)).connect();
  const startIncoming = receive(socket);
  const startReply = client.tutorStart(start);
  const startRequest = await startIncoming;
  const error = { code: 'model_unavailable', message: 'Unavailable', canRetry: false };
  send(socket, { ...response(startRequest), ok: false, error });
  assert.deepEqual(await startReply, { kind: 'request_failed', error });

  const syncIncoming = receive(socket);
  const syncReply = client.syncStudy({ checkpoint: null });
  const syncRequest = await syncIncoming;
  for (const dialogue of [
    { ...pending, anchor: { ...anchor, courseRevision: 'wrong' } },
    { ...pending, model: { ...model, modelId: 'different-model' } },
    { ...pending, initial: { ...pending.initial, operationId: clarify.operationId } },
  ]) {
    const incoming = receive(socket);
    const result = client.tutorStart(start);
    reply(socket, await incoming, { dialogue });
    assert.equal((await result).kind, 'protocol_error');
  }
  const clarifyIncoming = receive(socket);
  const clarifyReply = client.tutorClarify(clarify);
  reply(socket, await clarifyIncoming, {
    dialogue: {
      ...completed,
      clarification: {
        text: clarify.text.trim(),
        turn: { operationId: clarify.operationId, status: 'pending' },
      },
    },
  });
  assert.equal((await clarifyReply).kind, 'protocol_error');
  reply(socket, syncRequest, syncResult);
  assert.deepEqual(await syncReply, { kind: 'result', result: syncResult });
});

const invalidEvents = [
  ['malformed', () => JSON.stringify(delta(0, 'bad sequence'))],
  ['oversize', () => {
    const event = JSON.stringify(delta(1, '😀'));
    const padding = ' '.repeat(65_537 - Buffer.byteLength(event));
    assert.ok((event + padding).length <= 65_536);
    return event + padding;
  }],
];
for (const [label, frame] of invalidEvents) {
  it(`rejects ${label} tutor events instead of delivering them`, { timeout: 2000 }, async (test) => {
    const { client, socket } = await (await createHost(test)).connect();
    const events = [];
    client.subscribeTutorEvents((event) => events.push(event));
    const incoming = receive(socket);
    const result = client.tutorGet({ anchor });
    await incoming;
    socket.send(frame());
    assert.equal((await result).kind, 'protocol_error');
    assert.deepEqual(events, []);
    assert.deepEqual(await client.tutorGet({ anchor }), { kind: 'offline' });
  });
}

it('clears event subscriptions immediately when a subscriber closes the client', { timeout: 2000 }, async (test) => {
  const { client, socket } = await (await createHost(test)).connect();
  let first = 0;
  let second = 0;
  client.subscribeTutorEvents(() => {
    first += 1;
    client.close();
  });
  client.subscribeTutorEvents(() => { second += 1; });
  const incoming = receive(socket);
  const result = client.tutorGet({ anchor });
  await incoming;
  send(socket, delta(1, 'one'));
  send(socket, delta(2, 'two'));
  assert.deepEqual(await result, { kind: 'disconnected' });
  assert.equal(first, 1);
  assert.equal(second, 0);
});

it('does not send tutor requests through an unauthenticated connection', { timeout: 2000 }, async (test) => {
  const host = await createHost(test);
  const { client, socket } = await host.connect(false);
  assert.deepEqual(await client.tutorModels({}), { kind: 'offline' });
  assert.deepEqual(await client.tutorStart(start), { kind: 'offline' });
  const incoming = receive(socket);
  const result = client.syncStudy({ checkpoint: null });
  reply(socket, await incoming, syncResult);
  assert.deepEqual(await result, { kind: 'result', result: syncResult });
  assert.deepEqual(host.frames.map(({ method }) => method), ['study.sync']);
});
