import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  attemptSubmitRequestSchema,
  attemptSubmitResponseSchema,
} from '@ophion/protocol';

const fakeAttemptId = 'c65ccd2c-2bf2-4e51-9697-e12752c37424';
const fakeRequest = {
  version: 1,
  kind: 'request',
  method: 'attempt.submit',
  requestId: 'original',
  params: {
    attemptId: fakeAttemptId,
    courseId: 'course',
    courseRevision: 'revision',
    exerciseId: 'exercise',
    answeredAt: '2026-01-02T03:04:05.000Z',
    answer: { kind: 'choice', choiceId: 'option-a' },
  },
};
const fakeResponse = {
  version: 1,
  kind: 'response',
  method: 'attempt.submit',
  requestId: 'retry',
};

it('Accepts a new request ID for the same choice attempt', () => {
  const original = attemptSubmitRequestSchema.parse(fakeRequest);
  const retry = attemptSubmitRequestSchema.parse({
    ...fakeRequest,
    requestId: 'retry',
  });

  assert.notEqual(retry.requestId, original.requestId);
  assert.deepEqual(retry.params, original.params);
});

it('Rejects an attempt without the exercise criteria revision', () => {
  const { courseRevision, ...params } = fakeRequest.params;
  const result = attemptSubmitRequestSchema.safeParse({
    ...fakeRequest,
    params,
  });

  assert.equal(result.success, false);
});

it('Rejects a credit claim in the client submission', () => {
  const result = attemptSubmitRequestSchema.safeParse({
    ...fakeRequest,
    params: { ...fakeRequest.params, earnedCredit: true },
  });

  assert.equal(result.success, false);
});

it('Accepts an unchecked answer as a result, not a request error', () => {
  const response = attemptSubmitResponseSchema.parse({
    ...fakeResponse,
    ok: true,
    result: { attemptId: fakeAttemptId, outcome: { status: 'not_checked' } },
  });

  assert.equal(response.result.outcome.status, 'not_checked');
});

for (const status of ['failed', 'not_checked']) {
  it(`Rejects credit when the check outcome is "${status}"`, () => {
    const result = attemptSubmitResponseSchema.safeParse({
      ...fakeResponse,
      ok: true,
      result: { attemptId: fakeAttemptId, outcome: { status, earnedCredit: true } },
    });

    assert.equal(result.success, false);
  });
}

it('Distinguishes a permanent attempt conflict from retryable host failure', () => {
  const error = { code: 'attempt_conflict', message: 'Attempt ID in use' };
  const conflict = attemptSubmitResponseSchema.parse({
    ...fakeResponse,
    ok: false,
    error: { ...error, canRetry: false },
  });
  const invalidConflict = attemptSubmitResponseSchema.safeParse({
    ...fakeResponse,
    ok: false,
    error: { ...error, canRetry: true },
  });

  assert.equal(conflict.error.canRetry, false);
  assert.equal(invalidConflict.success, false);
});
