import { findChoiceExercise, type Course, type ExerciseIdentity } from './course.ts';

export { findChoiceExercise, findCourse } from './course.ts';
export type {
  ChoiceExercise,
  ChoiceOption,
  Course,
  CourseIdentity,
  ExerciseIdentity,
  Topic,
} from './course.ts';
export { sqlNullSampleCourse } from './sql-null-sample.ts';
export { testCourse } from './test-course.ts';
export { buildDailyPlan } from './daily-plan.ts';
export type { BlockedPlanTopic, DailyPlan, DailyPlanItem, LockedTopic } from './daily-plan.ts';

export type ChoiceExerciseCriteria = ExerciseIdentity & {
  readonly choiceIds: readonly string[];
  readonly correctChoiceId: string;
};

export type ChoiceSelection = ExerciseIdentity & {
  readonly choiceId: string;
};

export type ChoiceCheckOutcome = {
  status: 'passed' | 'failed' | 'not_checked';
};

export const checkChoice = (
  exercise: ChoiceExerciseCriteria | undefined,
  selection: ChoiceSelection,
): ChoiceCheckOutcome => {
  if (
    exercise === undefined ||
    exercise.courseId !== selection.courseId ||
    exercise.courseRevision !== selection.courseRevision ||
    exercise.exerciseId !== selection.exerciseId ||
    !exercise.choiceIds.includes(selection.choiceId)
  ) {
    return { status: 'not_checked' };
  }

  return {
    status: exercise.correctChoiceId === selection.choiceId ? 'passed' : 'failed',
  };
};

export type LearningSubmission = ExerciseIdentity & {
  readonly attemptId: string;
  readonly answeredAt: string;
  readonly answer: { readonly kind: 'choice'; readonly choiceId: string };
};

export type LearningOutcome =
  | { readonly status: 'passed'; readonly earnedCredit: boolean }
  | { readonly status: 'failed' }
  | { readonly status: 'not_checked' };

export type ConfirmedLearningAttempt = {
  readonly submission: LearningSubmission;
  readonly outcome: LearningOutcome;
};

export const gradeChoiceAttempt = (
  course: Course | undefined,
  submission: LearningSubmission,
  assistance: 'independent' | 'assisted' | 'unknown',
): LearningOutcome => {
  const { courseId, courseRevision, exerciseId, answer: { choiceId } } = submission;
  const exercise = findChoiceExercise(course, submission);
  const { status } = checkChoice(exercise, {
    courseId, courseRevision, exerciseId, choiceId,
  });
  if (status !== 'passed') return { status };
  // Assistance is trusted practice context, not part of the submitted answer.
  return { status, earnedCredit: assistance === 'independent' };
};
