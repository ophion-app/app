import { ArrowRight, BookOpen } from 'lucide-react';
import { Button } from '../kit/controls/Button';
import { Row } from '../kit/parts/Row';
import { testCourse } from '../../../learning/src/test-course';

export const COURSE = testCourse.title;
export const TOPICS = testCourse.topics;
export const FIRST_TOPIC = TOPICS[0];
export const EXERCISE = FIRST_TOPIC.exercises[0];
export const EXERCISE_COUNT = TOPICS.reduce(
  (total, topic) => total + topic.exercises.length, 0,
);

export function Catalog() {
  return (
    <section className="course-catalog">
      <div className="course-icon"><BookOpen size={24} aria-hidden /></div>
      <div className="course-intro">
        <div className="practice-label">2 темы · {EXERCISE_COUNT} упражнения</div>
        <div className="course-name">{COURSE}</div>
        <p className="practice-copy">
          Научитесь находить актуальные сведения и сравнивать объявления.
        </p>
      </div>
      <footer className="course-actions">
        <Button size="large" variant="primary" data-target="open-course"
          trailingIcon={<ArrowRight aria-hidden />}>
          Открыть курс
        </Button>
      </footer>
    </section>
  );
}

export function CourseOverview() {
  return (
    <section className="course-overview">
      <div className="course-progress">
        <span className="practice-label">Прогресс курса</span>
        <strong>0 из {EXERCISE_COUNT} упражнений</strong>
      </div>
      <div className="course-topics" aria-label="Темы курса">
        {TOPICS.map((topic, index) => (
          <Row key={topic.topicId} className="course-topic" pad={12}
            lead={<span className="course-index">0{index + 1}</span>}
            title={topic.title}
            subtitle={index === 0 ? 'Доступна · 2 упражнения' : 'После первой темы'}
            selected={index === 0} />
        ))}
      </div>
      <footer className="course-actions">
        <Button size="large" variant="primary" data-target="start-lesson"
          trailingIcon={<ArrowRight aria-hidden />}>
          Начать практику
        </Button>
      </footer>
    </section>
  );
}
