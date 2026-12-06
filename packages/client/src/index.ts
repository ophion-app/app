import { pairingTransport } from '#pairing-transport';
import {
  attemptSubmitRequestSchema,
  attemptSubmitResponseSchema,
  studySyncRequestSchema,
  studySyncResponseSchema,
  studySyncV2RequestSchema,
  studySyncV2ResponseSchema,
  tutorClarifyRequestSchema,
  tutorClarifyResponseSchema,
  tutorEventSchema,
  tutorGetRequestSchema,
  tutorGetResponseSchema,
  tutorModelsRequestSchema,
  tutorModelsResponseSchema,
  tutorStartRequestSchema,
  tutorStartResponseSchema,
  type AttemptSubmission,
  type AttemptSubmitResponse,
  type StudySyncRequest,
  type StudySyncResponse,
  type StudySyncV2Request,
  type StudySyncV2Response,
  type TutorAnchor,
  type TutorClarifyRequest,
  type TutorClarifyResponse,
  type TutorDialogue,
  type TutorEvent,
  type TutorGetRequest,
  type TutorGetResponse,
  type TutorModelsRequest,
  type TutorModelsResponse,
  type TutorStartRequest,
  type TutorStartResponse,
} from '@ophion/protocol';

export type { AttemptSubmission } from '@ophion/protocol';
export type {
  StudySyncRecord,
  TutorAnchor,
  TutorDeltaEvent,
  TutorDialogue,
  TutorEvent,
  TutorModel,
  TutorSettledEvent,
  TutorTurn,
} from '@ophion/protocol';
export { createTutorPreview, reduceTutorPreview } from './tutor-preview.ts';
export type { TutorPreview, TutorPreviewKey } from './tutor-preview.ts';

type AttemptResult = Extract<AttemptSubmitResponse, { ok: true }>['result'];
type RequestFailure = Extract<AttemptSubmitResponse, { ok: false }>['error'];

export type SubmitAttemptReply =
  | { kind: 'result'; result: AttemptResult }
  | { kind: 'request_failed'; error: RequestFailure }
  | { kind: 'invalid_submission' }
  | { kind: 'offline' }
  | { kind: 'disconnected' }
  | { kind: 'protocol_error'; message: string };

export type StudySyncParams = StudySyncRequest['params'];
export type StudySyncV2Params = StudySyncV2Request['params'];

type StudySyncReply<R extends StudySyncResponse | StudySyncV2Response> =
  | { kind: 'result'; result: Extract<R, { ok: true }>['result'] }
  | { kind: 'request_failed'; error: Extract<R, { ok: false }>['error'] }
  | { kind: 'invalid_params' }
  | { kind: 'offline' }
  | { kind: 'disconnected' }
  | { kind: 'timeout' }
  | { kind: 'protocol_error'; message: string };

export type SyncStudyReply = StudySyncReply<StudySyncResponse>;
export type SyncStudyV2Reply = StudySyncReply<StudySyncV2Response>;

export interface SyncStudyOptions {
  /** Local wait bound; the socket stays open for a later call. */
  timeoutMs?: number;
}

export interface TutorCallOptions {
  /** Local wait bound; does not cancel a durable tutor operation. */
  timeoutMs?: number;
}

export type TutorModelsParams = TutorModelsRequest['params'];
export type TutorStartParams = TutorStartRequest['params'];
export type TutorClarifyParams = TutorClarifyRequest['params'];
export type TutorGetParams = TutorGetRequest['params'];

type TutorReply<R extends TutorResponse> =
  | { kind: 'result'; result: Extract<R, { ok: true }>['result'] }
  | { kind: 'request_failed'; error: Extract<R, { ok: false }>['error'] }
  | { kind: 'invalid_params' }
  | { kind: 'offline' }
  | { kind: 'disconnected' }
  | { kind: 'timeout' }
  | { kind: 'protocol_error'; message: string };

export type TutorModelsReply = TutorReply<TutorModelsResponse>;
export type TutorStartReply = TutorReply<TutorStartResponse>;
export type TutorClarifyReply = TutorReply<TutorClarifyResponse>;
export type TutorGetReply = TutorReply<TutorGetResponse>;

export interface LearningHostClient {
  /** Sends once; the caller owns the payload and any retry. */
  submitAttempt(submission: AttemptSubmission): Promise<SubmitAttemptReply>;
  /** Requests one study-sync page; the caller owns cursors and retry. */
  syncStudy(
    params: StudySyncParams,
    options?: SyncStudyOptions,
  ): Promise<SyncStudyReply>;
  /** Requests one v2 page. Use only v2 tokens; never retries or falls back. */
  syncStudyV2(
    params: StudySyncV2Params,
    options?: SyncStudyOptions,
  ): Promise<SyncStudyV2Reply>;
  /** Tutor calls require a connection from connectPairedLearningHost. */
  tutorModels(
    params: TutorModelsParams,
    options?: TutorCallOptions,
  ): Promise<TutorModelsReply>;
  /** Caller persists operationId and obtains exact model consent before send. */
  tutorStart(
    params: TutorStartParams,
    options?: TutorCallOptions,
  ): Promise<TutorStartReply>;
  /** Sends once with caller-owned operationId and explicit clarification consent. */
  tutorClarify(
    params: TutorClarifyParams,
    options?: TutorCallOptions,
  ): Promise<TutorClarifyReply>;
  /** Reads the durable snapshot after a gap, settlement, or reconnect. */
  tutorGet(
    params: TutorGetParams,
    options?: TutorCallOptions,
  ): Promise<TutorGetReply>;
  /** Subscribe before sending to see pre-ACK events. Cleared on close. */
  subscribeTutorEvents(listener: (event: TutorEvent) => void): () => void;
  /** Closes the socket and marks unacknowledged calls as disconnected. */
  close(): void;
}

export class LearningHostConnectionError extends Error {
  override name = 'LearningHostConnectionError';
}

export interface LearningHostIdentity {
  readonly hostId: string;
  readonly learnerScope: string;
}

export interface LearningHostAssociation {
  readonly credential: string;
  readonly identity: LearningHostIdentity;
}

export interface PairedDevice extends LearningHostAssociation {
  readonly deviceId: string;
}

export interface LearningHostHandshakeOptions {
  /** Pass React Native Platform.OS. Only stock iOS transport is supported. */
  readonly platform?: string;
}

const handshakeMessages = {
  invalid_url: 'Expected a WebSocket origin with TLS outside loopback',
  invalid_token: 'Invalid learning host token',
  timeout: 'Learning host handshake timed out',
  rejected: 'Learning host rejected the handshake',
  invalid_response: 'Invalid learning host handshake response',
  identity_mismatch: 'Learning host identity does not match the association',
  connection_failed: 'Learning host connection lost during the handshake',
  unsupported_transport: 'Learning host pairing is unavailable on this transport',
} as const;

export class LearningHostHandshakeError extends LearningHostConnectionError {
  override name = 'LearningHostHandshakeError';
  readonly code: keyof typeof handshakeMessages;

  constructor(code: keyof typeof handshakeMessages) {
    super(handshakeMessages[code]);
    this.code = code;
  }
}

type TutorResponse = TutorModelsResponse | TutorStartResponse |
  TutorClarifyResponse | TutorGetResponse;

type HostResponse = AttemptSubmitResponse | StudySyncResponse |
  StudySyncV2Response | TutorResponse;

type PendingRequest = {
  method: HostResponse['method'];
  receive(payload: unknown): boolean;
  fail(failure: TransportFailure): void;
};

type TransportFailure =
  | { kind: 'disconnected' }
  | { kind: 'protocol_error'; message: string };

type Schema<T> = {
  safeParse(payload: unknown): { success: true; data: T } | { success: false };
};

const MAX_HOST_FRAME_BYTES = 65_536;
const REQUEST_TIMEOUT_MS = 15_000;
const RESPONSE_METHODS = {
  'attempt.submit': true,
  'study.sync': true,
  'study.sync.v2': true,
  'tutor.models': true,
  'tutor.start': true,
  'tutor.clarify': true,
  'tutor.get': true,
} satisfies Record<HostResponse['method'], true>;
const timeoutReply = { kind: 'timeout' } as const;

// First-message contract for /pair and /study on the real host.
const FIRST_FRAME_BYTES = 1024;
const HANDSHAKE_TIMEOUT_MS = 5000;
const OFFER_SECRET = /^op1_[A-Za-z0-9_-]{43}$/;
const DEVICE_CREDENTIAL = /^od1_[A-Za-z0-9_-]{43}$/;
const HOST_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

let nextRequestId = 0;

const utf8ByteLength = (text: string): number => {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
};

const invalidResponse = {
  kind: 'protocol_error', message: 'Invalid host response',
} as const;

const readFrame = (frame: unknown): unknown => {
  if (typeof frame !== 'string' || frame.length > MAX_HOST_FRAME_BYTES ||
    utf8ByteLength(frame) > MAX_HOST_FRAME_BYTES) return null;
  try {
    return JSON.parse(frame);
  } catch {
    return null;
  }
};

const matchesAnchor = (left: TutorAnchor, right: TutorAnchor): boolean =>
  left.attemptId === right.attemptId && left.courseId === right.courseId &&
  left.courseRevision === right.courseRevision &&
  left.exerciseId === right.exerciseId;

const matchesMutation = (
  dialogue: TutorDialogue,
  params: TutorStartParams | TutorClarifyParams,
  operationId: string | undefined,
): boolean => matchesAnchor(dialogue.anchor, params.anchor) &&
  operationId === params.operationId &&
  dialogue.model.providerId === params.consent.providerId &&
  dialogue.model.modelId === params.consent.modelId;

const createLearningHostClient = (
  socket: WebSocket,
  isPaired: boolean,
): LearningHostClient => {
  const pending = new Map<string, PendingRequest>();
  type TutorListener = (event: TutorEvent) => void;
  const eventSubscriptions = new Set<TutorListener>();

  const finish = (failure: TransportFailure) => {
    socket.removeEventListener('error', onDisconnect);
    socket.removeEventListener('message', onMessage);
    socket.removeEventListener('close', onDisconnect);
    eventSubscriptions.clear();
    for (const request of pending.values()) request.fail(failure);
    pending.clear();
    if (socket.readyState < WebSocket.CLOSING) socket.close();
  };

  const onDisconnect = () => finish({ kind: 'disconnected' });

  const onMessage = (event: MessageEvent<unknown>) => {
    const payload = readFrame(event.data);
    if (typeof payload !== 'object' || payload === null || !('kind' in payload)) {
      finish(invalidResponse);
      return;
    }
    if (payload.kind === 'event') {
      const parsed = tutorEventSchema.safeParse(payload);
      if (!parsed.success) {
        finish(invalidResponse);
      } else if (isPaired) {
        for (const listener of [...eventSubscriptions]) {
          if (!eventSubscriptions.has(listener)) continue;
          try {
            listener(parsed.data);
          } catch (error) {
            // Report listener bugs without aborting delivery to other subscribers.
            queueMicrotask(() => { throw error; });
          }
        }
      }
      return;
    }
    if (payload.kind !== 'response' || !('requestId' in payload) ||
      typeof payload.requestId !== 'string' || !('method' in payload) ||
      typeof payload.method !== 'string' ||
      !Object.hasOwn(RESPONSE_METHODS, payload.method)) {
      finish(invalidResponse);
      return;
    }
    const request = pending.get(payload.requestId);
    // A duplicate, stale, or other-method response settles nothing.
    if (!request || request.method !== payload.method) return;
    if (!request.receive(payload)) finish(invalidResponse);
  };

  const subscribeTutorEvents: LearningHostClient['subscribeTutorEvents'] = (listener) => {
    if (!isPaired || socket.readyState !== WebSocket.OPEN) return () => {};
    const subscription: TutorListener = (event) => listener(event);
    eventSubscriptions.add(subscription);
    return () => { eventSubscriptions.delete(subscription); };
  };

  const send = async <
    P, R, E, I extends 'invalid_params' | 'invalid_submission',
    T extends typeof timeoutReply = never,
  >(
    method: HostResponse['method'],
    params: P,
    requestSchema: Schema<{ params: P }>,
    responseSchema: Schema<{ ok: true; result: R } | { ok: false; error: E }>,
    invalid: { kind: I },
    timeout: { ms: number; reply: T } | null,
    matches?: (result: R, params: P) => boolean,
  ): Promise<
    { kind: 'result'; result: R } | { kind: 'request_failed'; error: E } |
    { kind: I } | { kind: 'offline' } | T | TransportFailure
  > => {
    if (socket.readyState !== WebSocket.OPEN) return { kind: 'offline' };
    const requestId = String(++nextRequestId);
    const parsed = requestSchema.safeParse({
      version: 1, kind: 'request', requestId, method, params,
    });
    if (!parsed.success) return invalid;
    const frame = JSON.stringify(parsed.data);

    // Stock React Native can supply a Promise without withResolvers().
    return new Promise((resolve) => {
      const timer = timeout === null ? undefined : setTimeout(() => {
        pending.delete(requestId);
        resolve(timeout.reply);
      }, timeout.ms);
      const clear = () => {
        clearTimeout(timer);
        pending.delete(requestId);
      };
      pending.set(requestId, {
        method,
        receive: (payload) => {
          const response = responseSchema.safeParse(payload);
          if (!response.success) return false;
          clear();
          if (!response.data.ok) {
            resolve({ kind: 'request_failed', error: response.data.error });
          } else if (matches && !matches(response.data.result, parsed.data.params)) {
            resolve({
              kind: 'protocol_error', message: 'Host result does not match request',
            });
          } else {
            resolve({ kind: 'result', result: response.data.result });
          }
          return true;
        },
        fail: (failure) => {
          clear();
          resolve(failure);
        },
      });
      try {
        socket.send(frame);
      } catch {
        finish({ kind: 'disconnected' });
      }
    });
  };

  const invalidParams = { kind: 'invalid_params' } as const;
  const offline = { kind: 'offline' } as const;
  const sendTutor = async <P, R, E>(
    method: TutorResponse['method'],
    params: P,
    requestSchema: Schema<{ params: P }>,
    responseSchema: Schema<{ ok: true; result: R } | { ok: false; error: E }>,
    options?: TutorCallOptions,
    matches?: (result: R, params: P) => boolean,
  ) => isPaired ? send(
    method, params, requestSchema, responseSchema, invalidParams,
    { ms: options?.timeoutMs ?? REQUEST_TIMEOUT_MS, reply: timeoutReply },
    matches,
  ) : offline;

  const client: LearningHostClient = {
    submitAttempt: (submission) => send<
      AttemptSubmission, AttemptResult, RequestFailure, 'invalid_submission'
    >(
      'attempt.submit', submission, attemptSubmitRequestSchema,
      attemptSubmitResponseSchema, { kind: 'invalid_submission' }, null,
      (result, params) => result.attemptId === params.attemptId,
    ),
    syncStudy: (params, options) => send(
      'study.sync', params, studySyncRequestSchema, studySyncResponseSchema,
      invalidParams,
      { ms: options?.timeoutMs ?? REQUEST_TIMEOUT_MS, reply: timeoutReply },
    ),
    syncStudyV2: (params, options) => send(
      'study.sync.v2', params, studySyncV2RequestSchema, studySyncV2ResponseSchema,
      invalidParams,
      { ms: options?.timeoutMs ?? REQUEST_TIMEOUT_MS, reply: timeoutReply },
    ),
    tutorModels: (params, options) => sendTutor(
      'tutor.models', params, tutorModelsRequestSchema, tutorModelsResponseSchema,
      options,
    ),
    tutorStart: (params, options) => sendTutor(
      'tutor.start', params, tutorStartRequestSchema, tutorStartResponseSchema,
      options, (result, sent) => matchesMutation(
        result.dialogue, sent, result.dialogue.initial.operationId,
      ),
    ),
    tutorClarify: (params, options) => sendTutor(
      'tutor.clarify', params, tutorClarifyRequestSchema, tutorClarifyResponseSchema,
      options, (result, sent) => result.dialogue.clarification?.text === sent.text &&
        matchesMutation(
          result.dialogue, sent, result.dialogue.clarification.turn.operationId,
        ),
    ),
    tutorGet: (params, options) => sendTutor(
      'tutor.get', params, tutorGetRequestSchema, tutorGetResponseSchema,
      options, (result, sent) => result.dialogue === null ||
        matchesAnchor(result.dialogue.anchor, sent.anchor),
    ),
    subscribeTutorEvents,
    close: onDisconnect,
  };

  socket.addEventListener('message', onMessage);
  socket.addEventListener('error', onDisconnect);
  socket.addEventListener('close', onDisconnect);
  return client;
};

const requirePairingTransport = (platform: string | undefined): void => {
  if (pairingTransport === 'standard' &&
      (platform === undefined || platform === 'web')) return;
  if (pairingTransport === 'native' && platform === 'ios') return;
  throw new LearningHostHandshakeError('unsupported_transport');
};

// React Native's URL implementation does not parse WebSocket authorities.
// Accept only a bare origin and let the platform parse the actual socket URL.
const hostEndpoint = (origin: string, path: '/pair' | '/study'): string => {
  const match = /^(ws|wss):\/\/(\[[a-fA-F0-9:.]+\]|[a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?\/?$/.exec(origin);
  if (!match || match[0] !== origin ||
    (match[3] !== undefined && (Number(match[3]) < 1 || Number(match[3]) > 65535)) ||
    (match[1] === 'ws' && match[2] !== '127.0.0.1' && match[2] !== '[::1]')) {
    throw new LearningHostHandshakeError('invalid_url');
  }
  return origin.endsWith('/') ? origin.slice(0, -1) + path : origin + path;
};

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 36 && HOST_UUID.test(value);

const readIdentity = (value: unknown): LearningHostIdentity => {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
    !('hostId' in value) || !isUuid(value.hostId) ||
    !('learnerScope' in value) || !isUuid(value.learnerScope)) {
    throw new LearningHostHandshakeError('invalid_response');
  }
  return { hostId: value.hostId, learnerScope: value.learnerScope };
};

const readFirstFrame = (frame: unknown): unknown => {
  if (typeof frame === 'string' && frame.length <= FIRST_FRAME_BYTES &&
    utf8ByteLength(frame) <= FIRST_FRAME_BYTES) {
    try {
      return JSON.parse(frame);
    } catch {
      // Do not propagate parser errors: they may contain the first frame.
    }
  }
  throw new LearningHostHandshakeError('invalid_response');
};

// React Native can supply a Promise polyfill without withResolvers().
const openHostSocket = <T>(
  url: string,
  ready: (socket: WebSocket, firstReply: unknown) => T,
  firstRequest?: string,
): Promise<T> => new Promise((resolve, reject) => {
  const deadline = firstRequest === undefined
    ? undefined
    : performance.now() + HANDSHAKE_TIMEOUT_MS;
  let socket: WebSocket;
  try {
    socket = new WebSocket(url);
  } catch (error) {
    reject(firstRequest === undefined
      ? error
      : new LearningHostHandshakeError('connection_failed'));
    return;
  }

  const cleanup = () => {
    clearTimeout(timer);
    socket.removeEventListener('open', onOpen);
    socket.removeEventListener('message', onFirstReply);
    socket.removeEventListener('error', onError);
    socket.removeEventListener('close', onClose);
  };
  const fail = (error: unknown) => {
    cleanup();
    if (socket.readyState < WebSocket.CLOSING) socket.close();
    reject(error);
  };
  const failConnection = (code: 'rejected' | 'connection_failed') => {
    fail(firstRequest === undefined
      ? new LearningHostConnectionError('Learning host connection lost')
      : new LearningHostHandshakeError(code));
  };
  const onError = () => failConnection('connection_failed');
  const onClose = (event: CloseEvent) =>
    failConnection(event.code === 1008 ? 'rejected' : 'connection_failed');
  const onTimeout = () => fail(new LearningHostHandshakeError('timeout'));
  const complete = (frame?: MessageEvent<unknown>) => {
    if (deadline !== undefined && performance.now() >= deadline) {
      onTimeout();
      return;
    }
    try {
      const reply = frame === undefined ? undefined : readFirstFrame(frame.data);
      const result = ready(socket, reply);
      cleanup();
      resolve(result);
    } catch (error) {
      fail(error);
    }
  };
  const onFirstReply = (event: MessageEvent<unknown>) => complete(event);
  const onOpen = () => {
    if (firstRequest === undefined || deadline === undefined) {
      complete();
    } else if (performance.now() >= deadline) {
      onTimeout();
    } else {
      try {
        socket.send(firstRequest);
      } catch {
        onError();
      }
    }
  };
  const timer = deadline === undefined
    ? undefined
    : setTimeout(onTimeout, Math.max(0, deadline - performance.now()));

  socket.addEventListener('open', onOpen, { once: true });
  if (firstRequest !== undefined) {
    socket.addEventListener('message', onFirstReply, { once: true });
  }
  socket.addEventListener('error', onError);
  socket.addEventListener('close', onClose);
});

/** Opens one connection to an endpoint that does not require an SDK handshake. */
export const connectLearningHost = (url: string): Promise<LearningHostClient> =>
  openHostSocket(url, (socket) => createLearningHostClient(socket, false));

/** Redeems a one-use offer. The caller owns storage of the returned credential. */
export const redeemPairingOffer = async (
  hostUrl: string,
  secret: string,
  options?: LearningHostHandshakeOptions,
): Promise<PairedDevice> => {
  requirePairingTransport(options?.platform);
  const endpoint = hostEndpoint(hostUrl, '/pair');
  if (secret.length !== 47 || !OFFER_SECRET.test(secret)) {
    throw new LearningHostHandshakeError('invalid_token');
  }
  return openHostSocket(endpoint, (socket, reply) => {
    if (!reply || typeof reply !== 'object' || Object.keys(reply).length !== 4 ||
      !('type' in reply) || reply.type !== 'pair.redeemed' ||
      !('deviceId' in reply) || !isUuid(reply.deviceId) ||
      !('credential' in reply) || typeof reply.credential !== 'string' ||
      reply.credential.length !== 47 || !DEVICE_CREDENTIAL.test(reply.credential) ||
      !('identity' in reply)) {
      throw new LearningHostHandshakeError('invalid_response');
    }
    const identity = readIdentity(reply.identity);
    socket.close();
    return { deviceId: reply.deviceId, credential: reply.credential, identity };
  }, JSON.stringify({ type: 'pair.redeem', secret }));
};

/** Authenticates once and checks both fields of the stored identity before use. */
export const connectPairedLearningHost = async (
  hostUrl: string,
  association: LearningHostAssociation,
  options?: LearningHostHandshakeOptions,
): Promise<LearningHostClient> => {
  requirePairingTransport(options?.platform);
  const endpoint = hostEndpoint(hostUrl, '/study');
  const { credential, identity: { hostId, learnerScope } } = association;
  if (credential.length !== 47 || !DEVICE_CREDENTIAL.test(credential)) {
    throw new LearningHostHandshakeError('invalid_token');
  }
  return openHostSocket(endpoint, (socket, reply) => {
    if (!reply || typeof reply !== 'object' || Object.keys(reply).length !== 2 ||
      !('type' in reply) || reply.type !== 'study.authenticated' ||
      !('identity' in reply)) {
      throw new LearningHostHandshakeError('invalid_response');
    }
    const identity = readIdentity(reply.identity);
    if (identity.hostId !== hostId || identity.learnerScope !== learnerScope) {
      throw new LearningHostHandshakeError('identity_mismatch');
    }
    return createLearningHostClient(socket, true);
  }, JSON.stringify({ type: 'study.authenticate', credential }));
};
