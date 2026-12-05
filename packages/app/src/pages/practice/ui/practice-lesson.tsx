import type { ChoiceExercise, Topic } from '@ophion/learning';
import { useAtom, useWrap } from '@reatom/react';
import { ArrowRight, BookOpen, Check, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { withUnistyles } from 'react-native-unistyles';
import type {
  ConflictedStudyAttempt, ConfirmedStudyAttempt, PendingStudyAttempt, StudyDraft,
} from '@/shared/study-sync';
import type { PracticeModel } from '../model/practice';
import { tutorContext, type TutorClient } from '../model/tutor';
import { PracticeButton, PracticeChoices } from './practice-controls';
import { styles } from './practice-styles';
import { PracticeTutor } from './practice-tutor';

const MaterialIcon = withUnistyles(BookOpen, (theme) => ({ color: theme.colors.foregroundMuted }));
const CorrectIcon = withUnistyles(Check, (theme) => ({ color: theme.colors.positive }));
const IncorrectIcon = withUnistyles(X, (theme) => ({ color: theme.colors.warning }));
const resultIcons = { passed: CorrectIcon, failed: IncorrectIcon, not_checked: null };
const headingTabStop = Platform.OS === 'web' ? { tabIndex: -1 as const } : {};
const resultTitles = { passed: 'Ответ правильный', failed: 'Ответ неверный', not_checked: 'Ответ не проверен' };

type LessonProps = {
  model: PracticeModel;
  exercise: ChoiceExercise;
  topic: Topic;
  draft: StudyDraft | null;
  next: ChoiceExercise | undefined;
  isExposed: boolean;
  reviewDueOn?: string;
  startFresh: boolean;
  tutorClient: TutorClient | null;
  onReconnect: () => void;
  reconnecting: boolean;
  independentExercise: ChoiceExercise | undefined;
  onIndependent: (exercise: ChoiceExercise) => void;
  courseComplete: boolean;
  onNext: (exercise: ChoiceExercise) => void;
  onOverview: () => void;
  onSync?: () => void;
};

export function PracticeLesson({
  model, exercise, topic, draft, next, isExposed, reviewDueOn, startFresh, courseComplete,
  tutorClient, onReconnect, reconnecting, independentExercise, onIndependent, onNext, onOverview, onSync,
}: LessonProps) {
  const [history] = useAtom(model.history);
  const [connection] = useAtom(model.connection);
  const saveDraft = useWrap(model.saveDraft);
  const checkAndQueue = useWrap(model.checkAndQueue);
  const recordTutorExposure = useWrap(model.recordTutorExposure);
  const [picked, setPicked] = useState<string>();
  const [attemptId, setAttemptId] = useState<string>();
  const [editing, setEditing] = useState(startFresh);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string>();
  const resultHeading = useRef<Text>(null);
  const questionHeading = useRef<Text>(null);

  const latest = findLessonAttempt(history, exercise, attemptId);
  const { result, choice } = getLessonAnswer(latest, draft, { editing, picked, reviewDueOn });
  const { earnedCredit, hostOutcome, resultStatus, isPending, hasConflict } = getResultStatus(result);
  const saved = choice !== undefined && draft?.choiceId === choice;
  const [panel, setPanel] = useState<'material' | 'answer'>(
    startFresh || reviewDueOn || draft || latest ? 'answer' : 'material',
  );
  const previousPanel = useRef(panel);
  const resultId = result?.submission.attemptId;
  const tutor = result && 'outcome' in result ? tutorContext(exercise, result) : null;

  useEffect(() => {
    if (Platform.OS === 'web' && resultId !== undefined && resultId === attemptId) {
      resultHeading.current?.focus();
    }
  }, [resultId, attemptId]);

  useEffect(() => {
    const switchedToAnswer = panel === 'answer' && previousPanel.current !== panel;
    previousPanel.current = panel;
    if (Platform.OS === 'web' && (editing || switchedToAnswer)) questionHeading.current?.focus();
  }, [editing, panel]);

  const choose = (id: string) => {
    if (id === choice && saved) return;
    setPicked(id);
    setError(undefined);
    void saveDraft(exercise, { text: '', choiceId: id }).catch(() => {
      setError('Не удалось сохранить выбор. Выберите ответ ещё раз.');
    });
  };

  const check = async () => {
    if (!saved || checking) return;
    setError(undefined);
    setChecking(true);
    try {
      const result = await checkAndQueue();
      if (result.kind !== 'queued') return;
      setAttemptId(result.attemptId);
      setEditing(false);
      setPicked(undefined);
      onSync?.();
    } catch {
      setError('Не удалось проверить ответ. Попробуйте ещё раз.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <View style={styles.lesson}>
      <View style={styles.segments} role="group" accessibilityLabel="Панели урока">
        <PracticeButton label="Материал" selected={panel === 'material'} onPress={() => setPanel('material')} />
        <PracticeButton label="Ответ" selected={panel === 'answer'} onPress={() => setPanel('answer')} />
      </View>
      <View style={styles.split}>
        <View style={[styles.pane, styles.material, panel === 'answer' && styles.hiddenOnCompact]}>
          <View style={styles.row}><MaterialIcon size={16} /><Text style={styles.label}>Материал</Text></View>
          <Text accessibilityRole="header" style={styles.heading}>{topic.title}</Text>
          <Text style={styles.body} selectable>{topic.material}</Text>
          <PracticeButton label="К ответу" trailing={ArrowRight} style={styles.compactAction} onPress={() => setPanel('answer')} />
        </View>
        <View style={[styles.pane, styles.answer, panel === 'material' && styles.hiddenOnCompact]}>
          <Text ref={questionHeading} {...headingTabStop} accessibilityRole="header" style={styles.heading}>
            {exercise.prompt}
          </Text>
          {isExposed && <Text style={styles.warning}>Разобрано с тьютором. Можно практиковаться без зачёта.</Text>}
          {result ? (
            <View style={[styles.option, styles.selected]}>
              <View style={styles.radio}><View style={styles.radioDot} /></View>
              <Text style={styles.optionText}>
                <Text style={styles.muted}>Ваш ответ: </Text>
                {exercise.choices.find(({ choiceId }) => choiceId === result.submission.answer.choiceId)?.label}
              </Text>
            </View>
          ) : (
            <PracticeChoices choices={exercise.choices} value={choice} disabled={checking} onChange={choose} />
          )}
          {error && <Text accessibilityRole="alert" style={styles.warning}>{error}</Text>}
          {result ? (
            <>
              <LessonResult heading={resultHeading} status={resultStatus}
                checkedByHost={hostOutcome !== undefined} earned={earnedCredit === true}
                pending={isPending} conflict={hasConflict} exposed={isExposed} />
              {tutor && (
                <PracticeTutor key={tutor.anchor.attemptId} context={tutor} client={tutorClient}
                  reconnecting={reconnecting} onReconnect={onReconnect}
                  next={independentExercise} onNext={onIndependent} onExposure={recordTutorExposure} />
              )}
              {isPending && resultStatus === 'failed' && (
                <Text style={styles.muted}>
                  Обсуждение откроется после подтверждения ошибки хостом.
                </Text>
              )}
              <View style={styles.lessonActions}>
                <LessonNext next={next} onNext={onNext} onOverview={onOverview}
                  courseComplete={courseComplete} />
                {isPending && onSync && (
                  <PracticeButton label="Синхронизировать" disabled={connection === 'syncing'} onPress={onSync} />
                )}
                <PracticeButton
                  label="Повторить упражнение"
                  onPress={() => {
                    setPicked(undefined);
                    setAttemptId(undefined);
                    setEditing(true);
                  }}
                />
              </View>
            </>
          ) : (
            <>
              <PracticeButton
                label={checking ? 'Проверяем…' : 'Проверить офлайн'}
                primary
                disabled={!saved || checking || connection === 'syncing'}
                onPress={() => void check()}
              />
              {!isExposed && <Text style={styles.muted}>Зачёт подтверждает хост после синхронизации.</Text>}
            </>
          )}
        </View>
      </View>
    </View>
  );
}

type LessonAttempt = PendingStudyAttempt | ConfirmedStudyAttempt | ConflictedStudyAttempt;

function findLessonAttempt(history: {
  confirmed: readonly ConfirmedStudyAttempt[];
  pending: readonly PendingStudyAttempt[];
  conflicts: readonly ConflictedStudyAttempt[];
} | null, exercise: ChoiceExercise, attemptId?: string): LessonAttempt | undefined {
  let latest: LessonAttempt | undefined;
  if (!history) return latest;
  for (const attempt of [...history.confirmed, ...history.pending, ...history.conflicts]) {
    const { submission } = attempt;
    if (submission.courseId !== exercise.courseId || submission.courseRevision !== exercise.courseRevision ||
      submission.exerciseId !== exercise.exerciseId) continue;
    if (attemptId !== undefined && submission.attemptId === attemptId) return attempt;
    if (attemptId === undefined && (latest === undefined || submission.answeredAt >= latest.submission.answeredAt)) {
      latest = attempt;
    }
  }
  return latest;
}

function getLessonAnswer(latest: LessonAttempt | undefined, draft: StudyDraft | null, {
  editing, picked, reviewDueOn,
}: { editing: boolean; picked?: string; reviewDueOn?: string }) {
  const hasDraft = draft?.unsubmitted ?? (
    draft?.choiceId !== undefined && draft.choiceId !== latest?.submission.answer.choiceId
  );
  const current = latest && (!reviewDueOn || latest.submission.answeredAt.slice(0, 10) >= reviewDueOn)
    ? latest : undefined;
  const savedChoice = hasDraft ? draft?.choiceId : current?.submission.answer.choiceId;
  const choice = picked ?? (editing && !hasDraft ? undefined : savedChoice);
  const result = !editing && !hasDraft && current?.submission.answer.choiceId === choice ? current : undefined;
  return { choice, result };
}

function getResultStatus(result: LessonAttempt | undefined) {
  const outcome = result && 'outcome' in result ? result.outcome : undefined;
  const local = result && 'localCheck' in result ? result.localCheck : null;
  const hasConflict = result !== undefined && 'conflict' in result;
  return {
    earnedCredit: outcome?.status === 'passed' && outcome.earnedCredit,
    hostOutcome: outcome?.status,
    resultStatus: local ?? outcome?.status ?? 'not_checked',
    isPending: result !== undefined && !outcome && !hasConflict,
    hasConflict,
  };
}

function LessonNext({ next, onNext, onOverview, courseComplete }: Pick<
  LessonProps, 'next' | 'onNext' | 'onOverview' | 'courseComplete'
>) {
  if (!next) return <PracticeButton
    label={courseComplete ? 'К итогам курса' : 'Вернуться к плану'} primary onPress={onOverview}
  />;
  return (
    <PracticeButton label="Следующее упражнение" trailing={ArrowRight} primary onPress={() => onNext(next)} />
  );
}

function LessonResult({ heading, status, checkedByHost, earned, pending, conflict, exposed }: {
  heading: React.RefObject<Text | null>;
  status: keyof typeof resultTitles;
  checkedByHost: boolean;
  earned: boolean;
  pending: boolean;
  conflict: boolean;
  exposed: boolean;
}) {
  const ResultIcon = resultIcons[status];
  let creditMessage = 'Без зачёта';
  if (earned) creditMessage = 'Зачёт подтверждён хостом';
  else if (pending && !exposed) creditMessage = 'Зачёт пока не подтверждён';
  else if (checkedByHost && status === 'passed') creditMessage = 'Проверено без зачёта';
  return (
    <View style={styles.result}>
      <View style={styles.row}>
        {ResultIcon && <ResultIcon size={18} />}
        <Text ref={heading} {...headingTabStop} accessibilityRole="header" style={styles.emphasis}>
          {resultTitles[status]}
        </Text>
      </View>
      <Text style={styles.muted}>
        {checkedByHost ? 'Проверено хостом' : 'Проверено на этом устройстве'}
      </Text>
      <Text aria-live="polite" accessibilityLiveRegion="polite" style={earned ? styles.positive : styles.muted}>
        {creditMessage}
        {pending && ' · Ожидает синхронизации'}
        {conflict && ' · Не удалось синхронизировать попытку'}
      </Text>
    </View>
  );
}
