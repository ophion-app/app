import { BookOpen, Check } from 'lucide-react';
import { Stage } from '../kit/stage';
import type { Act } from '../kit/act';
import { Button } from '../kit/controls/Button';
import { Card } from '../kit/parts/Card';
import { Row } from '../kit/parts/Row';
import { Segmented } from '../kit/controls/Segmented';
import { States } from '../kit/motion/States';
import {
  Catalog, CourseOverview, COURSE, EXERCISE, EXERCISE_COUNT, FIRST_TOPIC,
} from './course-pages';
import './ophion.css';
import './practice.css';
import './course.css';

const PICK = EXERCISE.correctChoiceId;

type Scene = {
  page: 'catalog' | 'overview' | 'lesson';
  leaving: boolean;
  panel: 'material' | 'answer';
  selected: boolean;
  phase: 'idle' | 'checking' | 'queued';
};

const initial: Scene = {
  page: 'catalog', leaving: false, panel: 'material', selected: false, phase: 'idle',
};
const poster: Scene = {
  page: 'lesson', leaving: false, panel: 'answer', selected: true, phase: 'queued',
};
const rest = { wide: { x: 690, y: 28 }, compact: { x: 329, y: 48 } };

async function script(act: Act<Scene>) {
  await act.wait(1250);
  act.mark('open-course');
  await act.click({ at: 'open-course', x: 0.96, y: 0.65 });
  act.put({ leaving: true });
  await act.wait(140);
  act.put({ page: 'overview', leaving: false });
  await act.wait(2050);

  act.mark('start-lesson');
  await act.click({ at: 'start-lesson', x: 0.96, y: 0.65 });
  act.put({ leaving: true });
  await act.wait(140);
  act.put({ page: 'lesson', leaving: false });
  await act.wait(1850);

  if (act.layout === 'compact') {
    act.mark('open-answer');
    await act.click({ at: 'answer-tab', x: 0.84, y: 0.63 });
    act.put({ panel: 'answer' });
    await act.wait(950);
  }

  act.mark('choose');
  await act.click({ at: PICK, x: 0.9, y: 0.59 });
  act.put({ selected: true });
  await act.wait(900);

  act.mark('check');
  await act.click({ at: 'check-offline', x: 0.86, y: 0.6 });
  act.put({ phase: 'checking' });
  await act.wait(380);

  act.mark('payoff');
  act.put({ phase: 'queued' });
  await act.move(rest);
  await act.wait(2750);
}

export default function Practice() {
  return (
    <Stage
      width={720}
      height={414}
      compact={{ below: 720, width: 358, height: 502 }}
      initial={initial}
      poster={poster}
      script={script}
      play="once"
      className="ophion-practice"
      fidelity="realistic"
      cursor={{ at: rest, style: 'arrow', idle: 1700 }}
    >
      {(scene, _rect, layout) => {
        const compact = layout === 'compact';
        const queued = scene.phase === 'queued';
        const checking = scene.phase === 'checking';
        const lesson = scene.page === 'lesson';
        const title = scene.page === 'catalog' ? 'Курсы' : COURSE;
        const showAnswer = scene.panel === 'answer';

        return (
          <div className="practice-screen" data-panel={scene.panel}
            data-checked={queued || undefined}>
            <header className="practice-header">
              <div className="practice-label">
                {lesson ? 'Курсы / Практика' : 'Обучение в Ophion'}
              </div>
              <div className="practice-course">{title}</div>
              {lesson && <div className="practice-step">Упражнение 1 из {EXERCISE_COUNT}</div>}
            </header>
            <div className="course-route" data-leaving={scene.leaving || undefined}>
            <div key={scene.page} className="course-view" data-page={scene.page}>
            {scene.page === 'catalog' && <Catalog />}
            {scene.page === 'overview' && <CourseOverview />}
            {lesson && <section className="practice-lesson">
            {compact && (
              <Segmented
                items={['Материал', 'Ответ']}
                targets={['material-tab', 'answer-tab']}
                value={showAnswer ? 1 : 0}
                cursor="pointer"
                className="practice-tabs"
              />
            )}
            <div className="practice-panes">
              <Card
                className="practice-material"
                gap={12}
                inert={compact && showAnswer}
                aria-hidden={compact && showAnswer ? true : undefined}
              >
                {!compact && (
                  <div className="practice-label">
                    <BookOpen size={16} aria-hidden /> Материал
                  </div>
                )}
                <section className="practice-reading">
                  <div className="practice-article">
                    <div className="practice-topic">{FIRST_TOPIC.title}</div>
                    <p className="practice-copy">{FIRST_TOPIC.material}</p>
                  </div>
                  {compact && <p className="practice-material-hint">
                    Дальше: найдите источник с актуальными часами работы библиотеки.
                  </p>}
                </section>
              </Card>
              <Card
                className="practice-answer"
                gap={10}
                inert={compact && !showAnswer}
                aria-hidden={compact && !showAnswer ? true : undefined}
              >
                <div id="practice-question" className="practice-topic">
                  {EXERCISE.prompt}
                </div>
                <div className="practice-choices" role="radiogroup" aria-labelledby="practice-question">
                  {EXERCISE.choices.map(({ choiceId, label }) => {
                    const selected = scene.selected && choiceId === PICK;
                    return (
                      <Row
                        key={choiceId}
                        pad={8}
                        className="practice-choice"
                        data-target={choiceId}
                        data-cursor="pointer"
                        role="radio"
                        aria-checked={selected}
                        selected={selected}
                        lead={<span className="practice-radio" aria-hidden />}
                        title={label}
                      />
                    );
                  })}
                </div>
                <footer className="practice-footer">
                  <Button
                    data-target="check-offline"
                    className="practice-check"
                    data-queued={queued || undefined}
                    size="large"
                    variant={scene.selected && !queued ? 'primary' : 'tertiary'}
                    aria-disabled={!scene.selected || checking || queued}
                  >
                    <States
                      value={scene.phase}
                      states={{
                        idle: 'Проверить офлайн',
                        checking: 'Проверяем…',
                        queued: <>
                          <Check size={16} aria-hidden />
                          <strong>Проверено локально</strong>
                        </>,
                      }}
                    />
                  </Button>
                  <div className="practice-result">
                    <States
                      align="start"
                      value={queued ? 'queued' : 'idle'}
                      states={{
                        idle: <span className="practice-result-copy">
                          Зачёт подтверждает хост после синхронизации.
                        </span>,
                        queued: <span className="practice-result-copy">
                          <strong>Ожидает синхронизации</strong>
                          <span>Далее: часы работы бассейна</span>
                        </span>,
                      }}
                    />
                  </div>
                </footer>
              </Card>
            </div>
            </section>}
            </div>
            </div>
          </div>
        );
      }}
    </Stage>
  );
}
