import { DatabaseSync } from 'node:sqlite';
import type {
  AttemptOutcome,
  AttemptSubmission,
  AttemptSubmitRequest,
  AttemptSubmitResponse,
  StudySyncRequest,
  StudySyncResponse,
  StudySyncV2Request,
  StudySyncV2Response,
} from '@ophion/protocol';
import {
  initializeStudyStorage,
  MAX_SUBMISSION_BYTES,
  type AttemptServiceOptions,
} from './study-storage.ts';
import {
  prepareStudySequence, prepareStudySync, prepareStudySyncV2, storedOutcome, type StoredAttempt,
} from './study-sync.ts';
import type { TutorModelAdapter } from './ollama-tutor.ts';
import { prepareTutorService, type TutorService } from './tutor-service.ts';

export { attachAttemptWebSocket } from './attempt-websocket.ts';
export { startAuthenticatedHost, type AuthenticatedHostOptions } from './authenticated-host.ts';
export type { AttemptServiceOptions } from './study-storage.ts';

export interface AttemptService {
  submit(learnerId: string, request: AttemptSubmitRequest): AttemptSubmitResponse;
  sync(learnerId: string, request: StudySyncRequest): StudySyncResponse;
  syncV2(learnerId: string, request: StudySyncV2Request): StudySyncV2Response;
  tutor?: TutorService;
  close(): void;
}

type ChoiceSelection = Readonly<
  Pick<AttemptSubmission, 'courseId' | 'courseRevision' | 'exerciseId'> &
    Pick<AttemptSubmission['answer'], 'choiceId'>
>;

export interface AttemptServiceDependencies {
  // Resolve criteria for this exact revision, then run the shared checker.
  checkChoice(selection: ChoiceSelection): { status: AttemptOutcome['status'] };
  // Synchronous decision only; the service persists the credit.
  shouldAwardCredit(learnerId: string, selection: ChoiceSelection): boolean;
  tutor?: {
    adapter?: TutorModelAdapter;
    providerLabel?: string;
    onError?: () => void;
  };
}

const serializeSubmission = (params: AttemptSubmission): string =>
  JSON.stringify({
    attemptId: params.attemptId,
    courseId: params.courseId,
    courseRevision: params.courseRevision,
    exerciseId: params.exerciseId,
    answeredAt: params.answeredAt,
    answer: { kind: params.answer.kind, choiceId: params.answer.choiceId },
  } satisfies AttemptSubmission);

export const openAttemptService = (
  path: string,
  { checkChoice, shouldAwardCredit, tutor }: AttemptServiceDependencies,
  options: AttemptServiceOptions = {},
): AttemptService => {
  const db = new DatabaseSync(path);
  try {
    const signingKey = initializeStudyStorage(db, options);
    const sync = prepareStudySync(db, signingKey);
    const syncV2 = prepareStudySyncV2(db, signingKey);
    const findAttempt = db.prepare(`
      SELECT attempts.submission, attempts.status,
             (attempt_credits.attempt_id IS NOT NULL) AS earnedCredit
      FROM attempts LEFT JOIN attempt_credits USING (learner_id, attempt_id)
      WHERE attempts.learner_id = ? AND attempts.attempt_id = ?
    `);
    const insertAttempt = db.prepare(`
      INSERT INTO attempts (learner_id, attempt_id, submission, status, sync_seq)
      VALUES (?, ?, ?, ?, (SELECT last_seq FROM study_sync_history))
    `);
    const allocateSequence = prepareStudySequence(db);
    const insertCredit = db.prepare(`
      INSERT INTO attempt_credits (learner_id, attempt_id) VALUES (?, ?)
    `);
    const assisted = db.prepare(`
      SELECT 1 FROM tutor_assistance
      WHERE learner_id = ? AND course_id = ? AND course_revision = ? AND exercise_id = ?
    `);
    const tutorService = tutor && prepareTutorService(
      db, findAttempt, tutor.adapter, tutor.providerLabel, tutor.onError,
    );

    return {
      sync,
      syncV2,
      tutor: tutorService,
      // learnerId comes from the authenticated session, not the wire payload.
      submit(learnerId: string, request: AttemptSubmitRequest): AttemptSubmitResponse {
        const { params, requestId, method, version } = request;
        const { attemptId, courseId, courseRevision, exerciseId, answer } = params;
        const submission = serializeSubmission(params);
        const response = { version, kind: 'response', requestId, method } as const;
        if (Buffer.byteLength(submission) > MAX_SUBMISSION_BYTES) {
          return {
            ...response,
            ok: false,
            error: {
              code: 'invalid_request',
              message: 'Attempt submission exceeds 16384 UTF-8 bytes',
              canRetry: false,
            },
          };
        }

        // Lock before the lookup so another connection cannot win mid-check.
        db.exec('BEGIN IMMEDIATE');
        try {
          const stored = findAttempt.get(learnerId, attemptId) as
            | StoredAttempt
            | undefined;
          if (stored && stored.submission !== submission) {
            db.exec('COMMIT');
            return {
              ...response,
              ok: false,
              error: {
                code: 'attempt_conflict',
                message: 'Attempt ID already used for a different submission',
                canRetry: false,
              },
            };
          }

          let status: AttemptOutcome['status'];
          let earnedCredit: boolean;
          if (stored) {
            status = stored.status;
            earnedCredit = stored.earnedCredit === 1;
          } else {
            const selection = {
              courseId, courseRevision, exerciseId, choiceId: answer.choiceId,
            };
            ({ status } = checkChoice(selection));
            earnedCredit = status === 'passed' &&
              !assisted.get(learnerId, courseId, courseRevision, exerciseId) &&
              shouldAwardCredit(learnerId, selection);
            allocateSequence.run();
            insertAttempt.run(learnerId, attemptId, submission, status);
            if (earnedCredit) insertCredit.run(learnerId, attemptId);
          }

          const outcome = storedOutcome(status, earnedCredit);
          db.exec('COMMIT');
          return { ...response, ok: true, result: { attemptId, outcome } };
        } catch (error) {
          if (db.isTransaction) db.exec('ROLLBACK');
          throw error;
        }
      },
      close() {
        tutorService?.close();
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
};
