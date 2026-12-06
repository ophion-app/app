import {
  sameCourseRevision,
  type ChoiceExercise,
  type Course,
  type ExerciseIdentity,
} from './course.ts';
import type { ConfirmedLearningAttempt } from './index.ts';

type PlanAction =
  | { readonly kind: 'review'; readonly dueOn: string }
  | { readonly kind: 'gap' | 'new' };

export type DailyPlanItem = PlanAction & {
  readonly topicId: string;
  readonly exerciseId: string;
};

export type BlockedPlanTopic = PlanAction & {
  readonly topicId: string;
  readonly reason: 'all_exercises_exposed';
};

export type LockedTopic = {
  readonly topicId: string;
  readonly missingPrerequisiteTopicIds: readonly string[];
};

export type DailyPlan = {
  readonly day: string;
  readonly items: readonly DailyPlanItem[];
  readonly lockedTopics: readonly LockedTopic[];
  readonly blockedTopics: readonly BlockedPlanTopic[];
};

const DAY_MS = 86_400_000;
const REVIEW_INTERVAL_DAYS = [1, 3, 7, 14, 30];
const GAP_FAILURES = 2;

type Progress = {
  failures: number;
  lastExerciseId: string;
  reviewStep: number;
  dueDayMs: number | undefined;
};

type Evidence = {
  attemptId: string;
  exerciseId: string;
  topicId: string;
  answeredAtMs: number;
  passed: boolean;
};

const utcDate = (ms: number): string => new Date(ms).toISOString().split('T')[0];

const compareEvidence = (a: Evidence, b: Evidence): number => {
  if (a.answeredAtMs !== b.answeredAtMs) return a.answeredAtMs - b.answeredAtMs;
  if (a.attemptId === b.attemptId) return 0;
  return a.attemptId < b.attemptId ? -1 : 1;
};

const collectProgress = (
  course: Course,
  attempts: readonly ConfirmedLearningAttempt[],
  dayEndMs: number,
): Map<string, Progress> => {
  const topicByExercise = new Map<string, string>();
  for (const topic of course.topics) {
    for (const exercise of topic.exercises) {
      topicByExercise.set(exercise.exerciseId, topic.topicId);
    }
  }

  const evidence: Evidence[] = [];
  const seen = new Set<string>();
  for (const { submission, outcome } of attempts) {
    if (!sameCourseRevision(submission, course)) continue;
    if (outcome.status !== 'failed' &&
      !(outcome.status === 'passed' && outcome.earnedCredit)) continue;

    const { attemptId, exerciseId, answeredAt } = submission;
    const topicId = topicByExercise.get(exerciseId);
    if (topicId === undefined || seen.has(attemptId)) continue;
    const answeredAtMs = Date.parse(answeredAt);
    if (!Number.isFinite(answeredAtMs) || answeredAtMs >= dayEndMs) continue;

    seen.add(attemptId);
    evidence.push({
      attemptId, exerciseId, topicId, answeredAtMs,
      passed: outcome.status === 'passed',
    });
  }
  evidence.sort(compareEvidence);

  const byTopic = new Map<string, Progress>();
  for (const attempt of evidence) {
    let progress = byTopic.get(attempt.topicId);
    if (!progress) {
      progress = {
        failures: 0,
        lastExerciseId: attempt.exerciseId,
        reviewStep: 0,
        dueDayMs: undefined,
      };
      byTopic.set(attempt.topicId, progress);
    }
    progress.lastExerciseId = attempt.exerciseId;
    if (!attempt.passed) {
      progress.failures++;
      continue;
    }

    const answeredDayMs = Math.floor(attempt.answeredAtMs / DAY_MS) * DAY_MS;
    // Early repetitions cannot advance the schedule. A pass after a lapse
    // restarts the spacing instead of increasing it.
    if (progress.failures > 0) {
      progress.reviewStep = 0;
    } else if (progress.dueDayMs !== undefined) {
      if (answeredDayMs < progress.dueDayMs) continue;
      progress.reviewStep = Math.min(
        progress.reviewStep + 1, REVIEW_INTERVAL_DAYS.length - 1,
      );
    }
    progress.failures = 0;
    progress.dueDayMs =
      answeredDayMs + REVIEW_INTERVAL_DAYS[progress.reviewStep] * DAY_MS;
  }
  return byTopic;
};

const nextEligibleExercise = (
  exercises: readonly ChoiceExercise[],
  lastExerciseId: string | undefined,
  exposedExerciseIds: ReadonlySet<string> | undefined,
): ChoiceExercise | undefined => {
  const lastIndex = lastExerciseId === undefined ? -1 : exercises.findIndex(
    (exercise) => exercise.exerciseId === lastExerciseId,
  );
  for (let offset = 1; offset <= exercises.length; offset++) {
    const exercise = exercises[(lastIndex + offset) % exercises.length];
    if (!exposedExerciseIds?.has(exercise.exerciseId)) return exercise;
  }
  return undefined;
};

export const buildDailyPlan = (
  course: Course,
  attempts: readonly ConfirmedLearningAttempt[],
  day: string,
  tutorExposure?: readonly ExerciseIdentity[],
): DailyPlan => {
  const dayMs = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(dayMs) || utcDate(dayMs) !== day) {
    throw new RangeError('Plan day must be a UTC date in YYYY-MM-DD format');
  }

  const progressByTopic = collectProgress(course, attempts, dayMs + DAY_MS);
  const exposedExerciseIds = tutorExposure?.length ? new Set<string>() : undefined;
  if (exposedExerciseIds && tutorExposure) {
    for (const exposure of tutorExposure) {
      if (sameCourseRevision(exposure, course)) {
        exposedExerciseIds.add(exposure.exerciseId);
      }
    }
  }

  const gaps: DailyPlanItem[] = [];
  const reviews: (DailyPlanItem & { kind: 'review' })[] = [];
  const newTopics: DailyPlanItem[] = [];
  const lockedTopics: LockedTopic[] = [];
  const blockedTopics: BlockedPlanTopic[] = [];
  for (const topic of course.topics) {
    const { topicId, prerequisiteTopicIds, exercises } = topic;
    const missingPrerequisiteTopicIds = prerequisiteTopicIds.filter(
      (id) => progressByTopic.get(id)?.dueDayMs === undefined,
    );
    if (missingPrerequisiteTopicIds.length > 0) {
      lockedTopics.push({ topicId, missingPrerequisiteTopicIds });
      continue;
    }

    const progress = progressByTopic.get(topicId);
    const dueDayMs = progress?.dueDayMs;
    let action: PlanAction;
    if (progress && progress.failures >= GAP_FAILURES) {
      action = { kind: 'gap' };
    } else if (dueDayMs === undefined) {
      action = { kind: 'new' };
    } else if (dueDayMs <= dayMs) {
      action = { kind: 'review', dueOn: utcDate(dueDayMs) };
    } else {
      continue;
    }

    if (exercises.length === 0) continue;
    const exercise = nextEligibleExercise(
      exercises, progress?.lastExerciseId, exposedExerciseIds,
    );
    if (!exercise) {
      blockedTopics.push({ ...action, topicId, reason: 'all_exercises_exposed' });
      continue;
    }

    const { exerciseId } = exercise;
    if (action.kind === 'review') {
      reviews.push({ ...action, topicId, exerciseId });
    } else {
      const items = action.kind === 'gap' ? gaps : newTopics;
      items.push({ ...action, topicId, exerciseId });
    }
  }
  reviews.sort((a, b) => a.dueOn < b.dueOn ? -1 : Number(a.dueOn > b.dueOn));
  return { day, items: [...gaps, ...reviews, ...newTopics], lockedTopics, blockedTopics };
};
