import { z } from 'zod';

const versionSchema = z.literal(1);
const identifierSchema = z.string().min(1).max(128);
const attemptIdSchema = z.uuidv4();
const methodSchema = z.literal('attempt.submit');

const attemptSubmissionSchema = z.strictObject({
  attemptId: attemptIdSchema,
  courseId: identifierSchema,
  courseRevision: identifierSchema,
  exerciseId: identifierSchema,
  answeredAt: z.iso.datetime(),
  answer: z.strictObject({
    kind: z.literal('choice'),
    choiceId: identifierSchema,
  }),
});

export const attemptSubmitRequestSchema = z.strictObject({
  version: versionSchema,
  kind: z.literal('request'),
  requestId: identifierSchema,
  method: methodSchema,
  params: attemptSubmissionSchema,
});

const attemptOutcomeSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('passed'), earnedCredit: z.boolean() }),
  z.strictObject({ status: z.literal('failed') }),
  z.strictObject({ status: z.literal('not_checked') }),
]);

const responseFields = {
  version: versionSchema,
  kind: z.literal('response'),
  requestId: identifierSchema,
};

export const attemptSubmitResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ...responseFields,
    method: methodSchema,
    ok: z.literal(true),
    result: z.strictObject({
      attemptId: attemptIdSchema,
      outcome: attemptOutcomeSchema,
    }),
  }),
  z.strictObject({
    ...responseFields,
    method: methodSchema,
    ok: z.literal(false),
    error: z.discriminatedUnion('code', [
      z.strictObject({
        code: z.enum(['invalid_request', 'attempt_conflict']),
        message: z.string().min(1),
        canRetry: z.literal(false),
      }),
      z.strictObject({
        code: z.literal('host_unavailable'),
        message: z.string().min(1),
        canRetry: z.literal(true),
      }),
    ]),
  }),
]);

export type AttemptSubmission = z.infer<typeof attemptSubmissionSchema>;
export type AttemptOutcome = z.infer<typeof attemptOutcomeSchema>;
export type AttemptSubmitRequest = z.infer<typeof attemptSubmitRequestSchema>;
export type AttemptSubmitResponse = z.infer<typeof attemptSubmitResponseSchema>;

const studySyncMethodSchema = z.literal('study.sync');
const syncTokenSchema = z.string().min(1).max(512).regex(/^[A-Za-z0-9_-]+$/);

export const studySyncRequestSchema = z.strictObject({
  version: versionSchema,
  kind: z.literal('request'),
  requestId: identifierSchema,
  method: studySyncMethodSchema,
  params: z.union([
    z.strictObject({ checkpoint: syncTokenSchema.nullable() }),
    z.strictObject({ cursor: syncTokenSchema }),
  ]),
});

const nativeAttemptSchema = z.strictObject({
  submission: attemptSubmissionSchema,
  outcome: attemptOutcomeSchema,
});
const syncAttemptsSchema = z.array(nativeAttemptSchema).max(64);

const studySyncErrorSchema = z.discriminatedUnion('code', [
  z.strictObject({
    code: z.enum(['invalid_request', 'sync_reset_required']),
    message: z.string().min(1),
    canRetry: z.literal(false),
  }),
  z.strictObject({
    code: z.literal('host_unavailable'),
    message: z.string().min(1),
    canRetry: z.literal(true),
  }),
]);

// The transport enforces the 64 KiB UTF-8 limit on the serialized response.
export const studySyncResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ...responseFields,
    method: studySyncMethodSchema,
    ok: z.literal(true),
    result: z.union([
      z.strictObject({ attempts: syncAttemptsSchema, checkpoint: syncTokenSchema }),
      z.strictObject({ attempts: syncAttemptsSchema.min(1), nextCursor: syncTokenSchema }),
    ]),
  }),
  z.strictObject({
    ...responseFields,
    method: studySyncMethodSchema,
    ok: z.literal(false),
    error: studySyncErrorSchema,
  }),
]);

export type StudySyncRequest = z.infer<typeof studySyncRequestSchema>;
export type StudySyncResponse = z.infer<typeof studySyncResponseSchema>;

const studySyncV2MethodSchema = z.literal('study.sync.v2');

export const studySyncV2RequestSchema = studySyncRequestSchema.extend({
  method: studySyncV2MethodSchema,
});

export const studySyncRecordSchema = z.discriminatedUnion('kind', [
  nativeAttemptSchema.extend({ kind: z.literal('attempt') }),
  z.strictObject({
    kind: z.literal('tutor_exposure'),
    courseId: identifierSchema,
    courseRevision: identifierSchema,
    exerciseId: identifierSchema,
  }),
]);

const syncRecordsSchema = z.array(studySyncRecordSchema).max(64);

// The transport enforces the 64 KiB UTF-8 limit on the serialized response.
export const studySyncV2ResponseSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ...responseFields,
    method: studySyncV2MethodSchema,
    ok: z.literal(true),
    result: z.union([
      z.strictObject({ records: syncRecordsSchema, checkpoint: syncTokenSchema }),
      z.strictObject({
        records: syncRecordsSchema.min(1), nextCursor: syncTokenSchema,
      }),
    ]),
  }),
  z.strictObject({
    ...responseFields,
    method: studySyncV2MethodSchema,
    ok: z.literal(false),
    error: studySyncErrorSchema,
  }),
]);

export type StudySyncRecord = z.infer<typeof studySyncRecordSchema>;
export type StudySyncV2Request = z.infer<typeof studySyncV2RequestSchema>;
export type StudySyncV2Response = z.infer<typeof studySyncV2ResponseSchema>;

const tutorTurnKindSchema = z.enum(['initial', 'clarification']);
const tutorDisplayTextSchema = z.string().min(1).max(80);
const tutorClarificationTextSchema = z.string().min(1).max(1_000)
  .refine((text) => /\S/.test(text), 'Expected a nonblank clarification');

export const tutorAnchorSchema = attemptSubmissionSchema.pick({
  attemptId: true,
  courseId: true,
  courseRevision: true,
  exerciseId: true,
});

export const tutorModelSchema = z.strictObject({
  providerId: identifierSchema,
  modelId: identifierSchema,
  providerKind: z.enum(['local', 'external']),
  providerLabel: tutorDisplayTextSchema,
  modelLabel: tutorDisplayTextSchema,
  cost: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('free') }),
    z.strictObject({ kind: z.literal('paid') }),
    z.strictObject({ kind: z.literal('unknown') }),
  ]),
});

export const tutorTurnSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('pending'), operationId: z.uuidv4() }),
  z.strictObject({
    status: z.literal('completed'),
    operationId: z.uuidv4(),
    text: z.string().min(1).max(4_096),
  }),
  z.strictObject({
    status: z.literal('failed'),
    operationId: z.uuidv4(),
    code: z.enum([
      'provider_unavailable', 'provider_refused', 'provider_timeout',
      'output_limit', 'interrupted',
    ]),
  }),
]);

export const tutorDialogueSchema = z.strictObject({
  anchor: tutorAnchorSchema,
  model: tutorModelSchema,
  initial: tutorTurnSchema,
  clarification: z.strictObject({
    text: tutorClarificationTextSchema,
    turn: tutorTurnSchema,
  }).nullable(),
}).refine(({ initial, clarification }) => clarification === null || (
  initial.status === 'completed' &&
  initial.operationId !== clarification.turn.operationId
), {
  path: ['clarification'],
  message: 'Clarification requires a separate turn after completion',
});

const tutorConsentFields = {
  approved: z.literal(true),
  providerId: identifierSchema,
  modelId: identifierSchema,
};

const tutorRequestSchema = <const M extends string, P extends z.ZodType>(
  method: M,
  params: P,
) => z.strictObject({
  version: versionSchema,
  kind: z.literal('request'),
  requestId: identifierSchema,
  method: z.literal(method),
  params,
});

const tutorErrorMessageSchema = z.string().min(1).max(256);
const tutorRequestErrorSchema = z.discriminatedUnion('code', [
  z.strictObject({
    code: z.enum([
      'invalid_request', 'attempt_not_found', 'attempt_not_failed',
      'model_unavailable', 'tutor_conflict', 'dialogue_not_found',
      'turn_unavailable',
    ]),
    message: tutorErrorMessageSchema,
    canRetry: z.literal(false),
  }),
  z.strictObject({
    code: z.literal('host_unavailable'),
    message: tutorErrorMessageSchema,
    canRetry: z.literal(true),
  }),
]);

const tutorResponseSchema = <const M extends string, R extends z.ZodType>(
  method: M,
  result: R,
) => z.discriminatedUnion('ok', [
  z.strictObject({
    ...responseFields, method: z.literal(method), ok: z.literal(true), result,
  }),
  z.strictObject({
    ...responseFields, method: z.literal(method), ok: z.literal(false),
    error: tutorRequestErrorSchema,
  }),
]);

const tutorStartMethod = 'tutor.start';
const tutorClarifyMethod = 'tutor.clarify';
const tutorGetMethod = 'tutor.get';
const tutorModelsMethod = 'tutor.models';

export const tutorModelsRequestSchema = tutorRequestSchema(
  tutorModelsMethod, z.strictObject({}),
);
export const tutorModelsResponseSchema = tutorResponseSchema(
  tutorModelsMethod, z.strictObject({ models: z.array(tutorModelSchema).max(16) }),
);

const tutorMutationFields = { operationId: z.uuidv4(), anchor: tutorAnchorSchema };
const tutorMutationResultSchema = z.strictObject({
  dialogue: tutorDialogueSchema,
});

export const tutorStartRequestSchema = tutorRequestSchema(
  tutorStartMethod, z.strictObject({
    ...tutorMutationFields,
    consent: z.strictObject({
      ...tutorConsentFields,
      disclosure: z.literal('failed_attempt'),
    }),
  }),
);
export const tutorStartResponseSchema = tutorResponseSchema(
  tutorStartMethod, tutorMutationResultSchema,
);

export const tutorClarifyRequestSchema = tutorRequestSchema(
  tutorClarifyMethod, z.strictObject({
    ...tutorMutationFields,
    text: tutorClarificationTextSchema,
    consent: z.strictObject({
      ...tutorConsentFields,
      disclosure: z.literal('clarification_with_prior_context'),
    }),
  }),
);
export const tutorClarifyResponseSchema = tutorResponseSchema(
  tutorClarifyMethod, tutorMutationResultSchema,
);

export const tutorGetRequestSchema = tutorRequestSchema(
  tutorGetMethod, z.strictObject({ anchor: tutorAnchorSchema }),
);
export const tutorGetResponseSchema = tutorResponseSchema(
  tutorGetMethod, z.strictObject({ dialogue: tutorDialogueSchema.nullable() }),
);

const tutorEventFields = {
  version: versionSchema,
  kind: z.literal('event'),
  attemptId: attemptIdSchema,
  operationId: z.uuidv4(),
  turn: tutorTurnKindSchema,
};

export const tutorDeltaEventSchema = z.strictObject({
  ...tutorEventFields,
  event: z.literal('tutor.delta'),
  seq: z.int().min(1).max(256),
  text: z.string().min(1).max(512),
});
export const tutorSettledEventSchema = z.strictObject({
  ...tutorEventFields,
  event: z.literal('tutor.settled'),
});
export const tutorEventSchema = z.discriminatedUnion('event', [
  tutorDeltaEventSchema, tutorSettledEventSchema,
]);

export type TutorAnchor = z.infer<typeof tutorAnchorSchema>;
export type TutorModel = z.infer<typeof tutorModelSchema>;
export type TutorDialogue = z.infer<typeof tutorDialogueSchema>;
export type TutorTurn = z.infer<typeof tutorTurnSchema>;
export type TutorModelsRequest = z.infer<typeof tutorModelsRequestSchema>;
export type TutorModelsResponse = z.infer<typeof tutorModelsResponseSchema>;
export type TutorStartRequest = z.infer<typeof tutorStartRequestSchema>;
export type TutorStartResponse = z.infer<typeof tutorStartResponseSchema>;
export type TutorClarifyRequest = z.infer<typeof tutorClarifyRequestSchema>;
export type TutorClarifyResponse = z.infer<typeof tutorClarifyResponseSchema>;
export type TutorGetRequest = z.infer<typeof tutorGetRequestSchema>;
export type TutorGetResponse = z.infer<typeof tutorGetResponseSchema>;
export type TutorDeltaEvent = z.infer<typeof tutorDeltaEventSchema>;
export type TutorSettledEvent = z.infer<typeof tutorSettledEventSchema>;
export type TutorEvent = z.infer<typeof tutorEventSchema>;
