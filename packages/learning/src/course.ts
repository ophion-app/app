import type { ChoiceExerciseCriteria } from './index.ts';
import { sqlNullSampleCourse } from './sql-null-sample.ts';
import { testCourse } from './test-course.ts';

export type CourseIdentity = {
  readonly courseId: string;
  readonly courseRevision: string;
};

export type ExerciseIdentity = CourseIdentity & {
  readonly exerciseId: string;
};

export type ChoiceOption = {
  readonly choiceId: string;
  readonly label: string;
};

export type ChoiceExercise = ChoiceExerciseCriteria & {
  readonly kind: 'choice';
  readonly topicId: string;
  readonly prompt: string;
  readonly choices: readonly ChoiceOption[];
};

export type Topic = {
  readonly topicId: string;
  readonly title: string;
  readonly material: string;
  readonly prerequisiteTopicIds: readonly string[];
  readonly exercises: readonly ChoiceExercise[];
};

export type Course = CourseIdentity & {
  readonly schemaVersion: 1;
  readonly title: string;
  // Topic and exercise order breaks ties in the daily plan. Topic IDs and
  // exercise IDs are unique in a revision; prerequisites form a DAG.
  readonly topics: readonly Topic[];
};

const bundledCourses = [testCourse, sqlNullSampleCourse];

export const sameCourseRevision = (a: CourseIdentity, b: CourseIdentity): boolean =>
  a.courseId === b.courseId && a.courseRevision === b.courseRevision;

export const findCourse = (identity: CourseIdentity): Course | undefined =>
  bundledCourses.find((course) => sameCourseRevision(course, identity));

export const findChoiceExercise = (
  course: Course | undefined,
  identity: ExerciseIdentity,
): ChoiceExercise | undefined => {
  if (!course || !sameCourseRevision(course, identity)) return undefined;
  for (const topic of course.topics) {
    const exercise = topic.exercises.find((entry) =>
      entry.exerciseId === identity.exerciseId &&
      sameCourseRevision(entry, identity),
    );
    if (exercise) return exercise;
  }
  return undefined;
};
