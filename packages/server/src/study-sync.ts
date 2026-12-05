import { createHmac, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AttemptOutcome,
  AttemptSubmission,
  StudySyncRequest,
  StudySyncResponse,
  StudySyncRecord,
  StudySyncV2Request,
  StudySyncV2Response,
} from '@ophion/protocol';

const MAX_PAGE_RECORDS = 64;
const MAX_RESPONSE_BYTES = 65_536;
const POSITION_BYTES = 16;
const TOKEN_BYTES = POSITION_BYTES + 32;

type SyncNamespace = 'study.sync.v1' | 'study.sync.v2';
type TokenRole = 'checkpoint' | 'cursor';
interface Position {
  after: bigint;
  through: bigint;
}

export interface StoredAttempt {
  submission: string;
  status: AttemptOutcome['status'];
  earnedCredit: 0 | 1;
}

interface SyncRow extends Omit<StoredAttempt, 'earnedCredit'> {
  sync_seq: bigint;
  earnedCredit: 0n | 1n;
}

interface ExposureSyncRow {
  sync_seq: bigint;
  submission: null;
  courseId: string;
  courseRevision: string;
  exerciseId: string;
}

export const prepareStudySequence = (db: DatabaseSync) => db.prepare(`
  UPDATE study_sync_history SET last_seq = last_seq + 1
`);

export const storedOutcome = (
  status: AttemptOutcome['status'], earnedCredit: boolean,
): AttemptOutcome => status === 'passed' ? { status, earnedCredit } : { status };

const sign = (
  key: Uint8Array, namespace: SyncNamespace, learnerId: string,
  role: TokenRole, position: Buffer,
): Buffer => createHmac('sha256', key)
  .update(JSON.stringify([namespace, learnerId, role]))
  .update(position)
  .digest();

const encode = (
  key: Uint8Array, namespace: SyncNamespace, learnerId: string,
  role: TokenRole, after: bigint, through: bigint,
): string => {
  const token = Buffer.allocUnsafe(TOKEN_BYTES);
  token.writeBigInt64BE(after, 0);
  token.writeBigInt64BE(through, 8);
  sign(key, namespace, learnerId, role, token.subarray(0, POSITION_BYTES))
    .copy(token, POSITION_BYTES);
  return token.toString('base64url');
};

const decode = (
  key: Uint8Array, namespace: SyncNamespace, learnerId: string,
  role: TokenRole, value: string,
): Position | null => {
  const token = Buffer.from(value, 'base64url');
  if (token.length !== TOKEN_BYTES || token.toString('base64url') !== value) return null;
  const position = token.subarray(0, POSITION_BYTES);
  const signature = sign(key, namespace, learnerId, role, position);
  if (!timingSafeEqual(token.subarray(POSITION_BYTES), signature)) return null;
  return { after: position.readBigInt64BE(0), through: position.readBigInt64BE(8) };
};

const resetRequired = {
  ok: false,
  error: {
    code: 'sync_reset_required',
    message: 'Restart study sync with a null checkpoint',
    canRetry: false,
  },
} as const;

export const prepareStudySync = (db: DatabaseSync, key: Uint8Array) => {
  const highWater = db.prepare(`
    SELECT COALESCE(MAX(sync_seq), 0) AS seq FROM attempts WHERE learner_id = ?
  `);
  highWater.setReadBigInts(true);
  const entries = db.prepare(`
    SELECT attempts.sync_seq, attempts.submission, attempts.status,
           (attempt_credits.attempt_id IS NOT NULL) AS earnedCredit
    FROM attempts LEFT JOIN attempt_credits USING (learner_id, attempt_id)
    WHERE attempts.learner_id = ? AND attempts.sync_seq > ? AND attempts.sync_seq <= ?
    ORDER BY attempts.sync_seq
    LIMIT ${MAX_PAGE_RECORDS + 1}
  `);
  entries.setReadBigInts(true);

  return (learnerId: string, request: StudySyncRequest): StudySyncResponse => {
    const { version, method, requestId, params } = request;
    const response = { version, kind: 'response', method, requestId } as const;
    const role = 'cursor' in params ? 'cursor' : 'checkpoint';
    const token = 'cursor' in params ? params.cursor : params.checkpoint;
    const position = token === null
      ? { after: 0n, through: 0n }
      : decode(key, 'study.sync.v1', learnerId, role, token);
    if (!position) return { ...response, ...resetRequired };

    let { through } = position;
    if (role === 'checkpoint') {
      const high = highWater.get(learnerId) as { seq: bigint };
      through = high.seq;
    }
    const checkpoint = encode(key, 'study.sync.v1', learnerId, 'checkpoint', through, through);
    const attempts: { submission: AttemptSubmission; outcome: AttemptOutcome }[] = [];
    const success = { ...response, ok: true } as const;
    // Both token fields have the same JSON width; every token is fixed-width.
    let sizeBytes = Buffer.byteLength(JSON.stringify({
      ...success, result: { attempts, checkpoint },
    }));
    let last = position.after;
    const rows = entries.iterate(learnerId, last, through) as Iterable<SyncRow>;
    for (const row of rows) {
      const outcome = storedOutcome(row.status, row.earnedCredit === 1n);
      // Submission is already canonical JSON; account for the wrapper and comma.
      const addedBytes = Buffer.byteLength(row.submission) + Buffer.byteLength(
        `{"submission":,"outcome":${JSON.stringify(outcome)}}`,
      ) + Number(attempts.length !== 0);
      if (attempts.length === MAX_PAGE_RECORDS ||
          sizeBytes + addedBytes > MAX_RESPONSE_BYTES) {
        // A submission accepted by the write/migration limit always fits on its own.
        if (attempts.length === 0) throw new Error('Stored attempt cannot fit a study page');
        const nextCursor = encode(key, 'study.sync.v1', learnerId, 'cursor', last, through);
        return { ...success, result: { attempts, nextCursor } };
      }
      attempts.push({ submission: JSON.parse(row.submission) as AttemptSubmission, outcome });
      sizeBytes += addedBytes;
      last = row.sync_seq;
    }
    return { ...success, result: { attempts, checkpoint } };
  };
};

export const prepareStudySyncV2 = (db: DatabaseSync, key: Uint8Array) => {
  const highWater = db.prepare(`
    SELECT MAX(
      COALESCE((SELECT MAX(sync_seq) FROM attempts WHERE learner_id = ?), 0),
      COALESCE((SELECT MAX(sync_seq) FROM tutor_assistance WHERE learner_id = ?), 0)
    ) AS seq
  `);
  highWater.setReadBigInts(true);
  // UNION ALL merges the two learner/sequence index ranges in sequence order.
  const entries = db.prepare(`
    SELECT a.sync_seq, a.submission, a.status,
           (c.attempt_id IS NOT NULL) AS earnedCredit,
           NULL AS courseId, NULL AS courseRevision, NULL AS exerciseId
    FROM attempts a INDEXED BY attempts_learner_sync_seq
    LEFT JOIN attempt_credits c USING (learner_id, attempt_id)
    WHERE a.learner_id = ? AND a.sync_seq > ? AND a.sync_seq <= ?
    UNION ALL
    SELECT sync_seq, NULL, NULL, NULL, course_id, course_revision, exercise_id
    FROM tutor_assistance INDEXED BY tutor_assistance_learner_sync_seq
    WHERE learner_id = ? AND sync_seq > ? AND sync_seq <= ?
    ORDER BY sync_seq
    LIMIT ${MAX_PAGE_RECORDS + 1}
  `);
  entries.setReadBigInts(true);

  return (learnerId: string, request: StudySyncV2Request): StudySyncV2Response => {
    const { version, method, requestId, params } = request;
    const response = { version, kind: 'response', method, requestId } as const;
    const role = 'cursor' in params ? 'cursor' : 'checkpoint';
    const token = 'cursor' in params ? params.cursor : params.checkpoint;
    const position = token === null
      ? { after: 0n, through: 0n }
      : decode(key, method, learnerId, role, token);
    if (!position) return { ...response, ...resetRequired };

    const { after } = position;
    let { through } = position;
    if (role === 'checkpoint') {
      const high = highWater.get(learnerId, learnerId) as { seq: bigint };
      through = high.seq;
    }
    const checkpoint = encode(key, method, learnerId, 'checkpoint', through, through);
    const records: StudySyncRecord[] = [];
    const success = { ...response, ok: true } as const;
    // Both token fields and all tokens have the same encoded width.
    let sizeBytes = Buffer.byteLength(JSON.stringify({
      ...success, result: { records, checkpoint },
    }));
    let last = after;
    const rows = entries.iterate(learnerId, after, through, learnerId, after, through) as
      Iterable<SyncRow | ExposureSyncRow>;
    for (const row of rows) {
      if (records.length === MAX_PAGE_RECORDS) break;
      const record: StudySyncRecord = row.submission === null ? {
        kind: 'tutor_exposure', courseId: row.courseId,
        courseRevision: row.courseRevision, exerciseId: row.exerciseId,
      } : {
        kind: 'attempt', submission: JSON.parse(row.submission) as AttemptSubmission,
        outcome: storedOutcome(row.status, row.earnedCredit === 1n),
      };
      const addedBytes = Buffer.byteLength(JSON.stringify(record)) + Number(records.length !== 0);
      if (sizeBytes + addedBytes > MAX_RESPONSE_BYTES) {
        if (records.length === 0) throw new Error('Stored record cannot fit a study page');
        break;
      }
      records.push(record);
      sizeBytes += addedBytes;
      last = row.sync_seq;
    }
    if (last < through) {
      const nextCursor = encode(key, method, learnerId, 'cursor', last, through);
      return { ...success, result: { records, nextCursor } };
    }
    return { ...success, result: { records, checkpoint } };
  };
};
