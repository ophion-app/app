import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { migrateTutorExposureStorage, migrateTutorStorage } from './tutor-storage.ts';

export const MAX_SUBMISSION_BYTES = 16_384;

export interface AttemptServiceOptions {
  /** Open an offline-restored backup as a new study.sync history. */
  restoredFromBackup?: boolean;
}

export const initializeStudyStorage = (
  db: DatabaseSync,
  { restoredFromBackup }: AttemptServiceOptions,
): Uint8Array => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const { application_id } = db.prepare('PRAGMA application_id').get()!;
    if (application_id !== 0) throw new Error('Study requires a separate study database');
    const { user_version } = db.prepare('PRAGMA user_version').get()!;
    if (user_version === 0) migrate(db);
    else if (user_version !== 1 && user_version !== 2 && user_version !== 3) {
      throw new Error('Unsupported study database version');
    }
    if (user_version < 2) migrateTutorStorage(db);
    if (user_version < 3) migrateTutorExposureStorage(db);

    if (restoredFromBackup) {
      db.prepare('UPDATE study_sync_history SET signing_key = ?')
        .run(randomBytes(32));
    }
    const history = db.prepare('SELECT signing_key FROM study_sync_history')
      .get() as { signing_key: Uint8Array };
    db.exec('COMMIT');
    return history.signing_key;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
};

const migrate = (db: DatabaseSync): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS attempts (
      learner_id TEXT NOT NULL,
      attempt_id TEXT NOT NULL,
      submission TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'not_checked')),
      PRIMARY KEY (learner_id, attempt_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS attempt_credits (
      learner_id TEXT NOT NULL,
      attempt_id TEXT NOT NULL,
      PRIMARY KEY (learner_id, attempt_id),
      FOREIGN KEY (learner_id, attempt_id)
        REFERENCES attempts (learner_id, attempt_id) ON DELETE CASCADE
    ) STRICT;
  `);
  for (const { submission } of db.prepare('SELECT submission FROM attempts').iterate()) {
    if (Buffer.byteLength(submission as string) > MAX_SUBMISSION_BYTES) {
      throw new Error('Study database contains a submission over 16384 UTF-8 bytes');
    }
  }
  // Legacy tables have no server timestamp. Backfill in persisted rowid order.
  db.exec(`
    ALTER TABLE attempts ADD COLUMN sync_seq INTEGER NOT NULL DEFAULT 0;
    WITH ordered AS MATERIALIZED (
      SELECT rowid AS id, row_number() OVER (ORDER BY rowid) AS seq FROM attempts
    )
    UPDATE attempts SET sync_seq = (SELECT seq FROM ordered WHERE id = attempts.rowid);
    CREATE UNIQUE INDEX attempts_sync_seq ON attempts (sync_seq);
    CREATE INDEX attempts_learner_sync_seq ON attempts (learner_id, sync_seq);
    CREATE TABLE study_sync_history (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      signing_key BLOB NOT NULL,
      last_seq INTEGER NOT NULL
    ) STRICT;
    PRAGMA user_version = 1;
  `);
  db.prepare(`
    INSERT INTO study_sync_history (singleton, signing_key, last_seq)
    SELECT 1, ?, COALESCE(MAX(sync_seq), 0) FROM attempts
  `).run(randomBytes(32));
};
