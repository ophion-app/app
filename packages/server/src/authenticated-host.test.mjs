import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { openAttemptService, startAuthenticatedHost } from '@ophion/server';

const learner = 'internal-learner';
const submission = {
  attemptId: '4c9a07dc-9ec8-46a9-9efb-193500a1fc3a',
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
  answeredAt: '2026-01-02T03:04:05.000Z',
  answer: { kind: 'choice', choiceId: 'option-a' },
};

const request = (method, params) => ({
  version: 1, kind: 'request', method, requestId: method, params,
});
const submit = request('attempt.submit', submission);
const sync = request('study.sync', { checkpoint: null });

const fixture = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ophion-auth-host-'));
  const studyPath = join(dir, 'study.sqlite');
  const authPath = join(dir, 'auth.sqlite');
  const hosts = [];
  const services = [];
  const awardDecisions = [];
  const openStudy = (options) => {
    const service = openAttemptService(studyPath, {
      checkChoice: () => ({ status: 'passed' }),
      shouldAwardCredit(learnerId) {
        awardDecisions.push(learnerId);
        return true;
      },
    }, options);
    services.push(service);
    return service;
  };
  const service = openStudy();
  t.after(async () => {
    for (const host of hosts) await host.close();
    for (const service of services) service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const start = async (options) => {
    const host = await startAuthenticatedHost({ authPath, service, ...options });
    hosts.push(host);
    return host;
  };
  return { authPath, studyPath, service, openStudy, awardDecisions, start,
    clonePath: join(dir, 'clone-auth.sqlite') };
};

// Node's browser-compatible WebSocket constructor: URL only.
const connect = async (host, path) => {
  const socket = new WebSocket(`ws://127.0.0.1:${host.address.port}${path}`);
  socket.binaryType = 'arraybuffer';
  await once(socket, 'open');
  return socket;
};

const exchange = async (socket, frame) => {
  const response = once(socket, 'message');
  socket.send(JSON.stringify(frame));
  const [event] = await response;
  return JSON.parse(event.data);
};

const redeem = async (host, secret) => {
  const socket = await connect(host, '/pair');
  const closed = once(socket, 'close');
  const response = await exchange(socket, { type: 'pair.redeem', secret });
  assert.equal((await closed)[0].code, 1000);
  assert.deepEqual(Object.keys(response).sort(), [
    'credential', 'deviceId', 'identity', 'type',
  ]);
  assert.equal(response.type, 'pair.redeemed');
  return response;
};

const authenticate = async (host, device) => {
  const socket = await connect(host, '/study');
  assert.deepEqual(await exchange(socket, {
    type: 'study.authenticate', credential: device.credential,
  }), { type: 'study.authenticated', identity: device.identity });
  return socket;
};

const expectRejected = async (host, path, frame) => {
  const socket = await connect(host, path);
  const closed = once(socket, 'close');
  const unexpected = [];
  socket.addEventListener('message', ({ data }) => unexpected.push(data));
  if (frame !== undefined) socket.send(JSON.stringify(frame));
  assert.equal((await closed)[0].code, 1008);
  assert.deepEqual(unexpected, []);
};

it('syncs two paired devices and isolates learners and independent hosts', { timeout: 5000 }, async (t) => {
  const env = fixture(t);
  const host = await env.start();
  const phone = await redeem(host, host.createPairingOffer(learner).secret);
  const desktop = await redeem(host, host.createPairingOffer(learner).secret);
  const other = await redeem(host, host.createPairingOffer('other').secret);
  assert.notEqual(phone.deviceId, desktop.deviceId);
  assert.notEqual(phone.credential, desktop.credential);
  assert.deepEqual(phone.identity, desktop.identity);
  assert.equal(other.identity.hostId, phone.identity.hostId);
  assert.notEqual(other.identity.learnerScope, phone.identity.learnerScope);

  const phoneSocket = await authenticate(host, phone);
  const desktopSocket = await authenticate(host, desktop);
  const otherSocket = await authenticate(host, other);
  const attempt = await exchange(phoneSocket, submit);
  const outcome = { status: 'passed', earnedCredit: true };
  assert.equal(attempt.ok, true);
  assert.deepEqual(attempt.result, { attemptId: submission.attemptId, outcome });
  const synced = await exchange(desktopSocket, sync);
  assert.equal(synced.ok, true);
  assert.deepEqual(synced.result.attempts, [{ submission, outcome }]);
  assert.deepEqual((await exchange(otherSocket, sync)).result.attempts, []);
  assert.deepEqual(env.awardDecisions, [learner]);

  const clone = await env.start({ authPath: env.clonePath });
  const cloneDevice = await redeem(clone, clone.createPairingOffer(learner).secret);
  assert.notEqual(cloneDevice.identity.hostId, phone.identity.hostId);
  assert.notEqual(cloneDevice.identity.learnerScope, phone.identity.learnerScope);
  await authenticate(clone, cloneDevice);
  await expectRejected(clone, '/study', {
    type: 'study.authenticate', credential: phone.credential,
  });
});

it('consumes offers once, rejects expiry and persists only verification digests', { timeout: 5000 }, async (t) => {
  const env = fixture(t);
  const host = await env.start();
  const offer = host.createPairingOffer(learner);
  const expired = host.createPairingOffer(learner);
  const auth = new DatabaseSync(env.authPath);
  t.after(() => auth.close());
  const digest = (token) => createHash('sha256').update(token).digest();
  assert.ok(offer.expiresAt > Date.now());
  assert.ok(offer.expiresAt <= Date.now() + 300_000);
  const row = auth.prepare('SELECT secret_digest FROM pairing_offers WHERE expires_at = ? AND secret_digest = ?')
    .get(offer.expiresAt, digest(offer.secret));
  assert.deepEqual(Buffer.from(row.secret_digest), digest(offer.secret));
  auth.prepare('UPDATE pairing_offers SET expires_at = ? WHERE secret_digest = ?')
    .run(Date.now(), digest(expired.secret));

  const frame = { type: 'pair.redeem', secret: offer.secret };
  await expectRejected(host, '/pair', { ...frame, learnerId: 'other' });
  await expectRejected(host, '/pair', { ...frame, secret: expired.secret });
  const device = await redeem(host, offer.secret);
  await expectRejected(host, '/pair', frame);
  const stored = auth.prepare('SELECT credential_digest FROM devices WHERE device_id = ?')
    .get(device.deviceId);
  assert.deepEqual(Buffer.from(stored.credential_digest), digest(device.credential));
  await assert.rejects(env.start({ authPath: env.studyPath }), /separate auth database/);
  assert.throws(() => openAttemptService(env.authPath, {}), /separate study database/);
});

it('revokes live and future sessions without changing the learner or cursor restore boundary', { timeout: 5000 }, async (t) => {
  const env = fixture(t);
  const host = await env.start();
  const revoked = await redeem(host, host.createPairingOffer(learner).secret);
  const kept = await redeem(host, host.createPairingOffer(learner).secret);
  const socket = await authenticate(host, revoked);
  const otherSession = await authenticate(host, revoked);
  const keptSocket = await authenticate(host, kept);
  await exchange(keptSocket, submit);
  const previous = await exchange(keptSocket, sync);
  const closed = Promise.all([once(socket, 'close'), once(otherSession, 'close')]);
  assert.equal(host.revokeDevice(revoked.deviceId), true);
  assert.equal(host.revokeDevice(revoked.deviceId), false);
  for (const [event] of await closed) assert.equal(event.code, 1008);
  assert.equal((await exchange(keptSocket, sync)).ok, true);
  const revokedFrame = { type: 'study.authenticate', credential: revoked.credential };
  await expectRejected(host, '/study', revokedFrame);
  await host.close();

  const restarted = await env.start({ service: env.openStudy({ restoredFromBackup: true }) });
  await expectRejected(restarted, '/study', revokedFrame);
  const replacement = await redeem(restarted, restarted.createPairingOffer(learner).secret);
  assert.deepEqual(replacement.identity, kept.identity);
  const restartedSocket = await authenticate(restarted, kept);
  await authenticate(restarted, replacement);
  const stale = await exchange(restartedSocket, request('study.sync', {
    checkpoint: previous.result.checkpoint,
  }));
  assert.equal(stale.error.code, 'sync_reset_required');
  assert.deepEqual((await exchange(restartedSocket, sync)).result.attempts,
    previous.result.attempts);
});

it('does not dispatch pre-auth study messages and bounds the first message', { timeout: 8000 }, async (t) => {
  const env = fixture(t);
  const host = await env.start();
  const device = await redeem(host, host.createPairingOffer(learner).secret);
  const valid = { type: 'study.authenticate', credential: device.credential };
  await Promise.all([
    expectRejected(host, '/study', submit),
    expectRejected(host, '/study', sync),
    expectRejected(host, '/study', { ...valid, learnerId: learner }),
    expectRejected(host, '/study', { ...valid, credential: 'od1_' + 'a'.repeat(43) }),
    expectRejected(host, '/study', undefined),
    (async () => {
      const socket = await connect(host, '/study');
      const closed = once(socket, 'close');
      socket.send(JSON.stringify(valid).padEnd(1025, ' '));
      assert.equal((await closed)[0].code, 1008);
    })(),
  ]);
  const socket = await connect(host, '/study');
  const reply = once(socket, 'message');
  socket.send(JSON.stringify(valid).padEnd(1024, ' '));
  assert.deepEqual(JSON.parse((await reply)[0].data), {
    type: 'study.authenticated', identity: device.identity,
  });
  assert.deepEqual((await exchange(socket, sync)).result.attempts, []);
  assert.deepEqual(env.awardDecisions, []);
});

it('rejects plaintext non-loopback binds and upgrades with query strings', { timeout: 5000 }, async (t) => {
  const env = fixture(t);
  await assert.rejects(env.start({ host: '0.0.0.0' }), /TLS is required/);
  const host = await env.start();
  const url = `ws://127.0.0.1:${host.address.port}/study`;
  const sockets = [
    new WebSocket(`${url}?credential=invalid`),
    new WebSocket(url, 'ophion'),
  ];
  const failures = await Promise.all(sockets.map((socket) => Promise.race([
    once(socket, 'error'),
    once(socket, 'open'),
  ])));
  for (const [event] of failures) assert.equal(event.type, 'error');
});
