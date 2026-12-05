import {
  buildDailyPlan,
  checkChoice,
  findChoiceExercise,
  findCourse,
  testCourse,
  type ChoiceExercise,
  type ExerciseIdentity,
  type DailyPlan,
  type DailyPlanItem,
  type LockedTopic,
  type Topic,
} from '@ophion/learning';
import {
  action, atom, computed, withAsync, withConnectHook, wrap,
  type Action, type AsyncExt, type Computed,
} from '@reatom/core';
import {
  runStudySyncV2,
  type ConflictedStudyAttempt,
  type ConfirmedStudyAttempt,
  type PendingStudyAttempt,
  type StudyConnectionV2,
  type StudyDraft,
  type StudyStore,
  type StudySyncRun,
} from '@/shared/study-sync';

type Selection = {
  readonly identity: ExerciseIdentity;
  readonly exercise: ChoiceExercise | null;
};

type ActiveExercise =
  | (Selection & { readonly kind: 'loading' })
  | (Selection & { readonly kind: 'open'; readonly draft: StudyDraft | null });

export type CheckResult =
  | { kind: 'not_checked' | 'busy' }
  | { kind: 'queued'; attemptId: string; localCheck: 'passed' | 'failed' };

type AttemptHistory = {
  readonly pending: readonly PendingStudyAttempt[];
  readonly confirmed: readonly ConfirmedStudyAttempt[];
  readonly conflicts: readonly ConflictedStudyAttempt[];
  readonly tutorExposure: readonly ExerciseIdentity[];
};

const courseExercises = testCourse.topics.flatMap(({ exercises }) => exercises);
const inTestCourse = ({ courseId, courseRevision }: ExerciseIdentity) =>
  courseId === testCourse.courseId && courseRevision === testCourse.courseRevision;
const utcDay = (date: Date) => date.toISOString().slice(0, 10);

type CourseExercise = {
  exercise: ChoiceExercise;
  hasDraft: boolean;
  hasAttempt: boolean;
  isPending: boolean;
  hasCredit: boolean;
  isExposed: boolean;
};

type CourseProgress = {
  plan: DailyPlan;
  topics: { topic: Topic; locked: LockedTopic | undefined; exercises: CourseExercise[] }[];
  next: CourseExercise | undefined;
  review: { exercise: ChoiceExercise; dueOn: string } | undefined;
  isComplete: boolean;
  completed: number;
  hasStarted: boolean;
};

export const findTutorTransfer = (
  exercises: readonly CourseExercise[],
  source: ChoiceExercise,
): CourseExercise | undefined => {
  let fallback: CourseExercise | undefined;
  for (const item of exercises) {
    if (item.exercise === source || item.isExposed) continue;
    if (!item.hasAttempt && !item.hasDraft) return item;
    fallback ??= item;
  }
  return fallback;
};

const getCourseProgress = (
  history: AttemptHistory | null,
  drafts: ReadonlyMap<string, StudyDraft>,
  resumeId: string | null,
  day: string,
): CourseProgress => {
  const confirmed = history?.confirmed ?? [];
  const exposure = history?.tutorExposure ?? [];
  const plan = buildDailyPlan(testCourse, confirmed, day, exposure);
  const exposed = new Set(exposure.filter(inTestCourse).map(({ exerciseId }) => exerciseId));
  const dayEnd = Date.parse(`${day}T00:00:00.000Z`) + 86_400_000;
  const credited = new Set<string>();
  const latestSubmissions = new Map<string, PendingStudyAttempt['submission']>();
  const record = ({ submission }: PendingStudyAttempt | ConfirmedStudyAttempt) => {
    if (!inTestCourse(submission)) return;
    const { exerciseId, answeredAt } = submission;
    const latest = latestSubmissions.get(exerciseId);
    if (!latest || answeredAt >= latest.answeredAt) latestSubmissions.set(exerciseId, submission);
  };
  const pendingIds = new Set<string>();
  for (const attempt of history?.pending ?? []) {
    record(attempt);
    if (inTestCourse(attempt.submission)) pendingIds.add(attempt.submission.attemptId);
  }
  for (const attempt of history?.conflicts ?? []) record(attempt);
  for (const attempt of confirmed) {
    record(attempt);
    const { submission, outcome } = attempt;
    if (inTestCourse(submission) && outcome.status === 'passed' && outcome.earnedCredit &&
      Date.parse(submission.answeredAt) < dayEnd) credited.add(submission.exerciseId);
  }
  const topics = testCourse.topics.map((topic) => ({
    topic,
    locked: plan.lockedTopics.find(({ topicId }) => topicId === topic.topicId),
    exercises: topic.exercises.map((exercise) => {
      const { exerciseId } = exercise;
      const draft = drafts.get(exerciseId);
      const submitted = latestSubmissions.get(exerciseId);
      return {
        exercise,
        hasDraft: draft?.unsubmitted ?? (draft !== undefined && draft.choiceId !== submitted?.answer.choiceId),
        hasAttempt: submitted !== undefined,
        isPending: submitted !== undefined && pendingIds.has(submitted.attemptId),
        hasCredit: credited.has(exerciseId),
        isExposed: exposed.has(exerciseId),
      };
    }),
  }));
  const available = topics.flatMap(({ locked, exercises }) => locked ? [] : exercises);
  const target = (item: DailyPlanItem | undefined) => available.find(({ exercise }) =>
    exercise.exerciseId === item?.exerciseId,
  );
  const resume = available.find(({ exercise }) => exercise.exerciseId === resumeId);
  const first = plan.items[0];
  const reviewItem = plan.items.find((item) => item.kind === 'review');
  const reviewTarget = reviewItem && target(reviewItem);
  const resumePlace = resume && (resume.hasDraft || (
    !resume.isExposed && first?.kind === 'new' && first.topicId === resume.exercise.topicId &&
    (resume.isPending || !resume.hasAttempt)
  ));
  const completed = topics.filter(({ exercises }) => exercises.some(({ hasCredit }) => hasCredit)).length;
  return {
    plan, topics, completed,
    next: (resumePlace ? resume : undefined) ?? available.find(({ hasDraft }) => hasDraft) ?? target(first),
    review: reviewItem && reviewTarget && { exercise: reviewTarget.exercise, dueOn: reviewItem.dueOn },
    isComplete: completed === topics.length,
    hasStarted: resumeId !== null || drafts.size > 0 || latestSubmissions.size > 0,
  };
};

type PracticeConnection = 'offline' | 'syncing' | 'online';
type DraftAnswer = Pick<StudyDraft, 'text' | 'choiceId'>;
type SyncResult = StudySyncRun | { kind: 'offline' };
type PracticeAction<Params extends unknown[], Result> =
  Action<Params, Promise<Result>> & AsyncExt<Params, Result, Error | undefined>;

export interface PracticeModel {
  readonly active: Computed<ActiveExercise | null>;
  readonly history: Computed<AttemptHistory | null>;
  readonly connection: Computed<PracticeConnection>;
  readonly refreshHistory: PracticeAction<[], void>;
  readonly course: Computed<CourseProgress>;
  readonly restoreCourse: PracticeAction<[], void>;
  readonly selectExercise: PracticeAction<[identity: ExerciseIdentity], void>;
  readonly saveDraft: PracticeAction<
    [identity: ExerciseIdentity, answer: DraftAnswer], boolean
  >;
  readonly checkAndQueue: PracticeAction<[], CheckResult>;
  readonly sync: PracticeAction<[verified: StudyConnectionV2 | null], SyncResult>;
  readonly recordTutorExposure: PracticeAction<[exercise: ExerciseIdentity], void>;
}

const isOffline = (result: StudySyncRun) => {
  if (result.kind !== 'submit_failed' && result.kind !== 'pull_failed') return false;
  const failure = result.kind === 'submit_failed'
    ? result.pullFailure ?? result.reply
    : result.reply;
  return failure.kind === 'offline' || failure.kind === 'disconnected' ||
    failure.kind === 'timeout' || failure.kind === 'protocol_error';
};

/** A page model for one open, caller-owned local profile store. */
export const reatomPracticeModel = (
  store: StudyStore,
  newAttemptId: () => string,
  now: () => Date = () => new Date(),
): PracticeModel => {
  const active = atom<ActiveExercise | null>(null, 'practice.active');
  const history = atom<AttemptHistory | null>(null, 'practice.history');
  const connection = atom<PracticeConnection>('offline', 'practice.connection');
  const isSyncing = atom(false, 'practice.isSyncing');
  const isChecking = atom(false, 'practice.isChecking');
  const day = atom(utcDay(now()), 'practice.day');
  const resumeId = atom<string | null>(null, 'practice.resumeId');
  const drafts = atom<ReadonlyMap<string, StudyDraft>>(new Map(), 'practice.courseDrafts');
  let verifiedConnection: StudyConnectionV2 | null = null;
  let pullAfterExposure = false;
  const recordDraft = (draft: StudyDraft) => {
    if (!inTestCourse(draft) || draft.choiceId === undefined) return;
    drafts.set((previous) => new Map(previous).set(draft.exerciseId, draft));
  };

  const refreshHistory = action(async () => {
    const [pending, confirmed, conflicts, tutorExposure] = await wrap(Promise.all([
      store.listPending(), store.listConfirmed(), store.listConflicts(), store.listTutorExposure(),
    ]));
    day.set(utcDay(now()));
    history.set({ pending, confirmed, conflicts, tutorExposure });
  }, 'practice.refreshHistory').extend(withAsync());

  const restoreCourse = action(async () => {
    const [saved, resume] = await wrap(Promise.all([
      Promise.all(courseExercises.map((exercise) => store.readDraft(exercise))),
      store.readResume(testCourse),
    ]));
    drafts.set(new Map(saved.flatMap((draft) =>
      draft?.choiceId === undefined ? [] : [[draft.exerciseId, draft]],
    )));
    resumeId.set(resume);
    await wrap(refreshHistory());
  }, 'practice.restoreCourse').extend(withAsync());

  const selectExercise = action(async (identity: ExerciseIdentity) => {
    const { courseId, courseRevision, exerciseId } = identity;
    const key = { courseId, courseRevision, exerciseId };
    const exercise = findChoiceExercise(findCourse(key), key) ?? null;
    const loading = { kind: 'loading', identity: key, exercise } as const;
    active.set(loading);
    const isCourseExercise = exercise !== null && inTestCourse(key);
    const [draft] = await wrap(Promise.all([
      store.readDraft(key), isCourseExercise ? store.saveResume(key) : undefined,
    ]));
    if (active() !== loading) return;
    if (isCourseExercise) resumeId.set(exercise.exerciseId);
    if (draft) recordDraft(draft);
    active.set({ kind: 'open', identity: key, exercise, draft });
  }, 'practice.selectExercise').extend(withAsync());

  const saveDraft = action(async (
    identity: ExerciseIdentity,
    answer: DraftAnswer,
  ) => {
    const current = active();
    if (current?.kind !== 'open' ||
      current.identity.courseId !== identity.courseId ||
      current.identity.courseRevision !== identity.courseRevision ||
      current.identity.exerciseId !== identity.exerciseId) {
      return false;
    }
    const { text, choiceId } = answer;
    const draft: StudyDraft = { ...current.identity, text, choiceId, unsubmitted: true };
    await wrap(store.saveDraft(draft));
    recordDraft(draft);
    const selected = active();
    if (selected?.kind === 'open' && selected.identity === current.identity) {
      active.set({ ...selected, draft });
    }
    return true;
  }, 'practice.saveDraft').extend(withAsync());

  const checkAndQueue = action(async (): Promise<CheckResult> => {
    if (isChecking()) return { kind: 'busy' };
    const selected = active();
    if (selected?.kind !== 'open' || selected.exercise === null) {
      return { kind: 'not_checked' };
    }
    isChecking.set(true);
    try {
      // A save already requested by the UI must win over the rendered draft.
      const draft = await wrap(store.readDraft(selected.identity));
      if (draft?.choiceId === undefined) return { kind: 'not_checked' };
      const saved = drafts().get(selected.identity.exerciseId);
      const openDraft = active();
      const { choiceId } = draft;
      const { status } = checkChoice(selected.exercise, { ...selected.identity, choiceId });
      if (status === 'not_checked') return { kind: status };

      const attemptId = newAttemptId();
      const queued = await wrap(store.enqueue({
        ...selected.identity,
        attemptId,
        answeredAt: now().toISOString(),
        answer: { kind: 'choice', choiceId },
      }, status));
      if (queued !== 'pending') throw new Error('Attempt UUID already in use');
      const submitted = { ...draft, unsubmitted: false };
      const current = active();
      if (current === openDraft && current?.kind === 'open' &&
        current.identity === selected.identity) active.set({ ...current, draft: submitted });
      if (drafts().get(selected.identity.exerciseId) === saved) recordDraft(submitted);
      await wrap(refreshHistory());
      return { kind: 'queued', attemptId, localCheck: status };
    } finally {
      isChecking.set(false);
    }
  }, 'practice.checkAndQueue').extend(withAsync());

  const sync = action(async (verified: StudyConnectionV2 | null): Promise<SyncResult> => {
    if (verified !== null && verified.scopeId !== store.scopeId) return { kind: 'scope_mismatch' };
    verifiedConnection = verified;
    if (verified === null) {
      connection.set('offline');
      return { kind: 'offline' } as const;
    }
    if (isSyncing()) return { kind: 'busy' } as const;

    const previous = connection();
    isSyncing.set(true);
    connection.set('syncing');
    try {
      const result = await wrap(runStudySyncV2(store, verified));
      await wrap(refreshHistory());
      if (connection() === 'syncing') {
        if (result.kind === 'busy') connection.set(previous);
        else connection.set(isOffline(result) ? 'offline' : 'online');
      }
      return result;
    } finally {
      isSyncing.set(false);
      if (connection() === 'syncing') connection.set('offline');
      const next = verifiedConnection;
      const needsFollowUp = pullAfterExposure || next !== verified;
      pullAfterExposure = false;
      if (next && needsFollowUp) void sync(next).catch(() => undefined);
    }
  }, 'practice.sync').extend(withAsync());

  const recordTutorExposure = action(async (exercise: ExerciseIdentity) => {
    if (!await wrap(store.recordTutorExposure(exercise))) return;
    await wrap(refreshHistory());
    const verified = verifiedConnection;
    if (!verified) return;
    // The active pull may have fixed its upper bound before the reservation.
    if (isSyncing()) pullAfterExposure = true;
    else void sync(verified).catch(() => undefined);
  }, 'practice.recordTutorExposure').extend(withAsync());

  return {
    active: computed(() => active(), 'practice.view.active'),
    history: computed(() => history(), 'practice.view.history'),
    connection: computed(() => connection(), 'practice.view.connection'),
    course: computed(() => getCourseProgress(history(), drafts(), resumeId(), day()), 'practice.course')
      .extend(withConnectHook(() => {
        let timer: ReturnType<typeof setTimeout>;
        const updateDay = wrap(() => {
          const date = now();
          const currentDay = utcDay(date);
          day.set(currentDay);
          const boundary = Date.parse(`${currentDay}T00:00:00.000Z`) + 86_400_000;
          timer = setTimeout(updateDay, boundary - date.getTime());
        });
        updateDay();
        return () => clearTimeout(timer);
      })),
    restoreCourse,
    refreshHistory,
    selectExercise,
    saveDraft,
    checkAndQueue,
    sync,
    recordTutorExposure,
  };
};
