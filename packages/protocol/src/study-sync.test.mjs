import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  studySyncRecordSchema,
  studySyncRequestSchema,
  studySyncResponseSchema,
  studySyncV2RequestSchema,
  studySyncV2ResponseSchema,
} from '@ophion/protocol';

const envelope = { version: 1, requestId: 'sync-1', method: 'study.sync' };
const request = { ...envelope, kind: 'request' };
const response = { ...envelope, kind: 'response' };
const success = { ...response, ok: true };
const failure = { ...response, ok: false };
const token = 'Az09-_';
const submission = {
  attemptId: 'c65ccd2c-2bf2-4e51-9697-e12752c37424',
  courseId: 'course',
  courseRevision: 'revision',
  exerciseId: 'exercise',
  answeredAt: '2026-01-02T03:04:05.000Z',
  answer: { kind: 'choice', choiceId: 'option-a' },
};
const attempt = { submission, outcome: { status: 'passed', earnedCredit: true } };

const acceptsRequest = (frame) => studySyncRequestSchema.safeParse(frame).success;
const acceptsResponse = (frame) => studySyncResponseSchema.safeParse(frame).success;

it('Starts sync from a checkpoint or resumes from a cursor, never both', () => {
  for (const params of [{ checkpoint: null }, { checkpoint: token }, { cursor: token }]) {
    assert.deepEqual(studySyncRequestSchema.parse({ ...request, params }).params, params);
  }
  for (const params of [{}, { checkpoint: null, cursor: token }, { cursor: null }]) {
    assert.equal(acceptsRequest({ ...request, params }), false);
  }
});

it('Only accepts opaque unpadded ASCII base64url tokens of 1–512 characters', () => {
  const acceptsTokenAtEveryPosition = (value, expected) => {
    const frames = [
      [acceptsRequest, { ...request, params: { checkpoint: value } }],
      [acceptsRequest, { ...request, params: { cursor: value } }],
      [acceptsResponse, { ...success, result: { attempts: [], checkpoint: value } }],
      [acceptsResponse, { ...success, result: { attempts: [attempt], nextCursor: value } }],
    ];
    for (const [accepts, frame] of frames) {
      assert.equal(accepts(frame), expected, JSON.stringify(frame));
    }
  };

  for (const value of ['A', token, 'z'.repeat(512)]) {
    acceptsTokenAtEveryPosition(value, true);
  }
  for (const value of ['', 'z'.repeat(513), 'a=', 'a+b', 'a/b', 'é', 'a b', 'a\n', 123]) {
    acceptsTokenAtEveryPosition(value, false);
  }
});

it('Requires exactly one page marker and only permits an empty final page', () => {
  for (const marker of ['checkpoint', 'nextCursor']) {
    for (const size of [0, 1, 64, 65]) {
      const result = { attempts: Array(size).fill(attempt), [marker]: token };
      const expected = size <= 64 && (size > 0 || marker === 'checkpoint');
      assert.equal(acceptsResponse({ ...success, result }), expected, `${marker}: ${size}`);
    }
  }
  for (const markers of [{}, { checkpoint: token, nextCursor: token }, { checkpoint: null }]) {
    const result = { attempts: [attempt], ...markers };
    assert.equal(acceptsResponse({ ...success, result }), false);
  }
});

it('Carries the original submission and any valid outcome without granting new credit', () => {
  const result = {
    attempts: [
      attempt,
      { submission, outcome: { status: 'passed', earnedCredit: false } },
      { submission, outcome: { status: 'failed' } },
      { submission, outcome: { status: 'not_checked' } },
    ],
    checkpoint: token,
  };
  assert.deepEqual(studySyncResponseSchema.parse({ ...success, result }).result, result);

  const { courseRevision, ...unversioned } = submission;
  for (const invalid of [
    { ...attempt, submission: unversioned },
    { ...attempt, submission: { ...submission, attemptId: 'not-a-uuid' } },
    { ...attempt, outcome: { status: 'passed' } },
    { ...attempt, outcome: { status: 'failed', earnedCredit: true } },
    { ...attempt, outcome: { status: 'not_checked', earnedCredit: true } },
  ]) {
    const result = { attempts: [invalid], checkpoint: token };
    assert.equal(acceptsResponse({ ...success, result }), false);
  }
});

it('Rejects other methods, mismatched envelopes, and non-protocol fields', () => {
  const start = { ...request, params: { checkpoint: null } };
  const end = { ...success, result: { attempts: [attempt], checkpoint: token } };
  for (const [accepts, frame] of [[acceptsRequest, start], [acceptsResponse, end]]) {
    for (const extra of [{ version: 2 }, { method: 'attempt.submit' }, { requestId: '' }]) {
      assert.equal(accepts({ ...frame, ...extra }), false);
    }
  }
  assert.equal(acceptsRequest({ ...start, kind: 'response' }), false);
  assert.equal(acceptsResponse({ ...end, kind: 'request' }), false);
  assert.equal(acceptsRequest({ ...start, learnerId: 'learner' }), false);
  assert.equal(acceptsRequest({ ...start, params: { cursor: token, learnerId: 'learner' } }), false);
  for (const field of ['learnerId', 'progress', 'plan', 'ui', 'dolphyImport']) {
    const extra = { [field]: {} };
    assert.equal(acceptsResponse({ ...end, result: { ...end.result, ...extra } }), false);
    const attempts = [{ ...attempt, ...extra }];
    assert.equal(acceptsResponse({ ...end, result: { ...end.result, attempts } }), false);
  }
  const attempts = [{ ...attempt, submission: { ...submission, learnerId: 'learner' } }];
  assert.equal(acceptsResponse({ ...end, result: { ...end.result, attempts } }), false);
});

it('Only marks host unavailability retryable, without also returning a result', () => {
  for (const [code, canRetry] of [
    ['invalid_request', false], ['sync_reset_required', false], ['host_unavailable', true],
  ]) {
    const error = { code, message: 'Sync failed', canRetry };
    assert.deepEqual(studySyncResponseSchema.parse({ ...failure, error }).error, error);
    assert.equal(acceptsResponse({ ...failure, error: { ...error, canRetry: !canRetry } }), false);
    assert.equal(acceptsResponse({ ...failure, error: { ...error, message: '' } }), false);
    assert.equal(acceptsResponse({ ...failure, error: { ...error, learnerId: 'learner' } }), false);
    const result = { attempts: [], checkpoint: token };
    assert.equal(acceptsResponse({ ...failure, error, result }), false);
    assert.equal(acceptsResponse({ ...success, error, result }), false);
  }
  const error = { code: 'attempt_conflict', message: 'Conflict', canRetry: false };
  assert.equal(acceptsResponse({ ...failure, error }), false);
});

it('Leaves serialized UTF-8 byte limits to transport, not object validation', () => {
  const largeAttempt = {
    ...attempt,
    submission: { ...submission, courseId: '界'.repeat(128), exerciseId: '界'.repeat(128) },
  };
  const result = { attempts: Array(64).fill(largeAttempt), checkpoint: token };
  const frame = { ...success, result };
  assert.ok(Buffer.byteLength(JSON.stringify(frame), 'utf8') > 64 * 1024);
  assert.equal(acceptsResponse(frame), true);
});

const methodV2 = { method: 'study.sync.v2' };
const requestV2 = { ...request, ...methodV2 };
const successV2 = { ...success, ...methodV2 };
const failureV2 = { ...failure, ...methodV2 };
const attemptRecord = { kind: 'attempt', ...attempt };
const exposureRecord = {
  kind: 'tutor_exposure',
  courseId: submission.courseId,
  courseRevision: submission.courseRevision,
  exerciseId: submission.exerciseId,
};
const acceptsV2Request = (frame) =>
  studySyncV2RequestSchema.safeParse(frame).success;
const acceptsV2Response = (frame) =>
  studySyncV2ResponseSchema.safeParse(frame).success;

it('Keeps v2 request modes strict, with bounded opaque tokens', () => {
  assert.equal(acceptsV2Request({
    ...requestV2, params: { checkpoint: null },
  }), true);
  for (const field of ['checkpoint', 'cursor']) {
    for (const value of ['A', token, 'z'.repeat(512)]) {
      assert.equal(acceptsV2Request({
        ...requestV2, params: { [field]: value },
      }), true);
    }
    for (const value of ['', 'z'.repeat(513), 'a=', 'é', 'a\n']) {
      assert.equal(acceptsV2Request({
        ...requestV2, params: { [field]: value },
      }), false);
    }
  }
  for (const params of [
    {}, { cursor: null }, { checkpoint: null, cursor: token },
    { checkpoint: null, learnerId: 'learner' },
  ]) {
    assert.equal(acceptsV2Request({ ...requestV2, params }), false);
  }
  const start = { ...requestV2, params: { checkpoint: null } };
  assert.equal(acceptsV2Request({ ...start, version: 2 }), false);
  assert.equal(acceptsV2Request({ ...start, learnerId: 'learner' }), false);
});

it('Carries mixed v2 pages with exactly one marker and at most 64 records', () => {
  const records = [attemptRecord, exposureRecord];
  const result = { records, nextCursor: token };
  assert.deepEqual(studySyncV2ResponseSchema.parse({
    ...successV2, result,
  }).result, result);

  for (const marker of ['checkpoint', 'nextCursor']) {
    for (const size of [0, 1, 64, 65]) {
      const records = Array.from({ length: size }, (_, i) =>
        i % 2 ? attemptRecord : exposureRecord);
      const result = { records, [marker]: 'z'.repeat(512) };
      const expected = size <= 64 && (size !== 0 || marker === 'checkpoint');
      assert.equal(acceptsV2Response({ ...successV2, result }), expected);
    }
    for (const value of ['', 'z'.repeat(513), 'a=', null]) {
      const result = { records, [marker]: value };
      assert.equal(acceptsV2Response({ ...successV2, result }), false);
    }
  }
  for (const invalid of [
    { records }, { ...result, checkpoint: token },
    { ...result, attempts: [] },
  ]) {
    assert.equal(acceptsV2Response({ ...successV2, result: invalid }), false);
  }
  assert.equal(acceptsV2Response({ ...successV2, result, version: 2 }), false);
  assert.equal(acceptsV2Response({ ...successV2, result, learnerId: 'x' }), false);
});

it('Rejects wrong record kinds, cross-kind fields, and private exposure data', () => {
  for (const invalid of [
    attempt,
    { ...exposureRecord, kind: 'tutor' },
    { ...exposureRecord, kind: 'attempt' },
    { ...attemptRecord, kind: 'tutor_exposure' },
    { ...attemptRecord, outcome: { status: 'failed', earnedCredit: true } },
    { ...attemptRecord, submission: { ...submission, learnerId: 'x' } },
    { ...attemptRecord, exerciseId: submission.exerciseId },
    ...['answeredAt', 'text', 'price', 'learnerId'].map((field) => ({
      ...exposureRecord, [field]: 'private',
    })),
  ]) {
    assert.equal(studySyncRecordSchema.safeParse(invalid).success, false);
    const result = { records: [invalid], checkpoint: token };
    assert.equal(acceptsV2Response({ ...successV2, result }), false);
  }
  for (const field of ['courseId', 'courseRevision', 'exerciseId']) {
    for (const [value, expected] of [
      ['x', true], ['x'.repeat(128), true],
      [undefined, false], ['', false], ['x'.repeat(129), false], [1, false],
    ]) {
      assert.equal(studySyncRecordSchema.safeParse({
        ...exposureRecord, [field]: value,
      }).success, expected);
    }
  }
});

it('Preserves v2 reset, invalid request and host retry semantics', () => {
  const result = { records: [], checkpoint: token };
  for (const [code, canRetry] of [
    ['invalid_request', false],
    ['sync_reset_required', false],
    ['host_unavailable', true],
  ]) {
    const error = { code, message: 'Sync failed', canRetry };
    assert.equal(acceptsV2Response({ ...failureV2, error }), true);
    for (const extra of [{ canRetry: !canRetry }, { message: '' }, { result }]) {
      assert.equal(acceptsV2Response({
        ...failureV2, error: { ...error, ...extra },
      }), false);
    }
    assert.equal(acceptsV2Response({ ...failureV2, error, result }), false);
    assert.equal(acceptsV2Response({ ...successV2, error, result }), false);
  }
  const error = { code: 'attempt_conflict', message: 'Conflict', canRetry: false };
  assert.equal(acceptsV2Response({ ...failureV2, error }), false);
});

it('Does not accept v2 frames or record bodies as v1 (or vice versa)', () => {
  const params = { checkpoint: null };
  const v1Result = { attempts: [attempt], checkpoint: token };
  const v2Result = { records: [exposureRecord], checkpoint: token };
  assert.equal(acceptsV2Request({ ...request, params }), false);
  assert.equal(acceptsRequest({ ...requestV2, params }), false);
  assert.equal(acceptsV2Response({ ...success, result: v1Result }), false);
  assert.equal(acceptsResponse({ ...successV2, result: v2Result }), false);
  assert.equal(acceptsV2Response({ ...successV2, result: v1Result }), false);
  assert.equal(acceptsResponse({ ...success, result: v2Result }), false);
  for (const record of [attemptRecord, exposureRecord]) {
    const result = { attempts: [record], checkpoint: token };
    assert.equal(acceptsResponse({ ...success, result }), false);
  }
});

it('Leaves the v2 serialized UTF-8 byte limit to transport', () => {
  const id = '界'.repeat(128);
  const exposure = {
    ...exposureRecord, courseId: id, courseRevision: id, exerciseId: id,
  };
  const result = { records: Array(64).fill(exposure), checkpoint: token };
  const frame = { ...successV2, result };
  const serialized = JSON.stringify(frame);
  assert.ok(serialized.length < 65_536);
  assert.ok(Buffer.byteLength(serialized, 'utf8') > 65_536);
  assert.equal(acceptsV2Response(frame), true);
});
