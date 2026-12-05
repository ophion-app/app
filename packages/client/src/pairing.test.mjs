import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  connectPairedLearningHost,
  LearningHostConnectionError,
  LearningHostHandshakeError,
  redeemPairingOffer,
} from '@ophion/client';

const secret = 'op1_' + 'a'.repeat(43);
const paired = {
  deviceId: '36fd868a-560a-4a1f-9952-0d1cba8ab2b3',
  credential: 'od1_' + 'b'.repeat(43),
  identity: {
    hostId: '41251edf-5323-49ab-a593-c390fc1c8138',
    learnerScope: '6afe1651-0211-4b52-acb0-423f68b22bd6',
  },
};
const pairAck = { type: 'pair.redeemed', ...paired };
const authAck = { type: 'study.authenticated', identity: paired.identity };
const submission = {
  attemptId: 'c65ccd2c-2bf2-4e51-9697-e12752c37424',
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
  answeredAt: '2026-01-02T03:04:05.000Z',
  answer: { kind: 'choice', choiceId: 'option-a' },
};

const startHost = async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    for (const socket of server.clients) socket.terminate();
    const closed = once(server, 'close');
    server.close();
    await closed;
  });
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${server.address().port}`;
  return { server, url };
};

const nextPeer = async (server, path) => {
  const [socket, upgrade] = await once(server, 'connection');
  assert.equal(upgrade.url, path);
  assert.equal(upgrade.headers.authorization, undefined);
  assert.equal(upgrade.headers['sec-websocket-protocol'], undefined);
  const closed = once(socket, 'close');
  const frames = [];
  socket.on('message', (data, binary) => {
    assert.equal(binary, false);
    frames.push(JSON.parse(data.toString()));
  });
  const nextFrame = async () => {
    const index = frames.length;
    await once(socket, 'message');
    return frames[index];
  };
  const first = await nextFrame();
  return { socket, first, frames, nextFrame, closed };
};

const handshakeError = (code) => (error) => {
  assert.ok(error instanceof LearningHostConnectionError);
  assert.ok(error instanceof LearningHostHandshakeError);
  assert.equal(error.code, code);
  assert.equal(error.cause, undefined);
  assert.ok(!String(error).includes(secret));
  assert.ok(!String(error).includes(paired.credential));
  return true;
};

it('redeems a one-frame offer and closes its pairing socket', { timeout: 2000 }, async (t) => {
  const { server, url } = await startHost(t);
  const peer = nextPeer(server, '/pair');
  const redeem = redeemPairingOffer(`${url}/`, secret);
  const { socket, first, closed } = await peer;
  assert.deepEqual(first, { type: 'pair.redeem', secret });
  socket.send(JSON.stringify(pairAck));
  assert.deepEqual(await redeem, paired);
  await closed;
});

it('uses the same verified study socket for attempt and both sync versions', { timeout: 2000 }, async (t) => {
  const { server, url } = await startHost(t);
  const peer = nextPeer(server, '/study');
  const connect = connectPairedLearningHost(url, paired);
  const { socket, first, frames, nextFrame, closed } = await peer;
  assert.deepEqual(first, { type: 'study.authenticate', credential: paired.credential });
  socket.send(JSON.stringify(authAck).padEnd(1024, ' '));
  const client = await connect;
  assert.deepEqual(frames, [first]);

  const exchange = async (method, params, result, send) => {
    const next = nextFrame();
    const reply = send();
    const request = await next;
    assert.equal(request.method, method);
    assert.deepEqual(request.params, params);
    socket.send(JSON.stringify({
      version: 1, kind: 'response', method,
      requestId: request.requestId, ok: true, result,
    }));
    assert.deepEqual(await reply, { kind: 'result', result });
  };
  const outcome = { status: 'passed', earnedCredit: true };
  await exchange('attempt.submit', submission, { attemptId: submission.attemptId, outcome },
    () => client.submitAttempt(submission));
  const params = { checkpoint: null };
  await exchange('study.sync', params, { attempts: [{ submission, outcome }], checkpoint: 'ck' },
    () => client.syncStudy(params));
  const { courseId, courseRevision, exerciseId } = submission;
  await exchange('study.sync.v2', params, {
    records: [{ kind: 'tutor_exposure', courseId, courseRevision, exerciseId }],
    checkpoint: 'v2-ck',
  }, () => client.syncStudyV2(params));
  client.close();
  await closed;
  assert.deepEqual(await client.syncStudy(params), { kind: 'offline' });
  assert.deepEqual(await client.syncStudyV2(params), { kind: 'offline' });
});

for (const field of ['hostId', 'learnerScope']) {
  it(`closes without an SDK when ${field} alone differs`, { timeout: 2000 }, async (t) => {
    const { server, url } = await startHost(t);
    const peer = nextPeer(server, '/study');
    const denied = assert.rejects(connectPairedLearningHost(url, paired),
      handshakeError('identity_mismatch'));
    const { socket, closed, frames } = await peer;
    socket.send(JSON.stringify({ ...authAck, identity: {
      ...paired.identity, [field]: '14fb408e-60c5-4f4b-88ae-4fcab8cfbd8c',
    } }));
    await denied;
    await closed;
    assert.equal(frames.length, 1);
  });
}

it('rejects both handshakes without propagating a peer close reason', { timeout: 2000 }, async (t) => {
  const { server, url } = await startHost(t);
  for (const [path, connect] of [
    ['/study', () => connectPairedLearningHost(url, paired)],
    ['/pair', () => redeemPairingOffer(url, secret)],
  ]) {
    const peer = nextPeer(server, path);
    const denied = assert.rejects(connect(), handshakeError('rejected'));
    const { socket, closed } = await peer;
    socket.close(1008, `${paired.credential} ${secret}`);
    await denied;
    await closed;
  }
});

it('times out awaiting the study ACK and closes the silent host', { timeout: 7500 }, async (t) => {
  const { server, url } = await startHost(t);
  const peer = nextPeer(server, '/study');
  const denied = assert.rejects(connectPairedLearningHost(url, paired), handshakeError('timeout'));
  const { closed } = await peer;
  await denied;
  await closed;
});

it('closes on binary, malformed, and oversized first replies', { timeout: 2000 }, async (t) => {
  const { server, url } = await startHost(t);
  // Parseable as authAck under JSON.parse, so the byte limit must reject it.
  const padded = `{"type":"é",${JSON.stringify(authAck).slice(1)}`.padEnd(1024, ' ');
  assert.equal(padded.length, 1024);
  assert.equal(Buffer.byteLength(padded), 1025);
  for (const frame of [Buffer.from(JSON.stringify(authAck)),
    `{"credential":"${paired.credential}"`, padded,
    JSON.stringify(authAck).padEnd(1025, ' '),
    JSON.stringify({ ...authAck, identity: { hostId: paired.identity.hostId } }),
    JSON.stringify(pairAck)]) {
    const peer = nextPeer(server, '/study');
    const denied = assert.rejects(connectPairedLearningHost(url, paired), handshakeError('invalid_response'));
    const { socket, closed } = await peer;
    socket.send(frame);
    await denied;
    await closed;
  }
});

it('rejects origin URL escape and tokens outside the host contract', async () => {
  for (const url of ['ws://localhost', 'ws://host.example', 'ws://127.1',
    'ws://127.0.0.1.evil.example', 'ws://127.0.0.1\\@example.com',
    `wss://host.example?code=${secret}`, `wss://${secret}@host.example`,
    'wss://host.example#', 'wss://host.example/study', 'wss://host.example:65536',
    'ws://127.0.0.1\n', 'https://host.example']) {
    await assert.rejects(redeemPairingOffer(url, secret), handshakeError('invalid_url'));
  }
  const url = 'ws://127.0.0.1';
  await assert.rejects(redeemPairingOffer(url, `${secret}\n`), handshakeError('invalid_token'));
  await assert.rejects(connectPairedLearningHost(url, { ...paired, credential: secret }),
    handshakeError('invalid_token'));
});

it('does not send an offer or credential to a redirected WebSocket', { timeout: 2000 }, async (t) => {
  const target = await startHost(t);
  let targetConnections = 0;
  target.server.on('connection', () => targetConnections++);
  const origin = createServer();
  origin.on('upgrade', (_request, socket) => {
    socket.end(`HTTP/1.1 302 Found\r\nLocation: ${target.url.replace('ws:', 'http:')}/\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  });
  t.after(() => new Promise((resolve) => origin.close(resolve)));
  origin.listen(0, '127.0.0.1');
  await once(origin, 'listening');
  const originUrl = `ws://127.0.0.1:${origin.address().port}`;
  await assert.rejects(redeemPairingOffer(originUrl, secret), handshakeError('connection_failed'));
  await assert.rejects(connectPairedLearningHost(originUrl, paired), handshakeError('connection_failed'));
  assert.equal(targetConnections, 0);
});

it('fails closed without constructing a socket on unsupported transports', () => {
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  for (const condition of ['react-native', 'unconfigured']) {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { registerHooks } from 'node:module';
      const condition = ${JSON.stringify(condition)};
      registerHooks({ resolve(specifier, context, next) {
        if (specifier !== '#pairing-transport') return next(specifier, context);
        const conditions = condition === 'react-native'
          ? ['react-native', 'browser']
          : [];
        return next(specifier, { ...context, conditions });
      } });
      const { connectPairedLearningHost, redeemPairingOffer } =
        await import('@ophion/client');
      let sockets = 0;
      globalThis.WebSocket = class {
        constructor() { sockets++; throw new Error('unexpected WebSocket'); }
      };
      const platforms = [undefined, 'android', 'web', 'unknown'];
      if (condition === 'unconfigured') platforms.push('ios');
      for (const platform of platforms) {
        const url = 'ws://127.0.0.1';
        const options = { platform };
        await assert.rejects(redeemPairingOffer(url, ${JSON.stringify(secret)}, options),
          { code: 'unsupported_transport' });
        await assert.rejects(connectPairedLearningHost(url, ${JSON.stringify(paired)}, options),
          { code: 'unsupported_transport' });
      }
      assert.equal(sockets, 0);
    `], { cwd });
  }
});
