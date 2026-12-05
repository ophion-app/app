import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { LearningHostHandshakeError } from '@ophion/client';
import { createStudyProfileController } from './study-profile.ts';
import { createWebStudyProfileStorage } from './profile-storage.web.ts';

const identity = { hostId: randomUUID(), learnerScope: randomUUID() };
const hostUrl = 'wss://learning.example';
const movedHostUrl = 'wss://moved.example';
const secret = 'fixture-pairing-secret';
const credential = 'fixture-device-credential';
const rotatedCredential = 'fixture-rotated-credential';
const device = { deviceId: randomUUID(), identity, credential };
const unexpected = () => assert.fail('Unexpected host operation');

const persistentStorage = () => {
  let persisted = null;
  return {
    async read() {
      return persisted === null ? null : JSON.parse(persisted);
    },
    async write(record) {
      persisted = JSON.stringify(record);
    },
  };
};

const controller = (storage, { redeem = unexpected, connect = unexpected } = {}) =>
  createStudyProfileController({ storage, createId: randomUUID, redeem, connect });

const preparePaired = async () => {
  const storage = persistentStorage();
  const app = controller(storage, { redeem: async () => device, connect: async () => ({ close() {} }) });
  const unpaired = await app.getStudyProfile();
  const paired = await app.pairStudyHost(hostUrl, secret);
  app.disconnectStudyHost();
  return { storage, unpaired, paired };
};

it('preserves the offline UUID across unpaired restart, pairing and paired restart', async () => {
  const storage = persistentStorage();
  const first = controller(storage);
  const [offline, concurrent] = await Promise.all([first.getStudyProfile(), first.getStudyProfile()]);
  assert.match(offline.profileId, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.deepEqual(concurrent, offline);
  const client = { close() {} };
  const connect = async (url, association) => {
    assert.equal(url, hostUrl);
    assert.deepEqual(association, { credential, identity });
    return client;
  };
  const second = controller(storage, { redeem: async () => device, connect });
  assert.deepEqual(await second.getStudyProfile(), offline);
  const paired = await second.pairStudyHost(hostUrl, secret);
  assert.equal(paired.status, 'connected');
  assert.deepEqual(paired.connection, { scopeId: offline.profileId, client });
  second.disconnectStudyHost();
  const third = controller(storage, { connect });
  const restored = await third.reconnectStudyHost();
  assert.equal(restored.status, 'connected');
  assert.deepEqual(restored.profile, paired.profile);
  assert.deepEqual(restored.connection, paired.connection);
});

it('persists only web metadata and explicitly requires pairing after reload', async () => {
  const metadata = new Map();
  const backing = { getItem: (key) => metadata.get(key) ?? null, setItem: (key, value) => metadata.set(key, value) };
  const connect = async () => ({ close() {} });
  const app = controller(createWebStudyProfileStorage(() => backing), { redeem: async () => device, connect });
  const first = await app.getStudyProfile();
  assert.equal((await app.reconnectStudyHost()).status, 'unpaired');
  assert.equal((await app.pairStudyHost(hostUrl, secret)).status, 'connected');
  assert.equal((await app.reconnectStudyHost()).status, 'connected');
  const raw = [...metadata.values()].join('');
  assert.ok(!raw.includes(credential) && !raw.includes(secret));
  const restarted = controller(createWebStudyProfileStorage(() => backing));
  const restored = await restarted.reconnectStudyHost();
  assert.deepEqual(restored, {
    status: 'pairing-required',
    profile: { profileId: first.profileId, binding: { status: 'pairing-required', hostUrl, identity } },
    connection: null,
  });
});

it('refuses either identity field changing without altering the saved binding', async () => {
  const { storage, paired } = await preparePaired();
  const original = await storage.read();
  for (const field of ['hostId', 'learnerScope']) {
    const redeem = async () => ({ ...device, identity: { ...identity, [field]: randomUUID() } });
    const app = controller(storage, { redeem });
    assert.deepEqual(await app.pairStudyHost(movedHostUrl, secret), {
      status: 'identity-conflict', profile: paired.profile, connection: null,
    });
    assert.deepEqual(await storage.read(), original);
  }
  const connect = async () => { throw new LearningHostHandshakeError('identity_mismatch'); };
  const app = controller(storage, { redeem: async () => device, connect });
  for (const result of [await app.reconnectStudyHost(), await app.pairStudyHost(movedHostUrl, secret)]) {
    assert.deepEqual(result, { status: 'identity-conflict', profile: paired.profile, connection: null });
    assert.deepEqual(await storage.read(), original);
  }
});

it('rotates credentials and accepts a moved host without changing local or remote scope', async () => {
  const { storage, paired } = await preparePaired();
  const redeem = async () => ({ ...device, deviceId: randomUUID(), credential: rotatedCredential });
  const connect = async (url, association) => {
    assert.equal(url, movedHostUrl);
    assert.deepEqual(association, { credential: rotatedCredential, identity });
    return { close() {} };
  };
  const result = await controller(storage, { redeem, connect }).pairStudyHost(movedHostUrl, secret);
  assert.equal(result.status, 'connected');
  assert.equal(result.connection.scopeId, paired.profile.profileId);
  const restored = await controller(storage, { connect }).reconnectStudyHost();
  assert.deepEqual(restored.profile, {
    profileId: paired.profile.profileId, binding: { status: 'paired', hostUrl: movedHostUrl, identity },
  });
});

it('keeps the old association on redeem, connect and storage failure; redacts raw errors', async () => {
  const { storage } = await preparePaired();
  const original = await storage.read();
  const fail = async () => { throw new Error(`${secret} ${rotatedCredential}`); };
  const redeem = async () => ({ ...device, credential: rotatedCredential });
  const app = controller(storage, { redeem: fail });
  await assert.rejects(app.pairStudyHost(movedHostUrl, secret), /^Error: Could not pair with the study host$/);
  const unreachable = controller(storage, { redeem, connect: fail });
  await assert.rejects(unreachable.pairStudyHost(movedHostUrl, secret), /^Error: Could not connect to the study host$/);
  let closes = 0;
  const connect = async () => ({ close() { closes++; } });
  const unwritable = controller({ ...storage, write: fail }, { redeem, connect });
  await assert.rejects(unwritable.pairStudyHost(movedHostUrl, secret), /^Error: Could not save the study profile$/);
  assert.equal(closes, 1);
  assert.deepEqual(await storage.read(), original);
});

it('disconnect closes the active client; a pending reconnect cannot replace it', async () => {
  const { storage } = await preparePaired();
  let closes = 0;
  const client = { close() { closes++; } };
  const opened = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let connecting = false;
  const connect = async () => {
    if (!connecting) {
      connecting = true;
      return client;
    }
    opened.resolve();
    return finish.promise;
  };
  const app = controller(storage, { connect });
  assert.equal((await app.reconnectStudyHost()).status, 'connected');
  const reconnecting = app.reconnectStudyHost();
  await opened.promise;
  app.disconnectStudyHost();
  finish.resolve({ close() { closes++; } });
  await assert.rejects(reconnecting, /connection cancelled/);
  assert.equal(closes, 2);
  assert.equal((await app.getStudyProfile()).binding.status, 'paired');
});

it('preserves offline access when native transport is unsupported', async () => {
  const storage = persistentStorage();
  const redeem = async () => { throw new LearningHostHandshakeError('unsupported_transport'); };
  const app = controller(storage, { redeem });
  const profile = await app.getStudyProfile();
  await assert.rejects(app.pairStudyHost(hostUrl, secret), { code: 'unsupported_transport' });
  assert.deepEqual(await app.reconnectStudyHost(), {
    status: 'unpaired', profile, connection: null,
  });
});
