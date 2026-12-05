import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createOllamaTutor, TutorModelError } from './ollama-tutor.ts';

const modelId = 'qwen2.5-coder:1.5b';
const model = { modelId, label: 'Qwen Coder', digest: 'a'.repeat(64) };
const installed = { name: modelId, model: modelId, digest: model.digest };
const cloudOff = { cloud: { disabled: true, source: 'env' } };
const request = {
  providerId: 'ollama', modelId,
  messages: [{ role: 'user', text: 'Reply with a greeting.' }],
};

const json = (response, value) => {
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
};

const ndjson = (response) => response.writeHead(200, {
  'content-type': 'application/x-ndjson',
});

const frame = (content, fields = {}, message = {}) => JSON.stringify({
  model: `${modelId}:local`, done: false,
  message: { role: 'assistant', content, ...message }, ...fields,
}) + '\n';

const done = frame('', { done: true, done_reason: 'stop' });
const collect = async (iterable) => {
  const events = [];
  for await (const event of iterable) events.push(event);
  return events;
};

const expectCode = (code) => (error) =>
  error instanceof TutorModelError && error.code === code &&
  error.message === `Tutor model: ${code}`;

const fixture = async (t, { status, tags, chat, timeoutMs } = {}) => {
  const calls = [];
  const bodies = [];
  const server = createServer(async (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.url === '/api/status') {
      if (status) status(res);
      else json(res, cloudOff);
    } else if (req.url === '/api/tags') {
      json(res, { models: tags ?? [installed] });
    } else if (req.url === '/api/chat') {
      const chunks = [];
      try {
        for await (const chunk of req) chunks.push(chunk);
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
      } catch {
        res.destroy();
        return;
      }
      if (chat) chat(res);
      else ndjson(res).end(done);
    } else {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const adapter = createOllamaTutor({
    endpoint: `http://127.0.0.1:${server.address().port}`, models: [model], timeoutMs,
  });
  const { signal } = new AbortController();
  return { adapter, calls, bodies, signal, stream: (overrides = {}) =>
    adapter.stream({ ...request, signal, ...overrides }) };
};

test('publishes the pinned catalog and streams only assistant text across UTF-8/NDJSON boundaries', async (t) => {
  const { adapter, calls, bodies, signal, stream } = await fixture(t, {
    chat(res) {
      const bytes = Buffer.from(frame('Привет 👋', {}, { thinking: 'not visible' })
        .replace('\n', '\r\n') + frame('!') + frame('', {
        done: true, done_reason: 'length', prompt_eval_count: 7, eval_count: 3,
      }));
      const split = bytes.indexOf(Buffer.from('👋')) + 1;
      ndjson(res).write(bytes.subarray(0, split));
      setImmediate(() => res.end(bytes.subarray(split)));
    },
    tags: [{ name: 'other:latest', model: 'other:latest' }, installed],
  });
  assert.deepEqual(await adapter.listModels(signal), [{
    providerId: 'ollama', modelId, label: 'Qwen Coder',
    locality: 'local', cost: { kind: 'no-provider-charge' },
  }]);
  const messages = [{ ...request.messages[0], images: ['blocked'], path: '/blocked' }];
  assert.deepEqual(await collect(stream({ messages })), [
    { type: 'text', delta: 'Привет 👋' }, { type: 'text', delta: '!' },
    { type: 'done', reason: 'length', usage: { inputTokens: 7, outputTokens: 3 } },
  ]);
  assert.deepEqual(calls, ['GET /api/status', 'GET /api/tags',
    'GET /api/status', 'GET /api/tags', 'POST /api/chat']);
  assert.deepEqual(bodies, [{
    model: `${modelId}:local`, messages: [{ role: 'user', content: messages[0].text }],
    stream: true, options: { num_predict: 512 },
  }]);
});

test('withholds both catalog and prompt unless daemon cloud policy is proven', async (t) => {
  const statusCases = [
    ['enabled', (res) => json(res, { cloud: { disabled: false, source: 'none' } })],
    ['unavailable', (res) => res.writeHead(404).end()],
    ['malformed', (res) => json(res, { cloud: { disabled: 1, source: 'env' } })],
    ['unproven source', (res) => json(res, { cloud: { disabled: true, source: 'none' } })],
    ['redirect', (res) => res.writeHead(307, { location: '/forward' }).end()],
    ['oversized status', (res) => json(res, { ...cloudOff, junk: ' '.repeat(4096) })],
  ];
  for (const [label, status] of statusCases) {
    await t.test(label, async (t) => {
      const { adapter, calls, signal, stream } = await fixture(t, { status });
      await assert.rejects(adapter.listModels(signal), expectCode('cloud_unverified'));
      await assert.rejects(collect(stream()), expectCode('cloud_unverified'));
      assert.deepEqual(calls, ['GET /api/status', 'GET /api/status']);
    });
  }
});

test('rejects uninstalled, ambiguous, remote, and digest-changed tags before sending text', async (t) => {
  for (const [label, tags] of [
    ['missing', []],
    ['mismatched name', [{ ...installed, name: 'other:latest' }]],
    ['digest drift', [{ ...installed, digest: 'b'.repeat(64) }]],
    ['remote-backed', [{ ...installed, remote_model: 'remote', remote_host: 'https://remote.test' }]],
    ['duplicate', [installed, installed]],
  ]) {
    await t.test(label, async (t) => {
      const { adapter, calls, signal, stream } = await fixture(t, { tags });
      assert.deepEqual(await adapter.listModels(signal), []);
      await assert.rejects(collect(stream()), expectCode('model_unavailable'));
      assert.deepEqual(calls, ['GET /api/status', 'GET /api/tags', 'GET /api/status', 'GET /api/tags']);
    });
  }
});

test('rejects destinations outside the bare HTTP loopback literals', () => {
  for (const endpoint of [
    'http://localhost:11434', 'https://127.0.0.1', 'http://127.1',
    'http://127.0.0.1.evil.test', 'http://127.0.0.1@evil.test',
    'http://127.0.0.1:65536', 'http://[::1]/api/chat', 'http://[::1]/?x',
    'http://0x7f000001', 'http://127.0.0.1\n',
  ]) {
    assert.throws(() => createOllamaTutor({ endpoint, models: [model] }), expectCode('invalid_input'));
  }
});

test('rejects unconfigured requests and over-budget UTF-8 input without connecting', async (t) => {
  const { calls, stream } = await fixture(t);
  await assert.rejects(collect(stream({ providerId: 'external' })), expectCode('model_unavailable'));
  await assert.rejects(collect(stream({ modelId: 'another:latest' })), expectCode('model_unavailable'));
  await assert.rejects(collect(stream({ messages: [
    { role: 'tool', text: 'read a file' },
  ] })), expectCode('invalid_input'));
  await assert.rejects(collect(stream({ messages: [
    { role: 'user', text: '👋'.repeat(4097) },
  ] })), expectCode('limit_exceeded'));
  assert.deepEqual(calls, []);
});

test('rejects invalid chat responses, without following a redirect or replaying generation', async (t) => {
  for (const [label, body, code] of [
    ['malformed JSON', '{-}\n', 'invalid_response'],
    ['invalid UTF-8', Buffer.from([0x22, 0x80, 0x22, 0x0a]), 'invalid_response'],
    ['wrong model', frame('wrong', { model: 'other' }), 'invalid_response'],
    ['tool calls', frame('no', {}, { tool_calls: [{}] }), 'invalid_response'],
    ['images', frame('no', {}, { images: ['abc'] }), 'invalid_response'],
    ['missing done', frame('partial'), 'invalid_response'],
    ['truncated frame', done.slice(0, -1), 'invalid_response'],
    ['second done', done + done, 'invalid_response'],
    ['invalid end reason', frame('', { done: true, done_reason: 'load' }), 'invalid_response'],
    ['stream error', '{"error":"private provider error"}\n', 'unavailable'],
    ['oversized line', frame('👋'.repeat(2048)), 'limit_exceeded'],
    ['oversized output', frame('👋'.repeat(1024)).repeat(5) + done, 'limit_exceeded'],
    ['too many frames', frame('').repeat(2049) + done, 'limit_exceeded'],
    ['oversized total stream', frame('', {}, { thinking: 'x'.repeat(7000) }).repeat(80) + done, 'limit_exceeded'],
  ]) {
    await t.test(label, async (t) => {
      const { calls, stream } = await fixture(t, { chat: (res) => ndjson(res).end(body) });
      await assert.rejects(collect(stream()), expectCode(code));
      assert.deepEqual(calls, ['GET /api/status', 'GET /api/tags', 'POST /api/chat']);
    });
  }
  for (const status of [307, 503]) {
    await t.test(`HTTP ${status}`, async (t) => {
      const { calls, stream } = await fixture(t, {
        chat: (res) => res.writeHead(status, { location: '/forward' }).end('private error'),
      });
      await assert.rejects(collect(stream()), expectCode('unavailable'));
      assert.deepEqual(calls, ['GET /api/status', 'GET /api/tags', 'POST /api/chat']);
    });
  }
});

test('a pre-aborted request never connects and a live abort closes the active response', async (t) => {
  const { promise: closed, resolve } = Promise.withResolvers();
  const { calls, stream } = await fixture(t, { chat(res) {
    res.once('close', resolve);
    ndjson(res).write(frame('first'));
  } });
  await assert.rejects(collect(stream({ signal: AbortSignal.abort() })), expectCode('aborted'));
  assert.deepEqual(calls, []);
  const controller = new AbortController();
  const iterator = stream({ signal: controller.signal })[Symbol.asyncIterator]();
  assert.deepEqual(await iterator.next(), { done: false, value: { type: 'text', delta: 'first' } });
  const next = iterator.next();
  controller.abort(new Error('private cancellation reason'));
  await assert.rejects(next, expectCode('aborted'));
  await closed;
});

test('stalled preflight hits the same bounded deadline and sends no text', async (t) => {
  const { calls, stream } = await fixture(t, { status: () => {}, timeoutMs: 150 });
  await assert.rejects(collect(stream()), expectCode('timeout'));
  assert.deepEqual(calls, ['GET /api/status']);
});

test('ending iteration closes an unfinished generation without replay', async (t) => {
  const { promise: closed, resolve } = Promise.withResolvers();
  const { calls, stream } = await fixture(t, { chat(res) {
    res.once('close', resolve);
    ndjson(res).write(frame('first'));
  } });
  for await (const event of stream()) {
    assert.deepEqual(event, { type: 'text', delta: 'first' });
    break;
  }
  await closed;
  assert.deepEqual(calls, ['GET /api/status', 'GET /api/tags', 'POST /api/chat']);
});
