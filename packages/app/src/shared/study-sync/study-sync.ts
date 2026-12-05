import type {
  LearningHostClient,
  StudySyncParams,
  SubmitAttemptReply,
  SyncStudyReply,
  SyncStudyV2Reply,
} from '@ophion/client';
import type { PendingStudyAttempt, StudyStore } from './study-store';

export interface StudyConnection {
  /** Local profile ID resolved from the verified host learner association. */
  readonly scopeId: string;
  readonly client: Pick<LearningHostClient, 'submitAttempt' | 'syncStudy' | 'close'>;
}

export interface StudyConnectionV2 {
  readonly scopeId: string;
  readonly client: Pick<LearningHostClient, 'submitAttempt' | 'syncStudyV2' | 'close'>;
}

type SubmitClient = StudyConnectionV2['client'] | StudyConnection['client'];

export interface StudySyncOptions {
  submitTimeoutMs?: number;
}

type SubmitFailure = Exclude<SubmitAttemptReply, { kind: 'result' }> |
  { kind: 'timeout' };
type PullFailure = Exclude<SyncStudyReply | SyncStudyV2Reply, { kind: 'result' }>;

export type StudySyncRun =
  | { kind: 'complete' }
  | { kind: 'busy' | 'scope_mismatch' | 'position_changed' }
  | { kind: 'submit_failed'; reply: SubmitFailure; pullFailure?: PullFailure }
  | { kind: 'pull_failed'; reply: PullFailure };

const DEFAULT_SUBMIT_TIMEOUT_MS = 15_000;
const activeScopes = new Set<string>();

const submitWithDeadline = async (
  client: SubmitClient,
  submission: PendingStudyAttempt['submission'],
  timeoutMs: number,
): Promise<SubmitAttemptReply | { kind: 'timeout' }> => {
  // React Native may supply a Promise polyfill without withResolvers().
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<{ kind: 'timeout' }>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
  });
  try {
    const reply = await Promise.race([client.submitAttempt(submission), deadline]);
    if (reply.kind === 'timeout') client.close();
    return reply;
  } finally {
    clearTimeout(timer);
  }
};

const upload = async (
  store: StudyStore,
  client: SubmitClient,
  timeoutMs: number,
): Promise<SubmitFailure | null> => {
  const pending = await store.snapshotPending();
  for (const { submission } of pending) {
    const reply = await submitWithDeadline(client, submission, timeoutMs);
    if (reply.kind === 'result') {
      if (reply.result.attemptId !== submission.attemptId) {
        client.close();
        return { kind: 'protocol_error', message: 'Mismatched attempt ACK ID' };
      }
      await store.acknowledge(submission, reply.result.outcome);
    } else if (reply.kind === 'invalid_submission') {
      await store.quarantine(submission, reply.kind);
    } else if (reply.kind === 'request_failed' && !reply.error.canRetry) {
      await store.quarantine(submission, reply.error.code);
    } else {
      return reply;
    }
  }
  return null;
};

const requiresReset = (reply: PullFailure): boolean =>
  reply.kind === 'request_failed' && reply.error.code === 'sync_reset_required';

type Position = StudySyncParams;
type SyncPage = Extract<SyncStudyReply | SyncStudyV2Reply, { kind: 'result' }>['result'];

type PullStep =
  | { readonly done: true }
  | {
      readonly done: false;
      readonly params: Position;
      readonly freshAfterCursor: boolean;
    };

const pageCursorStalled = (params: Position, page: SyncPage) =>
  'cursor' in params && 'nextCursor' in page && page.nextCursor === params.cursor;

const nextPull = (
  page: SyncPage,
  freshAfterCursor: boolean,
): PullStep => {
  if ('nextCursor' in page) {
    return { done: false, params: { cursor: page.nextCursor }, freshAfterCursor };
  }
  if (!freshAfterCursor) return { done: true };
  return { done: false, params: { checkpoint: page.checkpoint }, freshAfterCursor: false };
};

const pull = async <Page extends SyncPage>(
  client: SubmitClient,
  request: (params: Position) => Promise<{ kind: 'result'; result: Page } | PullFailure>,
  readPosition: () => Promise<Position>,
  beginReset: (params: Position) => Promise<boolean>,
  applyPage: (params: Position, page: Page) => Promise<boolean>,
): Promise<StudySyncRun> => {
  let params = await readPosition();
  let freshAfterCursor = 'cursor' in params;
  let didReset = false;
  for (;;) {
    const reply = await request(params);
    if (reply.kind !== 'result') {
      if (didReset || !requiresReset(reply)) {
        return { kind: 'pull_failed', reply };
      }
      if (!await beginReset(params)) return { kind: 'position_changed' };
      didReset = true;
      params = { checkpoint: null };
      continue;
    }

    const page = reply.result;
    if (pageCursorStalled(params, page)) {
      client.close();
      return {
        kind: 'pull_failed',
        reply: { kind: 'protocol_error', message: 'Study sync cursor did not advance' },
      };
    }
    if (!await applyPage(params, page)) return { kind: 'position_changed' };
    const step = nextPull(page, freshAfterCursor);
    if (step.done) return { kind: 'complete' };
    params = step.params;
    freshAfterCursor = step.freshAfterCursor;
  }
};

/** One bounded outbox snapshot, then catch up the host projection. */
const run = async (
  store: StudyStore,
  { scopeId, client }: StudyConnection | StudyConnectionV2,
  pullPages: () => Promise<StudySyncRun>,
  { submitTimeoutMs = DEFAULT_SUBMIT_TIMEOUT_MS }: StudySyncOptions,
): Promise<StudySyncRun> => {
  if (scopeId !== store.scopeId) return { kind: 'scope_mismatch' };
  if (activeScopes.has(scopeId)) return { kind: 'busy' };
  activeScopes.add(scopeId);
  try {
    const submitFailure = await upload(store, client, submitTimeoutMs);
    if (submitFailure !== null && submitFailure.kind !== 'request_failed') {
      return { kind: 'submit_failed', reply: submitFailure };
    }
    const result = await pullPages();
    if (submitFailure === null || result.kind === 'position_changed') return result;
    return result.kind === 'pull_failed'
      ? { kind: 'submit_failed', reply: submitFailure, pullFailure: result.reply }
      : { kind: 'submit_failed', reply: submitFailure };
  } finally {
    activeScopes.delete(scopeId);
  }
};

export const runStudySync = (store: StudyStore, connection: StudyConnection, options: StudySyncOptions = {}) =>
  run(store, connection, () => pull(connection.client, (params) => connection.client.syncStudy(params),
    store.syncPosition, store.beginReset, store.applyPage), options);

export const runStudySyncV2 = (store: StudyStore, connection: StudyConnectionV2, options: StudySyncOptions = {}) =>
  run(store, connection, () => pull(connection.client, (params) => connection.client.syncStudyV2(params),
    store.syncPositionV2, store.beginResetV2, store.applyPageV2), options);
