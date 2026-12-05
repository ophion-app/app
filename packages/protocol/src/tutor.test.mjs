import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  tutorClarifyRequestSchema,
  tutorClarifyResponseSchema,
  tutorEventSchema,
  tutorGetRequestSchema,
  tutorGetResponseSchema,
  tutorModelsRequestSchema,
  tutorModelsResponseSchema,
  tutorStartRequestSchema,
  tutorStartResponseSchema,
} from '@ophion/protocol';

const anchor = {
  attemptId: '4bef428b-c9bd-4b9e-94a2-e9ffc0170511',
  courseId: 'test-course',
  courseRevision: '1',
  exerciseId: 'pool-hours',
};
const initialId = 'c65ccd2c-2bf2-4e51-9697-e12752c37424';
const clarificationId = 'b7cc8e7c-65ff-4168-a38c-43572f1129f6';
const model = {
  providerId: 'ollama',
  modelId: 'selected',
  providerKind: 'local',
  providerLabel: 'Ollama',
  modelLabel: 'Selected model',
  cost: { kind: 'free' },
};
const consent = {
  approved: true,
  disclosure: 'failed_attempt',
  providerId: model.providerId,
  modelId: model.modelId,
};
const start = { anchor, operationId: initialId, consent };
const clarificationText = 'How do I find the relevant sentence?';
const clarify = {
  anchor,
  operationId: clarificationId,
  text: clarificationText,
  consent: { ...consent, disclosure: 'clarification_with_prior_context' },
};
const request = (method, params) => ({
  version: 1, kind: 'request', requestId: 'request', method, params,
});
const response = (method, result) => ({
  version: 1, kind: 'response', requestId: 'request', method, ok: true, result,
});
const pending = { status: 'pending', operationId: initialId };
const completed = {
  status: 'completed', operationId: initialId, text: 'Start with the heading.',
};
const dialogue = { anchor, model, initial: pending, clarification: null };
const event = {
  version: 1, kind: 'event', attemptId: anchor.attemptId,
  operationId: clarificationId, turn: 'clarification',
};

it('lists only bounded display metadata with explicit locality and cost', () => {
  tutorModelsRequestSchema.parse(request('tutor.models', {}));
  const external = {
    ...model, providerKind: 'external', cost: { kind: 'unknown' },
  };
  tutorModelsResponseSchema.parse(response('tutor.models', {
    models: [model, external, { ...model, modelId: 'paid', cost: { kind: 'paid' } }],
  }));
  for (const models of [
    Array(17).fill(model),
    [{ ...model, endpoint: 'http://localhost:11434' }],
    [{ ...model, providerKind: undefined }],
    [{ ...model, cost: { kind: 'known', label: 'legacy' } }],
    [{ ...model, cost: { kind: 'free', label: 'no extra fields' } }],
    [{ ...model, cost: { kind: 'paid', amount: 1 } }],
    [{ ...model, cost: { kind: 'unknown', label: 'Free' } }],
  ]) {
    assert.equal(tutorModelsResponseSchema.safeParse(
      response('tutor.models', { models }),
    ).success, false);
  }
});

it('start requires exact revision and explicit recipient-specific disclosure', () => {
  tutorStartRequestSchema.parse(request('tutor.start', start));
  for (const params of [
    { ...start, operationId: undefined },
    { ...start, anchor: { ...anchor, courseRevision: undefined } },
    { ...start, anchor: { ...anchor, learnerId: 'other' } },
    { ...start, consent: undefined },
    { ...start, consent: { ...consent, approved: false } },
    { ...start, consent: { ...consent, providerId: '' } },
    { ...start, consent: { ...consent, modelId: undefined } },
    { ...start, consent: clarify.consent },
    { ...start, text: 'Free-form question', files: [], tools: ['terminal'] },
    { ...start, anchor: { ...anchor, answeredAt: '2026-01-02T03:04:05Z' } },
  ]) {
    assert.equal(tutorStartRequestSchema.safeParse(
      request('tutor.start', params),
    ).success, false);
  }
});

it('clarification requires fresh consent for prior context and bounded text', () => {
  tutorClarifyRequestSchema.parse(request('tutor.clarify', {
    ...clarify, text: 'x'.repeat(1_000),
  }));
  for (const params of [
    { ...clarify, consent },
    { ...clarify, consent: { ...clarify.consent, disclosure: 'clarification' } },
    { ...clarify, text: ' \n\t' },
    { ...clarify, text: 'x'.repeat(1_001) },
    { ...clarify, priorContext: 'Client override' },
  ]) {
    assert.equal(tutorClarifyRequestSchema.safeParse(
      request('tutor.clarify', params),
    ).success, false);
  }
});

it('recovers the exact-revision result and both operation IDs via get', () => {
  tutorGetRequestSchema.parse(request('tutor.get', { anchor }));
  assert.equal(tutorGetRequestSchema.safeParse(
    request('tutor.get', { anchor, operationId: initialId }),
  ).success, false);
  tutorGetResponseSchema.parse(response('tutor.get', { dialogue: null }));
  tutorStartResponseSchema.parse(response('tutor.start', { dialogue }));
  const clarified = {
    ...dialogue,
    initial: completed,
    clarification: {
      text: clarificationText,
      turn: { status: 'completed', operationId: clarificationId, text: 'Look above the options.' },
    },
  };
  tutorClarifyResponseSchema.parse(response('tutor.clarify', { dialogue: clarified }));
  const recovered = tutorGetResponseSchema.parse(
    response('tutor.get', { dialogue: clarified }),
  );
  assert.equal(recovered.result.dialogue.initial.operationId, initialId);
  assert.equal(recovered.result.dialogue.clarification.turn.operationId, clarificationId);
  for (const invalid of [
    { ...clarified, initial: pending },
    { ...clarified, initial: { ...completed, operationId: clarificationId } },
    { ...dialogue, initial: { ...completed, operationId: undefined } },
    { ...dialogue, initial: { ...completed, text: 'x'.repeat(4_097) } },
    { ...dialogue, earnedCredit: true },
  ]) {
    assert.equal(tutorGetResponseSchema.safeParse(
      response('tutor.get', { dialogue: invalid }),
    ).success, false);
  }
});

it('separates durable provider failure from retryable request failure', () => {
  const failed = { status: 'failed', operationId: initialId, code: 'provider_refused' };
  tutorGetResponseSchema.parse(response('tutor.get', {
    dialogue: { ...dialogue, initial: failed },
  }));
  assert.equal(tutorGetResponseSchema.safeParse(response('tutor.get', {
    dialogue: { ...dialogue, initial: { ...failed, message: 'Raw provider error' } },
  })).success, false);
  const envelope = { version: 1, kind: 'response', requestId: 'retry', method: 'tutor.start', ok: false };
  for (const [code, canRetry] of [
    ['model_unavailable', false], ['tutor_conflict', false], ['host_unavailable', true],
  ]) {
    const error = { code, message: 'Tutor request failed', canRetry };
    tutorStartResponseSchema.parse({ ...envelope, error });
    assert.equal(tutorStartResponseSchema.safeParse({
      ...envelope, error: { ...error, canRetry: !canRetry },
    }).success, false);
  }
});

it('bounds sequenced deltas and requires operation identity on both events', () => {
  const delta = { ...event, event: 'tutor.delta', seq: 1, text: 'Look above' };
  const settled = { ...event, event: 'tutor.settled' };
  tutorEventSchema.parse({ ...delta, seq: 256, text: 'x'.repeat(512) });
  tutorEventSchema.parse(settled);
  for (const frame of [
    { ...delta, operationId: undefined },
    { ...delta, seq: 0 },
    { ...delta, seq: 1.5 },
    { ...delta, seq: 257 },
    { ...delta, text: '' },
    { ...delta, text: 'x'.repeat(513) },
    { ...settled, operationId: undefined },
    { ...settled, seq: 2, text: 'Do not treat this as the persisted reply' },
  ]) {
    assert.equal(tutorEventSchema.safeParse(frame).success, false);
  }
});

it('keeps maximum escaped JSON snapshots and catalogs under 64 KiB', () => {
  const identifier = '\u0001'.repeat(128);
  const label = '\u0001'.repeat(80);
  const reply = '\u0001'.repeat(4_096);
  const largeModel = {
    ...model, providerId: identifier, modelId: identifier,
    providerLabel: label, modelLabel: label, cost: { kind: 'free' },
  };
  const snapshot = {
    ...response('tutor.get', { dialogue: {
      anchor: {
        ...anchor, courseId: identifier, courseRevision: identifier,
        exerciseId: identifier,
      },
      model: largeModel,
      initial: { ...completed, text: reply },
      clarification: {
        text: '\u0001'.repeat(999) + 'x',
        turn: { ...completed, operationId: clarificationId, text: reply },
      },
    } }),
    requestId: identifier,
  };
  const catalog = {
    ...response('tutor.models', { models: Array(16).fill(largeModel) }),
    requestId: identifier,
  };
  for (const payload of [
    tutorGetResponseSchema.parse(snapshot),
    tutorModelsResponseSchema.parse(catalog),
  ]) {
    assert.ok(Buffer.byteLength(JSON.stringify(payload)) <= 64 * 1024);
  }
});
