import type { ChoiceExercise, ChoiceOption, Course } from './course.ts';

const identity = { courseId: 'test-course', courseRevision: '1' };
const checkTheSource = 'check-the-source';
const compareTheSources = 'compare-the-sources';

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

export const testCourse: Course = {
  ...identity,
  schemaVersion: 1,
  title: 'Тестовый курс',
  topics: [
    {
      topicId: checkTheSource,
      title: 'Проверьте, кто сообщил',
      material:
        'Расписание лучше уточнять у тех, кто за него отвечает. ' +
        'Ищите актуальное сообщение самой организации: старую листовку ' +
        'или пересказ могли не обновить после изменения часов.',
      prerequisiteTopicIds: [],
      exercises: [
        choice(checkTheSource, 'library-hours',
          'Библиотека изменила часы работы. Где проверить, открыта ли она сегодня?', [
            { choiceId: 'old-flyer', label: 'В старой листовке о библиотеке' },
            { choiceId: 'official-notice', label: 'В свежем объявлении библиотеки' },
          ], 'official-notice'),
        choice(checkTheSource, 'pool-hours',
          'После ремонта бассейн открылся по новому графику. ' +
          'Как узнать время первого сеанса в субботу?', [
            { choiceId: 'pool-announcement', label: 'Свериться с расписанием бассейна после ремонта' },
            { choiceId: 'chat-message', label: 'Взять время из старой переписки соседей' },
          ], 'pool-announcement'),
      ],
    },
    {
      topicId: compareTheSources,
      title: 'Сравните объявления',
      material:
        'Когда один организатор выпустил два разных объявления, проверьте ' +
        'дату публикации и к какому событию относится каждое. Для одного ' +
        'и того же события используйте более свежее уточнение.',
      prerequisiteTopicIds: [checkTheSource],
      exercises: [
        choice(compareTheSources, 'market-location',
          'В понедельник организатор объявил субботнюю ярмарку на площади. ' +
          'В пятницу он перенёс ту же ярмарку в павильон из-за дождя. Куда идти?', [
            { choiceId: 'old-notice', label: 'На площадь по объявлению от понедельника' },
            { choiceId: 'new-notice', label: 'В павильон по объявлению от пятницы' },
          ], 'new-notice'),
      ],
    },
  ],
};
