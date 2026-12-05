import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const OFFER_TTL_MS = 5 * 60_000;
const PAIRING_APPLICATION_ID = 0x4f504841;
const digest = (token: string) => createHash('sha256').update(token).digest();

export const openPairingStorage = (path: string) => {
  const db = new DatabaseSync(path);
  const transaction = <T>(run: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  };

  try {
    const hostId = transaction(() => {
      const appId = db.prepare('PRAGMA application_id').get()?.application_id;
      if (appId !== PAIRING_APPLICATION_ID) {
        if (appId !== 0 || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
          throw new Error('Pairing requires a separate auth database');
        }
        db.exec(`
          PRAGMA application_id = ${PAIRING_APPLICATION_ID};
          CREATE TABLE host_identity (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            host_id TEXT NOT NULL
          ) STRICT;
          CREATE TABLE learner_scopes (
            learner_id TEXT PRIMARY KEY,
            learner_scope TEXT UNIQUE NOT NULL
          ) STRICT;
          CREATE TABLE pairing_offers (
            secret_digest BLOB PRIMARY KEY,
            learner_id TEXT NOT NULL,
            expires_at INTEGER NOT NULL
          ) STRICT;
          CREATE TABLE devices (
            device_id TEXT PRIMARY KEY,
            credential_digest BLOB UNIQUE NOT NULL,
            learner_id TEXT NOT NULL REFERENCES learner_scopes (learner_id)
          ) STRICT;
        `);
        db.prepare('INSERT INTO host_identity VALUES (1, ?)').run(randomUUID());
      }
      return db.prepare('SELECT host_id FROM host_identity').get()?.host_id as string;
    });

    const expireOffers = db.prepare('DELETE FROM pairing_offers WHERE expires_at <= ?');
    const insertOffer = db.prepare('INSERT INTO pairing_offers VALUES (?, ?, ?)');
    const consumeOffer = db.prepare(`
      DELETE FROM pairing_offers WHERE secret_digest = ? AND expires_at > ?
      RETURNING learner_id
    `);
    const findScope = db.prepare('SELECT learner_scope FROM learner_scopes WHERE learner_id = ?');
    const insertScope = db.prepare('INSERT INTO learner_scopes VALUES (?, ?)');
    const insertDevice = db.prepare('INSERT INTO devices VALUES (?, ?, ?)');
    const findDevice = db.prepare(`
      SELECT device_id AS deviceId, learner_id AS learnerId, learner_scope AS learnerScope
      FROM devices JOIN learner_scopes USING (learner_id)
      WHERE credential_digest = ?
    `);
    const deleteDevice = db.prepare('DELETE FROM devices WHERE device_id = ?');

    return {
      createOffer(learnerId: string) {
        if (!learnerId.trim()) throw new Error('A host learner ID is required');
        return transaction(() => {
          const secret = `op1_${randomBytes(32).toString('base64url')}`;
          const now = Date.now();
          const expiresAt = now + OFFER_TTL_MS;
          expireOffers.run(now);
          insertOffer.run(digest(secret), learnerId, expiresAt);
          return { secret, expiresAt };
        });
      },
      redeem(secret: string) {
        return transaction(() => {
          const offer = consumeOffer.get(digest(secret), Date.now());
          if (!offer) return null;

          const learnerId = offer.learner_id as string;
          const stored = findScope.get(learnerId) as { learner_scope: string } | undefined;
          const learnerScope = stored?.learner_scope ?? randomUUID();
          if (!stored) insertScope.run(learnerId, learnerScope);
          const deviceId = randomUUID();
          const credential = `od1_${randomBytes(32).toString('base64url')}`;
          insertDevice.run(deviceId, digest(credential), learnerId);
          return { deviceId, credential, identity: { hostId, learnerScope } };
        });
      },
      authenticate(credential: string) {
        const device = findDevice.get(digest(credential)) as {
          deviceId: string;
          learnerId: string;
          learnerScope: string;
        } | undefined;
        if (!device) return null;
        const { deviceId, learnerId, learnerScope } = device;
        return { deviceId, learnerId, identity: { hostId, learnerScope } };
      },
      revoke(deviceId: string) {
        return deleteDevice.run(deviceId).changes !== 0;
      },
      close() {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
};
