import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { connectPairedLearningHost } from '@ophion/client';
import {
  attemptSubmitResponseSchema, tutorClarifyResponseSchema, tutorEventSchema,
  studySyncResponseSchema, studySyncV2ResponseSchema,
  tutorGetResponseSchema, tutorModelsResponseSchema, tutorStartResponseSchema,
} from '@ophion/protocol';
import { startLearningHost } from '@ophion/server/learning-host';
import { WebSocket } from 'ws';

const schemas = {
  'attempt.submit': attemptSubmitResponseSchema,
  'study.sync': studySyncResponseSchema,
  'study.sync.v2': studySyncV2ResponseSchema,
  'tutor.clarify': tutorClarifyResponseSchema,
  'tutor.get': tutorGetResponseSchema,
  'tutor.models': tutorModelsResponseSchema,
  'tutor.start': tutorStartResponseSchema,
};

const receive = (socket, match) => new Promise((resolve, reject) => {
  const onClose = () => {
    socket.off('message', onMessage);
    reject(new Error('Socket closed before expected frame'));
  };
  const onMessage = (data) => {
    const frame = JSON.parse(data.toString());
    if (!match(frame)) return;
    socket.off('message', onMessage);
    socket.off('close', onClose);
    resolve(frame);
  };
  socket.on('message', onMessage);
  socket.once('close', onClose);
});

const connect = async (t, port, path, frame, reply) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const result = receive(socket, ({ type }) => type === reply);
  socket.send(JSON.stringify(frame));
  return { socket, result: await result };
};

const bind = async (t, host, learnerId) => {
  const { secret } = host.createPairingOffer(learnerId);
  const { result } = await connect(t, host.address.port, '/pair', {
    type: 'pair.redeem', secret,
  }, 'pair.redeemed');
  return result.credential;
};

const authenticate = async (t, port, credential) => {
  const { socket } = await connect(t, port, '/study', {
    type: 'study.authenticate', credential,
  }, 'study.authenticated');
  return socket;
};

const send = (socket, method, params, requestId = randomUUID()) => {
  socket.send(JSON.stringify({ version: 1, kind: 'request', method, requestId, params }));
};

const request = async (socket, method, params) => {
  const requestId = randomUUID();
  const reply = receive(socket, (frame) => frame.requestId === requestId);
  send(socket, method, params, requestId);
  return schemas[method].parse(await reply);
};

const result = async (...args) => {
  const response = await request(...args);
  assert.equal(response.ok, true, JSON.stringify(response));
  return response.result;
};

const errorCode = async (...args) => {
  const response = await request(...args);
  assert.equal(response.ok, false, JSON.stringify(response));
  return response.error.code;
};

const optionsFor = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ophion-tutor-host-'));
  return { dir, authPath: join(dir, 'auth.sqlite'), attemptPath: join(dir, 'study.sqlite') };
};

const selection = (exerciseId = 'open-loans') => ({
  attemptId: randomUUID(), courseId: 'sql-null-sample', courseRevision: '1', exerciseId,
});

const exposure = ({ courseId, courseRevision, exerciseId }) => ({
  kind: 'tutor_exposure', courseId, courseRevision, exerciseId,
});

const sequence = (path) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare('SELECT last_seq FROM study_sync_history').get().last_seq;
  } finally {
    db.close();
  }
};
const submit = async (socket, anchor, choiceId) => (await result(socket, 'attempt.submit', {
  ...anchor, answeredAt: '2024-01-02T03:04:05.000Z', answer: { kind: 'choice', choiceId },
})).outcome;

const providerId = 'test-local';
const modelId = 'one';
const descriptor = {
  providerId, modelId, label: 'One', locality: 'local',
  cost: { kind: 'no-provider-charge', asOf: 'PRIVATE' },
  endpoint: 'PRIVATE', digest: 'PRIVATE',
};
const start = (anchor) => ({
  operationId: randomUUID(), anchor,
  consent: { approved: true, disclosure: 'failed_attempt', providerId, modelId },
});
const clarification = (anchor) => ({
  operationId: randomUUID(), anchor, text: ' Why does equality produce UNKNOWN? ',
  consent: { approved: true, disclosure: 'clarification_with_prior_context', providerId, modelId },
});
const settled = async (socket, operationId) => tutorEventSchema.parse(await receive(
  socket, (frame) => frame.event === 'tutor.settled' && frame.operationId === operationId,
));

it('reserves once across discovery races, lost ACK and reconnect; only same learner sees events', {
  timeout: 5000,
}, async (t) => {
  const { dir, ...options } = optionsFor(t);
  let host;
  t.after(async () => {
    await host?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const discovery = Promise.withResolvers();
  const discovering = Promise.withResolvers();
  const generating = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let discoveries = 0;
  const dispatched = [];
  const tutor = {
    async listModels() {
      if (++discoveries === 2) discovering.resolve();
      await discovery.promise;
      return [descriptor];
    },
    async *stream(input) {
      dispatched.push(input);
      generating.resolve();
      await finish.promise;
      yield { type: 'text', delta: 'Equality with NULL is UNKNOWN, not TRUE.' };
      yield { type: 'done', reason: 'stop' };
    },
  };
  host = await startLearningHost({ ...options, tutor });
  const credential = await bind(t, host, 'first');
  const writer = await authenticate(t, host.address.port, credential);
  const { secret } = host.createPairingOffer('first');
  const { result: peerDevice } = await connect(t, host.address.port, '/pair', {
    type: 'pair.redeem', secret,
  }, 'pair.redeemed');
  const peer = await authenticate(t, host.address.port, peerDevice.credential);
  const outsider = await authenticate(t, host.address.port, await bind(t, host, 'second'));
  const foreignEvents = [];
  outsider.on('message', (data) => {
    const frame = JSON.parse(data.toString());
    if (frame.kind === 'event') foreignEvents.push(frame);
  });
  const anchor = selection();
  const pass = selection();
  assert.deepEqual(await submit(writer, anchor, 'equals-null'), { status: 'failed' });
  const operation = start(anchor);
  assert.equal(await errorCode(outsider, 'tutor.start', operation), 'attempt_not_found');
  assert.equal(await errorCode(writer, 'tutor.start', {
    ...operation, anchor: { ...anchor, courseRevision: '2' },
  }), 'attempt_not_found');
  send(writer, 'tutor.start', operation); // This device never reads the ACK.
  const pending = result(peer, 'tutor.start', operation);
  await discovering.promise;
  writer.terminate();
  // Discovery is outside the writer transaction. The pass that wins this order keeps credit.
  assert.deepEqual(await submit(peer, pass, 'is-null'), { status: 'passed', earnedCredit: true });
  const v1 = await result(peer, 'study.sync', { checkpoint: null });
  const sdk = await connectPairedLearningHost(`ws://127.0.0.1:${host.address.port}`, peerDevice);
  t.after(() => sdk.close());
  const before = await sdk.syncStudyV2({ checkpoint: null });
  assert.equal(before.kind, 'result');
  assert.deepEqual(before.result.records.map((record) => record.kind), ['attempt', 'attempt']);
  const beforeReservation = sequence(options.attemptPath);
  discovery.resolve();
  assert.deepEqual((await pending).dialogue.initial, {
    status: 'pending', operationId: operation.operationId,
  });
  await generating.promise;
  const exposurePage = await sdk.syncStudyV2({ checkpoint: before.result.checkpoint });
  assert.equal(exposurePage.kind, 'result');
  const after = exposurePage.result;
  assert.deepEqual(after.records, [exposure(anchor)]);
  assert.equal(sequence(options.attemptPath), beforeReservation + 1);
  assert.deepEqual(await result(peer, 'study.sync', { checkpoint: v1.checkpoint }), {
    attempts: [], checkpoint: v1.checkpoint,
  });
  assert.deepEqual((await result(outsider, 'study.sync.v2', { checkpoint: null })).records, []);

  await assert.rejects(startLearningHost({
    ...options, authPath: join(dir, 'other-auth.sqlite'), tutor,
  }), /already has a tutor host/);
  const reconnect = await authenticate(t, host.address.port, credential);
  const reordered = { consent: operation.consent, anchor, operationId: operation.operationId };
  const replay = await result(reconnect, 'tutor.start', reordered);
  assert.equal(replay.dialogue.initial.status, 'pending');
  assert.equal(await errorCode(reconnect, 'tutor.start', {
    ...operation, consent: { ...operation.consent, modelId: 'changed' },
  }), 'tutor_conflict');
  assert.equal(await errorCode(reconnect, 'tutor.start', start(anchor)), 'tutor_conflict');
  assert.equal(discoveries, 2);
  assert.equal(dispatched.length, 1);
  assert.equal((await result(outsider, 'tutor.get', { anchor })).dialogue, null);
  assert.equal((await result(peer, 'tutor.get', {
    anchor: { ...anchor, exerciseId: 'known-depths' },
  })).dialogue, null);
  assert.deepEqual(await result(peer, 'study.sync.v2', { checkpoint: after.checkpoint }), {
    records: [], checkpoint: after.checkpoint,
  });
  assert.equal(sequence(options.attemptPath), beforeReservation + 1);

  assert.deepEqual(await submit(reconnect, pass, 'is-null'), { status: 'passed', earnedCredit: true });
  assert.deepEqual(await submit(reconnect, selection(), 'is-null'), { status: 'passed', earnedCredit: false });
  assert.deepEqual(await submit(reconnect, selection('known-depths'), 'is-not-null'), {
    status: 'passed', earnedCredit: true,
  });
  assert.deepEqual(await submit(outsider, selection(), 'is-null'), { status: 'passed', earnedCredit: true });

  const delta = receive(peer, (frame) => frame.event === 'tutor.delta');
  const hint = settled(reconnect, operation.operationId);
  finish.resolve();
  assert.deepEqual(tutorEventSchema.parse(await delta), {
    version: 1, kind: 'event', event: 'tutor.delta', attemptId: anchor.attemptId,
    operationId: operation.operationId, turn: 'initial', seq: 1,
    text: 'Equality with NULL is UNKNOWN, not TRUE.',
  });
  assert.equal((await hint).turn, 'initial');
  const completed = await result(reconnect, 'tutor.get', { anchor });
  assert.equal(completed.dialogue.initial.status, 'completed');
  assert.deepEqual(await result(peer, 'tutor.start', operation), completed);
  await result(outsider, 'tutor.get', { anchor }); // Flush frames preceding this reply.
  assert.deepEqual(foreignEvents, []);
  assert.equal(dispatched.length, 1);
  assert.equal(discoveries, 2);
});

it('maps only public model fields and sends exact context only with per-send consent', {
  timeout: 5000,
}, async (t) => {
  const { dir, ...options } = optionsFor(t);
  const dispatched = [];
  const tutor = {
    listModels: async () => [descriptor, {
      ...descriptor, modelId: 'paid', locality: 'external', label: 'P'.repeat(90),
      cost: { kind: 'metered', currency: 'USD', inputPerMillion: 1,
        outputPerMillion: 2, asOf: 'PRIVATE' },
    }, { ...descriptor, modelId: 'unknown', cost: { kind: 'unknown', raw: 'PRIVATE' } },
    { ...descriptor, modelId: 'invalid-paid', cost: { kind: 'metered',
      currency: 'usd', inputPerMillion: 1, outputPerMillion: 2, asOf: 'PRIVATE' } },
    { ...descriptor, modelId: 'unsupported', cost: { kind: 'other', raw: 'PRIVATE' } }],
    async *stream(input) {
      dispatched.push(input);
      yield { type: 'text', delta: dispatched.length === 1
        ? 'What did you expect equality to do? Try a missing shelf label.'
        : 'A missing value makes the comparison UNKNOWN.' };
      yield { type: 'done', reason: 'stop' };
    },
  };
  const host = await startLearningHost({ ...options, tutor, tutorProviderLabel: 'Trusted host' });
  t.after(async () => {
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const socket = await authenticate(t, host.address.port, await bind(t, host, 'student'));
  const models = await result(socket, 'tutor.models', {});
  const firstModel = { providerId, modelId, modelLabel: 'One', providerLabel: 'Trusted host',
    providerKind: 'local', cost: { kind: 'free' } };
  assert.deepEqual(models.models, [firstModel, {
    ...firstModel, modelId: 'paid', modelLabel: 'P'.repeat(80), providerKind: 'external',
    cost: { kind: 'paid' },
  }, { ...firstModel, modelId: 'unknown', cost: { kind: 'unknown' } },
  { ...firstModel, modelId: 'invalid-paid', cost: { kind: 'unknown' } },
  { ...firstModel, modelId: 'unsupported', cost: { kind: 'unknown' } }]);

  const passed = selection();
  assert.equal((await submit(socket, passed, 'is-null')).earnedCredit, true);
  assert.equal(await errorCode(socket, 'tutor.start', start(passed)), 'attempt_not_failed');
  const anchor = selection();
  await submit(socket, anchor, 'equals-null');
  const initial = start(anchor);
  assert.equal(await errorCode(socket, 'tutor.start', {
    ...initial, consent: { ...initial.consent, approved: false },
  }), 'invalid_request');
  assert.equal(await errorCode(socket, 'tutor.start', { ...initial, prompt: 'custom' }), 'invalid_request');
  assert.equal(dispatched.length, 0);
  const firstSettled = settled(socket, initial.operationId);
  await result(socket, 'tutor.start', initial);
  await firstSettled;
  const first = (await result(socket, 'tutor.get', { anchor })).dialogue;
  assert.equal(first.initial.status, 'completed');
  assert.equal(first.initial.text, 'What did you expect equality to do? Try a missing shelf label.');
  assert.deepEqual(dispatched[0].messages.map(({ role }) => role), ['system', 'user']);
  assert.deepEqual(JSON.parse(dispatched[0].messages[1].text), {
    problem: 'Which WHERE condition finds tools that have not been returned?',
    selectedAnswer: 'returned_at = NULL', checkedResult: 'failed',
  });
  const providerRequest = JSON.stringify(dispatched[0]);
  assert.doesNotMatch(providerRequest, /PRIVATE|depth_m|known-depths|student|expectedAnswer/);
  assert.doesNotMatch(providerRequest, /returned_at IS NULL/);
  assert.match(dispatched[0].messages[0].text, /not another course exercise/);

  const beforeClarification = await result(socket, 'study.sync.v2', { checkpoint: null });
  const seqBeforeClarification = sequence(options.attemptPath);
  const next = clarification(anchor);
  assert.equal(await errorCode(socket, 'tutor.clarify', { ...next, consent: initial.consent }), 'invalid_request');
  assert.equal(await errorCode(socket, 'tutor.clarify', {
    ...next, consent: { ...next.consent, modelId: 'paid' },
  }), 'turn_unavailable');
  assert.equal(dispatched.length, 1);
  const secondSettled = settled(socket, next.operationId);
  await result(socket, 'tutor.clarify', next);
  assert.equal((await secondSettled).turn, 'clarification');
  assert.deepEqual(dispatched[1].messages, [
    ...dispatched[0].messages, { role: 'assistant', text: first.initial.text },
    { role: 'user', text: next.text },
  ]);
  const final = await result(socket, 'tutor.get', { anchor });
  assert.deepEqual(final.dialogue.clarification, { text: next.text, turn: {
    operationId: next.operationId, status: 'completed',
    text: 'A missing value makes the comparison UNKNOWN.',
  } });
  assert.deepEqual(await result(socket, 'tutor.clarify', next), final);
  assert.deepEqual(await result(socket, 'tutor.start', initial), final);
  assert.equal(await errorCode(socket, 'tutor.clarify', { ...next, text: next.text.trim() }), 'tutor_conflict');
  assert.equal(await errorCode(socket, 'tutor.clarify', clarification(anchor)), 'turn_unavailable');
  assert.equal(dispatched.length, 2);
  assert.deepEqual(await result(socket, 'study.sync.v2', { checkpoint: beforeClarification.checkpoint }), {
    records: [], checkpoint: beforeClarification.checkpoint,
  });
  assert.equal(sequence(options.attemptPath), seqBeforeClarification);
  const secondAnchor = selection();
  await submit(socket, secondAnchor, 'equals-null');
  const beforeRepeat = await result(socket, 'study.sync.v2', { checkpoint: null });
  const seqBeforeRepeat = sequence(options.attemptPath);
  const repeat = start(secondAnchor);
  const repeatSettled = settled(socket, repeat.operationId);
  await result(socket, 'tutor.start', repeat);
  await repeatSettled;
  assert.deepEqual(await result(socket, 'study.sync.v2', { checkpoint: beforeRepeat.checkpoint }), {
    records: [], checkpoint: beforeRepeat.checkpoint,
  });
  assert.equal(sequence(options.attemptPath), seqBeforeRepeat);
});

it('keeps the failed attempt on provider error without fallback; missing models do not mark help', {
  timeout: 5000,
}, async (t) => {
  const { dir, ...options } = optionsFor(t);
  const dispatched = [];
  let available = false;
  const tutor = {
    listModels: async () => available ? [descriptor, { ...descriptor, modelId: 'fallback' }] : [],
    async *stream(input) {
      dispatched.push(input.modelId);
      throw new Error('PRIVATE provider detail');
    },
  };
  const host = await startLearningHost({ ...options, tutor });
  t.after(async () => {
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const socket = await authenticate(t, host.address.port, await bind(t, host, 'student'));
  const anchor = selection();
  await submit(socket, anchor, 'equals-null');
  const operation = start(anchor);
  const before = await result(socket, 'study.sync.v2', { checkpoint: null });
  const seqBeforeRejection = sequence(options.attemptPath);
  assert.equal(await errorCode(socket, 'tutor.start', operation), 'model_unavailable');
  assert.deepEqual(await result(socket, 'study.sync.v2', { checkpoint: before.checkpoint }), {
    records: [], checkpoint: before.checkpoint,
  });
  assert.equal(sequence(options.attemptPath), seqBeforeRejection);
  assert.equal((await submit(socket, selection(), 'is-null')).earnedCredit, true);
  const { checkpoint } = await result(socket, 'study.sync.v2', { checkpoint: null });
  available = true;
  const hint = settled(socket, operation.operationId);
  await result(socket, 'tutor.start', operation);
  await hint;
  const snapshot = await result(socket, 'tutor.get', { anchor });
  assert.deepEqual(snapshot.dialogue.initial, {
    operationId: operation.operationId, status: 'failed', code: 'provider_unavailable',
  });
  assert.deepEqual(await result(socket, 'tutor.start', operation), snapshot);
  assert.deepEqual((await result(socket, 'study.sync.v2', { checkpoint })).records, [exposure(anchor)]);
  assert.deepEqual(await submit(socket, anchor, 'equals-null'), { status: 'failed' });
  assert.equal((await submit(socket, selection(), 'is-null')).earnedCredit, false);
  assert.deepEqual(dispatched, ['one']);
});

it('recovers a killed host’s committed pending turn without redispatch', { timeout: 5000 }, async (t) => {
  const { dir, ...options } = optionsFor(t);
  let reopened;
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { startLearningHost } from '@ophion/server/learning-host';
    const host = await startLearningHost({ ...${JSON.stringify(options)}, tutor: {
      listModels: async () => [${JSON.stringify(descriptor)}],
      async *stream() {
        process.stdout.write('dispatched\\n');
        await new Promise(() => {});
      },
    } });
    const {secret} = host.createPairingOffer('student');
    console.log(JSON.stringify({port:host.address.port,secret}));
  `], { stdio: ['ignore', 'pipe', 'inherit'], cwd: new URL('..', import.meta.url) });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    await reopened?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const lines = createInterface({ input: child.stdout });
  const [line] = await once(lines, 'line');
  const { port, secret } = JSON.parse(line);
  const { result: paired } = await connect(t, port, '/pair', { type: 'pair.redeem', secret }, 'pair.redeemed');
  const socket = await authenticate(t, port, paired.credential);
  const anchor = selection();
  await submit(socket, anchor, 'equals-null');
  const { checkpoint } = await result(socket, 'study.sync.v2', { checkpoint: null });
  const operation = start(anchor);
  const dispatched = once(lines, 'line');
  assert.equal((await result(socket, 'tutor.start', operation)).dialogue.initial.status, 'pending');
  assert.deepEqual(await dispatched, ['dispatched']);
  child.kill('SIGKILL');
  await exited;

  let discovery = 0;
  reopened = await startLearningHost({ ...options, tutor: {
    listModels: async () => { discovery++; return [descriptor]; },
    async *stream() { assert.fail('Unexpected redispatch'); },
  } });
  const reconnect = await authenticate(t, reopened.address.port, paired.credential);
  const snapshot = await result(reconnect, 'tutor.get', { anchor });
  assert.deepEqual(snapshot.dialogue.initial, {
    operationId: operation.operationId, status: 'failed', code: 'interrupted',
  });
  assert.deepEqual(await result(reconnect, 'tutor.start', operation), snapshot);
  assert.deepEqual((await result(reconnect, 'study.sync.v2', { checkpoint })).records, [exposure(anchor)]);
  assert.equal((await submit(reconnect, selection(), 'is-null')).earnedCredit, false);
  assert.equal(discovery, 0);
});
