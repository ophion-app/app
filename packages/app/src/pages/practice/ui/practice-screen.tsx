import { testCourse, type ChoiceExercise } from '@ophion/learning';
import { useAtom, useWrap } from '@reatom/react';
import { Link } from 'expo-router';
import { ArrowLeft, ArrowRight, BookOpen, Check, Lock, RotateCcw } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { withUnistyles } from 'react-native-unistyles';
import { findTutorTransfer, type PracticeModel } from '../model/practice';
import type { TutorClient } from '../model/tutor';
import { countLabel } from './count-label';
import { PracticeButton } from './practice-controls';
import { PracticeLesson } from './practice-lesson';
import { styles } from './practice-styles';

const CourseIcon = withUnistyles(BookOpen, (theme) => ({ color: theme.colors.primary }));
const LockIcon = withUnistyles(Lock, (theme) => ({ color: theme.colors.foregroundMuted }));
const CreditIcon = withUnistyles(Check, (theme) => ({ color: theme.colors.positive }));
const courseExercises = testCourse.topics.flatMap(({ exercises }) => exercises);
const exerciseCount = courseExercises.length;

export function PracticeFrame({ children }: { children: ReactNode }) {
  return (
    <View style={styles.safe}>
      <SafeAreaView style={{ flex: 1 }}>{children}</SafeAreaView>
    </View>
  );
}

export function PracticeNotice({
  message, tone = 'muted',
}: { message: string; tone?: 'muted' | 'warning' }) {
  return (
    <View style={styles.panel}>
      <Text
        accessibilityRole={tone === 'warning' ? 'alert' : undefined}
        aria-live="polite"
        accessibilityLiveRegion="polite"
        style={tone === 'warning' ? styles.warning : styles.muted}
      >
        {message}
      </Text>
    </View>
  );
}

type PracticeScreenProps = {
  model: PracticeModel;
  tutorClient: TutorClient | null;
  onReconnect: () => void;
  reconnecting: boolean;
  onSync?: () => void;
  children: ReactNode;
};

type OpenLesson = { exercise: ChoiceExercise; reviewDueOn?: string; startFresh: boolean };
type Page = 'catalog' | 'overview' | OpenLesson;
const planLabels = { new: 'Новая тема', gap: 'Закрепить тему', review: 'Повторение' };
const headingTabStop = Platform.OS === 'web' ? { tabIndex: -1 as const } : {};

export function PracticeScreen({ model, tutorClient, onReconnect, reconnecting, onSync, children }: PracticeScreenProps) {
  const [progress] = useAtom(model.course);
  const selectExercise = useWrap(model.selectExercise);
  const [page, setPage] = useState<Page>('catalog');
  const [openFailed, setOpenFailed] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const heading = useRef<Text>(null);
  const previousPage = useRef<Page>(page);
  const lesson = typeof page === 'object' ? page : null;
  const lessonIndex = lesson && courseExercises.indexOf(lesson.exercise);
  const review = progress.review;
  const next = progress.next?.exercise;
  const reviewFirst = progress.plan.items[0]?.kind === 'review';
  const nextLesson = lessonIndex === null || progress.isComplete ? undefined :
    courseExercises.find((exercise, index) =>
      index > lessonIndex && progress.topics.some(({ locked, exercises }) =>
        !locked && exercises.some((item) => item.exercise === exercise && !item.isExposed),
      ),
    );

  useEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (Platform.OS === 'web') heading.current?.focus();
  }, [page]);

  useEffect(() => {
    if (Platform.OS !== 'android' || page === 'catalog') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setPage(page === 'overview' ? 'catalog' : 'overview');
      return true;
    });
    return () => subscription.remove();
  }, [page]);

  const open = (exercise: ChoiceExercise, reviewDueOn?: string, startFresh = false) => {
    setOpenFailed(false);
    setPage({ exercise, reviewDueOn, startFresh });
    void selectExercise(exercise).catch(() => setOpenFailed(true));
  };
  const title = page === 'catalog' ? 'Курсы' : testCourse.title;

  return (
    <ScrollView ref={scroll} style={styles.scroll} keyboardShouldPersistTaps="handled">
      <View style={styles.frame}>
        <View style={styles.header}>
          {page === 'catalog' ? (
            <Link href="/" dismissTo style={styles.link}>‹ На главную</Link>
          ) : (
            <PracticeButton
              label={lesson ? 'К обзору курса' : 'Все курсы'}
              leading={ArrowLeft}
              ghost
              style={styles.back}
              onPress={() => setPage(lesson ? 'overview' : 'catalog')}
            />
          )}
          <Text style={styles.label}>{lesson ? 'Курсы / Практика' : 'Обучение в Ophion'}</Text>
          <View style={styles.headingRow}>
            <Text ref={heading} {...headingTabStop} accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
            {lessonIndex !== null && (
              <Text style={styles.muted}>
                {lesson?.reviewDueOn ? 'Повторение · ' : ''}Упражнение {lessonIndex + 1} из {exerciseCount}
              </Text>
            )}
          </View>
        </View>
        {page === 'catalog' && (
          <View style={styles.panel}>
            <View style={styles.catalogIntro}>
              <View style={styles.courseIcon}><CourseIcon size={24} /></View>
              <View style={styles.grow}>
                <Text style={styles.label}>
                  {countLabel(testCourse.topics.length, ['тема', 'темы', 'тем'])}
                  {' · '}{countLabel(exerciseCount, ['упражнение', 'упражнения', 'упражнений'])}
                </Text>
                <Text accessibilityRole="header" style={styles.heading}>{testCourse.title}</Text>
                <Text style={styles.body}>
                  Научитесь находить актуальные сведения и сравнивать объявления.
                </Text>
                {progress.isComplete && <Text style={styles.positive}>Курс пройден</Text>}
                {review && <Text style={styles.emphasis}>Пора повторить</Text>}
                {progress.plan.blockedTopics.length > 0 && (
                  <Text style={styles.warning}>Не все задания плана доступны для зачёта.</Text>
                )}
              </View>
            </View>
            <PracticeButton
              label="Открыть курс" primary trailing={ArrowRight} style={styles.cta}
              onPress={() => setPage('overview')}
            />
          </View>
        )}
        {page === 'overview' && (
          <View style={styles.panel}>
            <View style={styles.headingRow}>
              <Text style={styles.label}>Прогресс курса</Text>
              <Text style={styles.emphasis}>
                {progress.completed} из {testCourse.topics.length} · тем с зачётом
              </Text>
            </View>
            <CourseStatus complete={progress.isComplete}
              planEmpty={progress.plan.items.length === 0 && progress.plan.blockedTopics.length === 0}
              review={review} reviewFirst={reviewFirst} onOpen={open} />
            {next && (next !== review?.exercise || progress.next?.hasDraft) && (
              <View style={styles.stack}>
                <Text style={styles.emphasis}>{next.prompt}</Text>
                <PracticeButton
                  label={progress.hasStarted ? 'Продолжить' : 'Начать практику'}
                  primary={!reviewFirst} trailing={ArrowRight} style={styles.cta}
                  onPress={() => open(next, next === review?.exercise ? review.dueOn : undefined)}
                />
              </View>
            )}
            <View style={styles.divider}>
              <Text accessibilityRole="header" style={styles.label}>Темы курса</Text>
              {progress.topics.map(({ topic, locked, exercises }, index) => {
                const reason = locked?.missingPrerequisiteTopicIds.map((id) =>
                  testCourse.topics.find(({ topicId }) => topicId === id)?.title,
                ).join(', ');
                const planItem = progress.plan.items.find(({ topicId }) => topicId === topic.topicId);
                const blocked = progress.plan.blockedTopics.find(({ topicId }) => topicId === topic.topicId);
                const action = planItem ?? blocked;
                const planLabel = action ? planLabels[action.kind] : 'Доступна';
                return (
                  <View key={topic.topicId} style={[styles.topic, !locked && styles.topicAvailable]}>
                    <View style={styles.topicHeader}>
                      <Text style={styles.label}>{String(index + 1).padStart(2, '0')}</Text>
                      <View style={styles.grow}>
                        <Text style={styles.emphasis}>{topic.title}</Text>
                        <Text style={styles.muted}>
                          {locked ? `Закрыта до зачёта: ${reason}` :
                            `${countLabel(exercises.length, ['упражнение', 'упражнения', 'упражнений'])} · ${planLabel}`}
                        </Text>
                        {blocked && <Text style={styles.warning}>
                          {blocked.kind === 'review' ? 'Повторение недоступно для зачёта. ' : 'Зачёт недоступен. '}
                          Все упражнения темы разобраны с тьютором.
                        </Text>}
                      </View>
                      {locked && <LockIcon size={16} />}
                    </View>
                    {!locked && exercises.map(({ exercise, hasCredit, hasDraft, hasAttempt, isExposed }, exerciseIndex) => {
                      let status = 'Открыть';
                      if (hasDraft) status = 'Черновик';
                      else if (hasCredit) status = 'Зачтено';
                      else if (hasAttempt) status = 'Результат';
                      if (isExposed) status += ' · Практика без зачёта';
                      return (
                        <PracticeButton
                          key={exercise.exerciseId}
                          label={`Упражнение ${exerciseIndex + 1} · ${status}`}
                          accessibilityLabel={`${topic.title}. Упражнение ${exerciseIndex + 1}: ${exercise.prompt} ${status}`}
                          trailing={hasCredit ? CreditIcon : ArrowRight}
                          style={styles.exerciseLink}
                          onPress={() => open(exercise,
                            planItem?.kind === 'review' && planItem.exerciseId === exercise.exerciseId
                              ? planItem.dueOn : undefined,
                          )}
                        />
                      );
                    })}
                  </View>
                );
              })}
            </View>
          </View>
        )}
        {lesson && (
          <LessonSlot lesson={lesson} model={model} next={nextLesson} openFailed={openFailed}
            tutorClient={tutorClient} onReconnect={onReconnect} reconnecting={reconnecting}
            onOpen={open} onOverview={() => setPage('overview')} onSync={onSync} />
        )}
        <View style={lesson ? styles.hidden : undefined}>{children}</View>
      </View>
    </ScrollView>
  );
}

function CourseStatus({ complete, planEmpty, review, reviewFirst, onOpen }: {
  complete: boolean;
  planEmpty: boolean;
  review?: { exercise: ChoiceExercise; dueOn: string };
  reviewFirst: boolean;
  onOpen: (exercise: ChoiceExercise, dueOn: string) => void;
}) {
  if (!complete && !review) return null;
  return (
    <View style={styles.stack} aria-live="polite" accessibilityLiveRegion="polite">
      {complete && (
        <>
          <View style={styles.row}>
            <CreditIcon size={20} />
            <Text accessibilityRole="header" style={styles.heading}>Курс пройден</Text>
          </View>
          <Text style={styles.body}>
            Хост подтвердил самостоятельный зачёт по каждой теме. Повторения помогут сохранить навык.
          </Text>
        </>
      )}
      {review && (
        <>
          <Text accessibilityRole="header" style={styles.heading}>Пора повторить</Text>
          <Text style={styles.body}>
            Дневной план предлагает вернуться к освоенной теме, чтобы закрепить навык.
          </Text>
          <Text style={styles.emphasis}>{review.exercise.prompt}</Text>
          <PracticeButton
            label="Перейти к повторению" primary={reviewFirst} leading={RotateCcw} style={styles.cta}
            onPress={() => onOpen(review.exercise, review.dueOn)}
          />
        </>
      )}
      {complete && !review && planEmpty && (
        <Text style={styles.muted}>На сегодня повторений нет.</Text>
      )}
    </View>
  );
}

function LessonSlot({
  lesson, model, next, openFailed, tutorClient, onReconnect, reconnecting, onOpen, onOverview, onSync,
}: {
  lesson: OpenLesson;
  model: PracticeModel;
  next?: ChoiceExercise;
  openFailed: boolean;
  tutorClient: TutorClient | null;
  onReconnect: () => void;
  reconnecting: boolean;
  onOpen: (exercise: ChoiceExercise, reviewDueOn?: string, startFresh?: boolean) => void;
  onOverview: () => void;
  onSync?: () => void;
}) {
  const [progress] = useAtom(model.course);
  const [active] = useAtom(model.active);
  const { exercise, reviewDueOn, startFresh } = lesson;
  const entry = progress.topics.find(({ topic }) => topic.topicId === exercise.topicId);
  const current = entry?.exercises.find((item) => item.exercise === exercise);
  const openDraft = active?.kind === 'open' ? active.draft : null;
  if (entry?.locked && !openDraft?.unsubmitted) {
    return <PracticeNotice message="Сначала получите зачёт за предыдущую тему." />;
  }
  if (entry && current && active?.kind === 'open' && active.exercise === exercise) {
    const sameTopic = findTutorTransfer(entry.exercises, exercise);
    return (
      <PracticeLesson key={exercise.exerciseId} model={model} exercise={exercise}
        topic={entry.topic} draft={active.draft} isExposed={current.isExposed}
        next={reviewDueOn ? undefined : next}
        startFresh={startFresh} tutorClient={tutorClient} onReconnect={onReconnect} reconnecting={reconnecting}
        independentExercise={sameTopic?.exercise}
        onIndependent={(target) => onOpen(target, undefined, true)}
        reviewDueOn={reviewDueOn} courseComplete={progress.isComplete}
        onNext={onOpen} onOverview={onOverview} onSync={onSync} />
    );
  }
  if (openFailed) {
    return (
      <View style={styles.panel}>
        <Text accessibilityRole="alert" style={styles.warning}>Не удалось открыть черновик.</Text>
        <PracticeButton label="Открыть снова" onPress={() => onOpen(exercise, reviewDueOn, startFresh)} />
      </View>
    );
  }
  return <PracticeNotice message="Загружаем черновик…" />;
}
