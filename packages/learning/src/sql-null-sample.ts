import type { ChoiceExercise, ChoiceOption, Course } from './course.ts';

const identity = { courseId: 'sql-null-sample', courseRevision: '1' };

const choice = (
  topicId: string,
  exerciseId: string,
  prompt: string,
  choices: readonly ChoiceOption[],
  correctChoiceId: string,
): ChoiceExercise => ({
  ...identity,
  kind: 'choice',
  topicId,
  exerciseId,
  prompt,
  choices,
  choiceIds: choices.map(({ choiceId }) => choiceId),
  correctChoiceId,
});

// Original sample for the first end-to-end flow, not the release course.
export const sqlNullSampleCourse: Course = {
  ...identity,
  schemaVersion: 1,
  title: 'Missing values in SQL',
  topics: [
    {
      topicId: 'test-for-null',
      title: 'Test for a missing value',
      material:
        'The equipment register leaves returned_at NULL until a tool comes back. ' +
        'NULL marks a missing value; it is not an empty string or zero. Comparing ' +
        'anything to NULL with = gives UNKNOWN. Use IS NULL to test for absence ' +
        'and IS NOT NULL to test for presence.',
      prerequisiteTopicIds: [],
      exercises: [
        choice('test-for-null', 'open-loans',
          'Which WHERE condition finds tools that have not been returned?', [
            { choiceId: 'equals-null', label: 'returned_at = NULL' },
            { choiceId: 'is-null', label: 'returned_at IS NULL' },
            { choiceId: 'is-not-null', label: 'returned_at IS NOT NULL' },
          ], 'is-null'),
        choice('test-for-null', 'known-depths',
          'An unsurveyed pond has depth_m set to NULL. Which condition keeps ' +
          'all measured depths, including a measurement of 0?', [
            { choiceId: 'positive', label: 'depth_m > 0' },
            { choiceId: 'not-equal-null', label: 'depth_m <> NULL' },
            { choiceId: 'is-not-null', label: 'depth_m IS NOT NULL' },
          ], 'is-not-null'),
      ],
    },
    {
      topicId: 'filter-unknown',
      title: 'Predict which rows a filter keeps',
      material:
        'WHERE keeps rows only when the condition is TRUE. For a missing ' +
        'temperature, temperature > 8 is UNKNOWN, not FALSE. Negating it leaves ' +
        'UNKNOWN. Add an explicit IS NULL branch if missing values should survive.',
      prerequisiteTopicIds: ['test-for-null'],
      exercises: [
        choice('filter-unknown', 'negated-temperature',
          'A cooler has no recorded temperature. Does WHERE NOT (temperature > 8) ' +
          'keep that cooler?', [
            { choiceId: 'yes', label: 'Yes: NOT makes an unknown comparison true' },
            { choiceId: 'no', label: 'No: NOT UNKNOWN is still UNKNOWN' },
          ], 'no'),
        choice('filter-unknown', 'slow-or-unmeasured',
          'Which filter keeps deliveries that took more than 30 minutes as well ' +
          'as deliveries with no recorded duration?', [
            { choiceId: 'and', label: 'minutes > 30 AND minutes IS NULL' },
            { choiceId: 'comparison', label: 'minutes > 30' },
            { choiceId: 'or', label: 'minutes > 30 OR minutes IS NULL' },
          ], 'or'),
      ],
    },
    {
      topicId: 'count-missing',
      title: 'Count rows and missing readings',
      material:
        'After WHERE filters rows, COUNT(*) counts every remaining row, while ' +
        'COUNT(column) counts remaining rows with a non-NULL value in that column. ' +
        'Subtract the two to count remaining rows with a missing value.',
      prerequisiteTopicIds: ['filter-unknown'],
      exercises: [
        choice('count-missing', 'missing-rain-readings',
          'A rain log contains 12 rows, of which 9 have a recorded amount_mm. ' +
          'Which expression returns the number of missing readings?', [
            { choiceId: 'all', label: 'COUNT(*)' },
            { choiceId: 'difference', label: 'COUNT(*) - COUNT(amount_mm)' },
            { choiceId: 'recorded', label: 'COUNT(amount_mm)' },
          ], 'difference'),
        choice('count-missing', 'filtered-temperature-count',
          'Three readings are NULL and four are non-NULL. What does ' +
          'SELECT COUNT(temperature) FROM readings WHERE temperature IS NULL return?', [
            { choiceId: 'zero', label: '0' },
            { choiceId: 'three', label: '3' },
            { choiceId: 'four', label: '4' },
          ], 'zero'),
      ],
    },
  ],
};
