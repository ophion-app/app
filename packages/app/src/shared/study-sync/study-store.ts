import type {
  AttemptSubmission,
  StudySyncParams,
  StudySyncRecord,
  StudySyncV2Params,
  SubmitAttemptReply,
  SyncStudyReply,
  SyncStudyV2Reply,
} from '@ophion/client';

type Bind = string | number | null;

/** A dedicated connection, owned exclusively by one study store. */
export interface StudyDatabase {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: Bind[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...params: Bind[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: Bind[]): Promise<T[]>;
  closeAsync(): Promise<void>;
}

type Page = Extract<SyncStudyReply, { kind: 'result' }>['result'];
type PageV2 = Extract<SyncStudyV2Reply, { kind: 'result' }>['result'];
export type ConfirmedStudyAttempt = Page['attempts'][number];
type Outcome = ConfirmedStudyAttempt['outcome'];
type LocalCheck = Outcome['status'] | null;

export type StudyExercise = Pick<
  AttemptSubmission, 'courseId' | 'courseRevision' | 'exerciseId'
>;

export type StudyDraft = StudyExercise & {
  text: string;
  choiceId?: string;
  unsubmitted?: boolean;
};
export type PendingStudyAttempt = {
  submission: AttemptSubmission;
  localCheck: LocalCheck;
};

type Rejection = Extract<SubmitAttemptReply, { kind: 'request_failed' }>['error'];
type Conflict = 'submission_mismatch' | Extract<
  Rejection['code'], 'attempt_conflict' | 'invalid_request'
> | 'invalid_submission';

export type ConflictedStudyAttempt = PendingStudyAttempt & { conflict: Conflict };

type LocalRow = {
  submission: string;
  localCheck: LocalCheck;
  outcome: string | null;
  conflict: Conflict | null;
};

type Position = {
  checkpoint: string | null;
  cursor: string | null;
  resetting: 0 | 1;
};

type PositionTable = 'study_position' | 'study_position_v2';
const POSITION_V1 = 'study_position';
const POSITION_V2 = 'study_position_v2';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS study_position (
    scope TEXT PRIMARY KEY NOT NULL,
    checkpoint TEXT,
    cursor TEXT,
    resetting INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS study_position_v2 (
    scope TEXT PRIMARY KEY NOT NULL,
    checkpoint TEXT,
    cursor TEXT,
    resetting INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS study_draft (
    scope TEXT NOT NULL,
    courseId TEXT NOT NULL,
    courseRevision TEXT NOT NULL,
    exerciseId TEXT NOT NULL,
    text TEXT NOT NULL,
    choiceId TEXT,
    unsubmitted INTEGER,
    PRIMARY KEY (scope, courseId, courseRevision, exerciseId)
  );
  CREATE TABLE IF NOT EXISTS study_resume (
    scope TEXT NOT NULL,
    courseId TEXT NOT NULL,
    courseRevision TEXT NOT NULL,
    exerciseId TEXT NOT NULL,
    PRIMARY KEY (scope, courseId, courseRevision)
  );
  CREATE TABLE IF NOT EXISTS study_local_attempt (
    enqueue_order INTEGER PRIMARY KEY,
    scope TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    submission TEXT NOT NULL,
    localCheck TEXT,
    outcome TEXT,
    conflict TEXT,
    UNIQUE (scope, attempt_id)
  );
  CREATE INDEX IF NOT EXISTS study_pending_order
    ON study_local_attempt (scope, enqueue_order)
    WHERE outcome IS NULL AND conflict IS NULL;
  CREATE TABLE IF NOT EXISTS study_host_attempt (
    scope TEXT NOT NULL,
    staged INTEGER NOT NULL,
    attempt_id TEXT NOT NULL,
    submission TEXT NOT NULL,
    outcome TEXT NOT NULL,
    PRIMARY KEY (scope, staged, attempt_id)
  );
  CREATE TABLE IF NOT EXISTS study_tutor_exposure (
    scope TEXT NOT NULL,
    staged INTEGER NOT NULL,
    courseId TEXT NOT NULL,
    courseRevision TEXT NOT NULL,
    exerciseId TEXT NOT NULL,
    PRIMARY KEY (scope, staged, courseId, courseRevision, exerciseId)
  );
`;

const PENDING_LIMIT = 64;

// Normalized field order: equality tests every wire field, not input key order.
const encodeSubmission = (submission: AttemptSubmission): string => {
  const { attemptId, courseId, courseRevision, exerciseId, answeredAt, answer } =
    submission;
  return JSON.stringify({
    attemptId, courseId, courseRevision, exerciseId, answeredAt,
    answer: { kind: answer.kind, choiceId: answer.choiceId },
  } satisfies AttemptSubmission);
};

const nextParams = ({ cursor, checkpoint, resetting }: Position): StudySyncParams =>
  cursor === null ? { checkpoint: resetting ? null : checkpoint } : { cursor };

const matchesPosition = (position: Position, params: StudySyncParams) => {
  const next = nextParams(position);
  return 'cursor' in next
    ? 'cursor' in params && params.cursor === next.cursor
    : 'checkpoint' in params && params.checkpoint === next.checkpoint;
};

export interface StudyStore {
  readonly scopeId: string;
  close(): Promise<void>;
  saveDraft(draft: StudyDraft): Promise<void>;
  readDraft(exercise: StudyExercise): Promise<StudyDraft | null>;
  deleteDraft(exercise: StudyExercise): Promise<void>;
  readResume(course: Omit<StudyExercise, 'exerciseId'>): Promise<string | null>;
  saveResume(exercise: StudyExercise): Promise<void>;
  enqueue(
    submission: AttemptSubmission,
    localCheck?: LocalCheck,
  ): Promise<'pending' | 'confirmed' | 'conflict'>;
  snapshotPending(): Promise<PendingStudyAttempt[]>;
  listPending(): Promise<PendingStudyAttempt[]>;
  listConflicts(): Promise<ConflictedStudyAttempt[]>;
  listConfirmed(): Promise<ConfirmedStudyAttempt[]>;
  acknowledge(submission: AttemptSubmission, outcome: Outcome): Promise<void>;
  quarantine(submission: AttemptSubmission, conflict: Conflict): Promise<void>;
  syncPosition(): Promise<StudySyncParams>;
  beginReset(params: StudySyncParams): Promise<boolean>;
  applyPage(params: StudySyncParams, page: Page): Promise<boolean>;
  syncPositionV2(): Promise<StudySyncV2Params>;
  beginResetV2(params: StudySyncV2Params): Promise<boolean>;
  applyPageV2(params: StudySyncV2Params, page: PageV2): Promise<boolean>;
  listTutorExposure(): Promise<StudyExercise[]>;
  recordTutorExposure(exercise: StudyExercise): Promise<boolean>;
}

/** scopeId identifies the local study profile, independently of pairing. */
export const openStudyStore = async (
  db: StudyDatabase,
  scopeId: string,
): Promise<StudyStore> => {
  let tail = Promise.resolve();
  // Expo's ordinary connection transactions can include unrelated async SQL.
  // Serialize reads and writes on this private connection, including on web.
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task);
    tail = result.then(() => {}, () => {});
    return result;
  };
  const transaction = <T>(task: () => Promise<T>) => serial(async () => {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      const result = await task();
      await db.execAsync('COMMIT');
      return result;
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  });

  await transaction(async () => {
    await db.execAsync(SCHEMA);
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(study_draft)');
    if (!columns.some(({ name }) => name === 'choiceId')) {
      await db.execAsync('ALTER TABLE study_draft ADD COLUMN choiceId TEXT');
    }
    if (!columns.some(({ name }) => name === 'unsubmitted')) {
      await db.execAsync('ALTER TABLE study_draft ADD COLUMN unsubmitted INTEGER');
    }
    await db.runAsync('INSERT OR IGNORE INTO study_position (scope) VALUES (?)', scopeId);
    await db.runAsync('INSERT OR IGNORE INTO study_position_v2 (scope) VALUES (?)', scopeId);
  });

  const readPosition = async (table: PositionTable) => {
    const position = await db.getFirstAsync<Position>(`
      SELECT checkpoint, cursor, resetting FROM ${table} WHERE scope = ?
    `, scopeId);
    if (position === null) throw new Error('Missing study sync position');
    return position;
  };

  const reconcile = async (staged: number, attemptId: string | null) => {
    const filter = attemptId === null ? '' : 'AND host.attempt_id = ?';
    const params = attemptId === null ? [scopeId, staged] : [scopeId, staged, attemptId];
    await db.runAsync(`
      UPDATE study_local_attempt AS local
      SET outcome = CASE WHEN local.submission = host.submission
                         THEN host.outcome ELSE NULL END,
          conflict = CASE WHEN local.submission <> host.submission
                          THEN 'submission_mismatch' ELSE NULL END
      FROM study_host_attempt AS host
      WHERE local.scope = ? AND local.outcome IS NULL AND local.conflict IS NULL
        AND host.scope = local.scope AND host.attempt_id = local.attempt_id
        AND host.staged = ? ${filter}
    `, ...params);
  };

  const readPending = (limit: number) => serial(async (): Promise<PendingStudyAttempt[]> => {
    const rows = await db.getAllAsync<Pick<LocalRow, 'submission' | 'localCheck'>>(`
      SELECT submission, localCheck FROM study_local_attempt
      WHERE scope = ? AND outcome IS NULL AND conflict IS NULL
      ORDER BY enqueue_order LIMIT ?
    `, scopeId, limit);
    return rows.map(({ submission, localCheck }) => ({
      submission: JSON.parse(submission) as AttemptSubmission, localCheck,
    }));
  });

  const insertExposure = async (
    { courseId, courseRevision, exerciseId }: StudyExercise,
    staged: 0 | 1,
  ) => {
    const row = await db.getFirstAsync<{ exerciseId: string }>(`
      INSERT OR IGNORE INTO study_tutor_exposure
        (scope, staged, courseId, courseRevision, exerciseId)
      VALUES (?, ?, ?, ?, ?) RETURNING exerciseId
    `, scopeId, staged, courseId, courseRevision, exerciseId);
    return row !== null;
  };

  const reset = (table: PositionTable, params: StudySyncParams) => transaction(async () => {
    if (!matchesPosition(await readPosition(table), params)) return false;
    await db.runAsync('DELETE FROM study_host_attempt WHERE scope = ? AND staged = ?',
      scopeId, table === POSITION_V2 ? 2 : 1);
    if (table === POSITION_V2) {
      await db.runAsync('DELETE FROM study_tutor_exposure WHERE scope = ? AND staged = 1', scopeId);
    }
    await db.runAsync(`UPDATE ${table} SET cursor = NULL, resetting = 1 WHERE scope = ?`, scopeId);
    return true;
  });

  const stageOf = (table: PositionTable, resetting: number) => {
    if (!resetting) return 0;
    return table === POSITION_V2 ? 2 : 1;
  };

  const storeRecord = async (staged: number, record: ConfirmedStudyAttempt | StudySyncRecord) => {
    if ('kind' in record && record.kind === 'tutor_exposure') {
      await insertExposure(record, staged === 0 ? 0 : 1);
      return;
    }
    const { submission, outcome } = record;
    await db.runAsync(`
      INSERT INTO study_host_attempt (scope, staged, attempt_id, submission, outcome)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (scope, staged, attempt_id) DO NOTHING
    `, scopeId, staged, submission.attemptId, encodeSubmission(submission), JSON.stringify(outcome));
    if (staged === 0) await reconcile(0, submission.attemptId);
  };

  const commitSnapshot = async (table: PositionTable, staged: number, checkpoint: string) => {
    if (staged) {
      await reconcile(staged, null);
      await db.runAsync('DELETE FROM study_host_attempt WHERE scope = ? AND staged = 0', scopeId);
      await db.runAsync('UPDATE study_host_attempt SET staged = 0 WHERE scope = ? AND staged = ?',
        scopeId, staged);
      if (table === POSITION_V2) {
        // Marks are permanent; a direct tutor ACK may be newer than the snapshot.
        await db.runAsync(`
          INSERT OR IGNORE INTO study_tutor_exposure
            (scope, staged, courseId, courseRevision, exerciseId)
          SELECT scope, 0, courseId, courseRevision, exerciseId
          FROM study_tutor_exposure WHERE scope = ? AND staged = 1
        `, scopeId);
        await db.runAsync('DELETE FROM study_tutor_exposure WHERE scope = ? AND staged = 1', scopeId);
      }
    }
    await db.runAsync(`
      UPDATE ${table} SET checkpoint = ?, cursor = NULL, resetting = 0 WHERE scope = ?
    `, checkpoint, scopeId);
  };

  const applyPage = (table: PositionTable, params: StudySyncParams, page: Page | PageV2) =>
    transaction(async () => {
      const position = await readPosition(table);
      if (!matchesPosition(position, params)) return false;
      // v1 and v2 never consume one another's unfinished snapshots.
      const staged = stageOf(table, position.resetting);
      const records: readonly (ConfirmedStudyAttempt | StudySyncRecord)[] =
        'records' in page ? page.records : page.attempts;
      for (const record of records) await storeRecord(staged, record);
      if ('nextCursor' in page) {
        await db.runAsync(`UPDATE ${table} SET cursor = ? WHERE scope = ?`, page.nextCursor, scopeId);
      } else {
        await commitSnapshot(table, staged, page.checkpoint);
      }
      return true;
    });

  return {
    scopeId,
    close: () => serial(() => db.closeAsync()),
    saveDraft: ({ courseId, courseRevision, exerciseId, text, choiceId }: StudyDraft) =>
      serial(async () => {
        await db.runAsync(`
          INSERT INTO study_draft (scope, courseId, courseRevision, exerciseId, text, choiceId, unsubmitted)
          VALUES (?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT (scope, courseId, courseRevision, exerciseId)
          DO UPDATE SET text = excluded.text, choiceId = excluded.choiceId, unsubmitted = 1
        `, scopeId, courseId, courseRevision, exerciseId, text, choiceId ?? null);
      }),
    readDraft: ({ courseId, courseRevision, exerciseId }: StudyExercise) =>
      serial(async () => {
        const row = await db.getFirstAsync<{
          text: string; choiceId: string | null; unsubmitted: 0 | 1 | null;
        }>(`
          SELECT text, choiceId, unsubmitted FROM study_draft
          WHERE scope = ? AND courseId = ? AND courseRevision = ? AND exerciseId = ?
        `, scopeId, courseId, courseRevision, exerciseId);
        if (row === null) return null;
        const draft = { courseId, courseRevision, exerciseId, text: row.text };
        return row.choiceId === null ? draft : {
          ...draft, choiceId: row.choiceId,
          ...(row.unsubmitted === null ? {} : { unsubmitted: row.unsubmitted === 1 }),
        };
      }),
    deleteDraft: ({ courseId, courseRevision, exerciseId }: StudyExercise) =>
      serial(async () => {
        await db.runAsync(`
          DELETE FROM study_draft
          WHERE scope = ? AND courseId = ? AND courseRevision = ? AND exerciseId = ?
        `, scopeId, courseId, courseRevision, exerciseId);
      }),
    readResume: ({ courseId, courseRevision }) => serial(async () => {
      const row = await db.getFirstAsync<{ exerciseId: string }>(`
        SELECT exerciseId FROM study_resume
        WHERE scope = ? AND courseId = ? AND courseRevision = ?
      `, scopeId, courseId, courseRevision);
      return row?.exerciseId ?? null;
    }),
    saveResume: ({ courseId, courseRevision, exerciseId }) => serial(async () => {
      await db.runAsync(`
        INSERT INTO study_resume (scope, courseId, courseRevision, exerciseId)
        VALUES (?, ?, ?, ?)
        ON CONFLICT (scope, courseId, courseRevision)
        DO UPDATE SET exerciseId = excluded.exerciseId
      `, scopeId, courseId, courseRevision, exerciseId);
    }),
    enqueue: (submission: AttemptSubmission, localCheck: LocalCheck = null) => {
      const payload = encodeSubmission(submission);
      const { attemptId } = submission;
      return transaction(async () => {
        const local = await db.getFirstAsync<Omit<LocalRow, 'localCheck'>>(`
          SELECT submission, outcome, conflict FROM study_local_attempt
          WHERE scope = ? AND attempt_id = ?
        `, scopeId, attemptId);
        if (local !== null) {
          if (local.submission !== payload || local.conflict !== null) return 'conflict';
          return local.outcome === null ? 'pending' : 'confirmed';
        }
        const host = await db.getFirstAsync<{ submission: string; outcome: string }>(`
          SELECT submission, outcome FROM study_host_attempt
          WHERE scope = ? AND staged = 0 AND attempt_id = ?
        `, scopeId, attemptId);
        const conflict = host !== null && host.submission !== payload;
        await db.runAsync(`
          INSERT INTO study_local_attempt
            (scope, attempt_id, submission, localCheck, outcome, conflict)
          VALUES (?, ?, ?, ?, ?, ?)
        `, scopeId, attemptId, payload, localCheck,
        conflict ? null : host?.outcome ?? null,
        conflict ? 'submission_mismatch' : null);
        if (conflict) return 'conflict';
        await db.runAsync(`
          UPDATE study_draft SET unsubmitted = 0
          WHERE scope = ? AND courseId = ? AND courseRevision = ?
            AND exerciseId = ? AND choiceId = ?
        `, scopeId, submission.courseId, submission.courseRevision,
        submission.exerciseId, submission.answer.choiceId);
        return host === null ? 'pending' : 'confirmed';
      });
    },
    snapshotPending: () => readPending(PENDING_LIMIT),
    listPending: () => readPending(-1),
    listConflicts: () => serial(async () => {
      const rows = await db.getAllAsync<
        Pick<LocalRow, 'submission' | 'localCheck'> & { conflict: Conflict }
      >(`
        SELECT submission, localCheck, conflict FROM study_local_attempt
        WHERE scope = ? AND conflict IS NOT NULL ORDER BY enqueue_order
      `, scopeId);
      return rows.map(({ submission, localCheck, conflict }) => ({
        submission: JSON.parse(submission) as AttemptSubmission, localCheck, conflict,
      }));
    }),
    listConfirmed: () => serial(async (): Promise<ConfirmedStudyAttempt[]> => {
      const rows = await db.getAllAsync<{ submission: string; outcome: string }>(`
        SELECT local.submission, local.outcome FROM study_local_attempt AS local
        WHERE local.scope = ? AND local.outcome IS NOT NULL
        UNION ALL
        SELECT host.submission, host.outcome FROM study_host_attempt AS host
        WHERE host.scope = ? AND host.staged = 0 AND NOT EXISTS (
          SELECT 1 FROM study_local_attempt AS local
          WHERE local.scope = host.scope AND local.attempt_id = host.attempt_id
            AND local.outcome IS NOT NULL
        )
      `, scopeId, scopeId);
      return rows.map(({ submission, outcome }) => ({
        submission: JSON.parse(submission) as AttemptSubmission,
        outcome: JSON.parse(outcome) as Outcome,
      }));
    }),
    acknowledge: (submission: AttemptSubmission, outcome: Outcome) => {
      const payload = encodeSubmission(submission);
      const encodedOutcome = JSON.stringify(outcome);
      return transaction(async () => {
        await db.runAsync(`
          UPDATE study_local_attempt SET outcome = ?
          WHERE scope = ? AND submission = ? AND attempt_id = ?
            AND outcome IS NULL AND conflict IS NULL
        `, encodedOutcome, scopeId, payload, submission.attemptId);
      });
    },
    quarantine: (submission: AttemptSubmission, conflict: Conflict) => {
      const payload = encodeSubmission(submission);
      return serial(async () => {
        await db.runAsync(`
          UPDATE study_local_attempt SET conflict = ?
          WHERE scope = ? AND submission = ? AND attempt_id = ?
            AND outcome IS NULL AND conflict IS NULL
        `, conflict, scopeId, payload, submission.attemptId);
      });
    },
    syncPosition: () => serial(async () => nextParams(await readPosition(POSITION_V1))),
    beginReset: (params) => reset(POSITION_V1, params),
    applyPage: (params, page) => applyPage(POSITION_V1, params, page),
    syncPositionV2: () => serial(async () => nextParams(await readPosition(POSITION_V2))),
    beginResetV2: (params) => reset(POSITION_V2, params),
    applyPageV2: (params, page) => applyPage(POSITION_V2, params, page),
    listTutorExposure: () => serial(async () => (await db.getAllAsync<StudyExercise>(`
      SELECT courseId, courseRevision, exerciseId FROM study_tutor_exposure
      WHERE scope = ? AND staged = 0 ORDER BY courseId, courseRevision, exerciseId
    `, scopeId)).map((exercise) => ({ ...exercise }))),
    recordTutorExposure: (exercise) => serial(() => insertExposure(exercise, 0)),
  };
};
