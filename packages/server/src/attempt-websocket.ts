import {
  attemptSubmitRequestSchema,
  studySyncRequestSchema,
  studySyncV2RequestSchema,
  tutorClarifyRequestSchema,
  tutorGetRequestSchema,
  tutorModelsRequestSchema,
  tutorStartRequestSchema,
  type AttemptSubmitResponse,
  type StudySyncResponse,
  type StudySyncV2Response,
} from '@ophion/protocol';
import type WebSocket from 'ws';
import type { AttemptService } from './index.ts';
import type { EmitTutorEvent, TutorResponse } from './tutor-service.ts';

type Response = AttemptSubmitResponse | StudySyncResponse | StudySyncV2Response | TutorResponse;

interface AuthenticatedLearner {
  readonly learnerId: string;
}

const envelopeFields = {
  version: true,
  kind: true,
  method: true,
  requestId: true,
} as const;
const requestSchemas = {
  'attempt.submit': attemptSubmitRequestSchema,
  'study.sync': studySyncRequestSchema,
  'study.sync.v2': studySyncV2RequestSchema,
  'tutor.clarify': tutorClarifyRequestSchema,
  'tutor.get': tutorGetRequestSchema,
  'tutor.models': tutorModelsRequestSchema,
  'tutor.start': tutorStartRequestSchema,
};
const requestEnvelope = attemptSubmitRequestSchema.pick(envelopeFields).loose()
  .or(studySyncRequestSchema.pick(envelopeFields).loose())
  .or(studySyncV2RequestSchema.pick(envelopeFields).loose())
  .or(tutorClarifyRequestSchema.pick(envelopeFields).loose())
  .or(tutorGetRequestSchema.pick(envelopeFields).loose())
  .or(tutorModelsRequestSchema.pick(envelopeFields).loose())
  .or(tutorStartRequestSchema.pick(envelopeFields).loose());

/** Attach once per accepted socket, after authentication. */
export const attachAttemptWebSocket = (
  socket: WebSocket,
  context: AuthenticatedLearner | null | undefined,
  service: AttemptService,
  onError: (error: unknown) => void,
  emitTutorEvent: EmitTutorEvent = () => {},
): void => {
  socket.on('error', onError);
  const learnerId = context?.learnerId;
  if (!learnerId) {
    socket.close(1008, 'Authentication required');
    return;
  }

  const send = (response: Response) => {
    if (socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify(response));
  };

  socket.addEventListener('message', async ({ data }) => {
    if (socket.readyState !== socket.OPEN) return;
    if (typeof data !== 'string') {
      socket.close(1003, 'Expected a JSON text message');
      return;
    }

    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      socket.close(1007, 'Invalid JSON');
      return;
    }

    const envelope = requestEnvelope.safeParse(message);
    if (!envelope.success) {
      socket.close(1008, 'Invalid request envelope');
      return;
    }
    const { version, method, requestId } = envelope.data;
    const parsed = requestSchemas[method].safeParse(message);
    if (!parsed.success) {
      send({
        version,
        kind: 'response',
        method,
        requestId,
        ok: false,
        error: {
          code: 'invalid_request',
          message: `Invalid ${method} request`,
          canRetry: false,
        },
      });
      return;
    }

    const request = parsed.data;
    let response: Response;
    try {
      if (request.method === 'attempt.submit') response = service.submit(learnerId, request);
      else if (request.method === 'study.sync') response = service.sync(learnerId, request);
      else if (request.method === 'study.sync.v2') response = service.syncV2(learnerId, request);
      else if (service.tutor) response = await service.tutor.request(learnerId, request, emitTutorEvent);
      else if (request.method === 'tutor.models') {
        response = { version, kind: 'response', method: request.method, requestId, ok: true,
          result: { models: [] } };
      } else {
        response = { version, kind: 'response', method: request.method, requestId, ok: false,
          error: { code: 'model_unavailable', message: 'Tutor is not enabled', canRetry: false } };
      }
    } catch (error) {
      onError(error);
      response = {
        version,
        kind: 'response',
        method,
        requestId,
        ok: false,
        error: {
          code: 'host_unavailable',
          message: `Could not process ${method}`,
          canRetry: true,
        },
      };
    }
    send(response);
  });
};
