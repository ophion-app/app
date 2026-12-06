import type { DatabaseSync } from 'node:sqlite';
import type {
  TutorAnchor, TutorClarifyRequest, TutorDialogue, TutorModel,
  TutorStartRequest, TutorTurn,
} from '@ophion/protocol';
import { prepareStudySequence } from './study-sync.ts';

export type TutorMutation = TutorStartRequest | TutorClarifyRequest;
export type TurnKind = 'initial' | 'clarification';
type SettledTurn = Exclude<TutorTurn, { status: 'pending' }>;

export const migrateTutorStorage = (db: DatabaseSync) => db.exec(`
  CREATE TABLE tutor_host (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    pid INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE tutor_assistance (
    learner_id TEXT NOT NULL,
    course_id TEXT NOT NULL,
    course_revision TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    PRIMARY KEY (learner_id, course_id, course_revision, exercise_id)
  ) STRICT;
  CREATE TABLE tutor_dialogues (
    learner_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    anchor TEXT NOT NULL,
    model TEXT NOT NULL,
    PRIMARY KEY (learner_id, attempt_id),
    FOREIGN KEY (learner_id, attempt_id) REFERENCES attempts (learner_id, attempt_id)
  ) STRICT;
  CREATE TABLE tutor_operations (
    learner_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    turn_kind TEXT NOT NULL CHECK (turn_kind IN ('initial', 'clarification')),
    body TEXT NOT NULL,
    clarification TEXT,
    turn TEXT NOT NULL,
    PRIMARY KEY (learner_id, operation_id),
    UNIQUE (learner_id, attempt_id, turn_kind),
    FOREIGN KEY (learner_id, attempt_id) REFERENCES tutor_dialogues (learner_id, attempt_id)
  ) STRICT;
  CREATE INDEX tutor_pending ON tutor_operations (turn)
    WHERE json_extract(turn, '$.status') = 'pending';
  PRAGMA user_version = 2;
`);

export const migrateTutorExposureStorage = (db: DatabaseSync) => db.exec(`
  ALTER TABLE tutor_assistance RENAME TO legacy_tutor_assistance;
  CREATE TABLE tutor_assistance (
    learner_id TEXT NOT NULL,
    course_id TEXT NOT NULL,
    course_revision TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    sync_seq INTEGER NOT NULL,
    PRIMARY KEY (learner_id, course_id, course_revision, exercise_id)
  ) STRICT;
  -- Marks carry no timestamps. Append in exact-key order without rewriting attempts.
  INSERT INTO tutor_assistance
  SELECT learner_id, course_id, course_revision, exercise_id,
         (SELECT last_seq FROM study_sync_history) + row_number() OVER (
           ORDER BY learner_id, course_id, course_revision, exercise_id
         )
  FROM legacy_tutor_assistance;
  UPDATE study_sync_history SET last_seq = last_seq + (SELECT count(*) FROM tutor_assistance);
  DROP TABLE legacy_tutor_assistance;
  CREATE INDEX tutor_assistance_learner_sync_seq ON tutor_assistance (learner_id, sync_seq);
  PRAGMA user_version = 3;
`);

export const writeStudy = <T>(db: DatabaseSync, write: () => T): T => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
};

export const serializeAnchor = ({
  attemptId, courseId, courseRevision, exerciseId,
}: TutorAnchor) => JSON.stringify({ attemptId, courseId, courseRevision, exerciseId });

export const canonicalTutorBody = ({ method, params }: TutorMutation) => {
  const { approved, disclosure, providerId, modelId } = params.consent;
  return JSON.stringify([
    method, serializeAnchor(params.anchor), approved, disclosure,
    providerId, modelId, 'text' in params ? params.text : null,
  ]);
};

export const prepareTutorStorage = (db: DatabaseSync) => {
  const operation = db.prepare(`
    SELECT body, attempt_id FROM tutor_operations
    WHERE learner_id = ? AND operation_id = ?
  `);
  const dialogue = db.prepare(`
    SELECT d.anchor, d.model, i.turn AS initial,
           c.clarification, c.turn AS followup
    FROM tutor_dialogues d
    JOIN tutor_operations i USING (learner_id, attempt_id)
    LEFT JOIN tutor_operations c ON c.learner_id = d.learner_id
      AND c.attempt_id = d.attempt_id AND c.turn_kind = 'clarification'
    WHERE d.learner_id = ? AND d.attempt_id = ? AND i.turn_kind = 'initial'
  `);
  const get = (learnerId: string, attemptId: string): TutorDialogue | null => {
    const row = dialogue.get(learnerId, attemptId) as {
      anchor: string; model: string; initial: string;
      clarification: string; followup: string | null;
    } | undefined;
    if (!row) return null;
    return {
      anchor: JSON.parse(row.anchor),
      model: JSON.parse(row.model),
      initial: JSON.parse(row.initial),
      clarification: row.followup === null ? null : {
        text: row.clarification, turn: JSON.parse(row.followup),
      },
    };
  };
  const insertDialogue = db.prepare('INSERT INTO tutor_dialogues VALUES (?, ?, ?, ?)');
  const insertOperation = db.prepare('INSERT INTO tutor_operations VALUES (?, ?, ?, ?, ?, ?, ?)');
  const allocateSequence = prepareStudySequence(db);
  const markHelp = db.prepare(`
    INSERT INTO tutor_assistance (learner_id, course_id, course_revision, exercise_id, sync_seq)
    VALUES (?, ?, ?, ?, (SELECT last_seq + 1 FROM study_sync_history))
    ON CONFLICT (learner_id, course_id, course_revision, exercise_id) DO NOTHING
  `);
  const settle = db.prepare(`
    UPDATE tutor_operations SET turn = ? WHERE learner_id = ? AND operation_id = ?
  `);
  const interrupt = db.prepare(`
    UPDATE tutor_operations
    SET turn = json_object('status', 'failed', 'operationId', operation_id, 'code', 'interrupted')
    WHERE json_extract(turn, '$.status') = 'pending'
  `);
  const release = db.prepare('DELETE FROM tutor_host WHERE singleton = 1');
  const claim = db.prepare('INSERT INTO tutor_host (singleton, pid) VALUES (1, ?)');
  const owner = db.prepare('SELECT pid FROM tutor_host WHERE singleton = 1');

  // SQLite serializes claims. Only a definitely dead local PID can be replaced.
  // PID reuse is conservatively treated as a live owner, never as proof of death.
  writeStudy(db, () => {
    const current = owner.get() as { pid: number } | undefined;
    if (current) {
      try {
        process.kill(current.pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        release.run();
      }
      if (owner.get()) throw new Error('Study database already has a tutor host');
    }
    claim.run(process.pid);
    interrupt.run();
  });

  return {
    get,
    replay(learnerId: string, operationId: string, body: string) {
      const row = operation.get(learnerId, operationId) as
        { body: string; attempt_id: string } | undefined;
      if (!row) return undefined;
      return row.body === body ? get(learnerId, row.attempt_id)! : null;
    },
    reserve(learnerId: string, request: TutorMutation, body: string, model: TutorModel) {
      const { anchor, operationId } = request.params;
      const { attemptId, courseId, courseRevision, exerciseId } = anchor;
      const initial = request.method === 'tutor.start';
      if (initial) {
        insertDialogue.run(learnerId, attemptId, serializeAnchor(anchor), JSON.stringify(model));
      }
      const text = 'text' in request.params ? request.params.text : null;
      const turn: TutorTurn = { status: 'pending', operationId };
      insertOperation.run(learnerId, operationId, attemptId,
        initial ? 'initial' : 'clarification', body, text, JSON.stringify(turn));
      if (initial && markHelp.run(learnerId, courseId, courseRevision, exerciseId).changes) {
        allocateSequence.run();
      }
      return get(learnerId, attemptId)!;
    },
    settle(learnerId: string, turn: SettledTurn) {
      settle.run(JSON.stringify(turn), learnerId, turn.operationId);
    },
    close() {
      writeStudy(db, () => {
        interrupt.run();
        release.run();
      });
    },
  };
};
