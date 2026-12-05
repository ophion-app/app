import {
  createTutorPreview,
  reduceTutorPreview,
  type LearningHostClient,
  type TutorAnchor,
  type TutorDialogue,
  type TutorGetReply,
  type TutorModel,
  type TutorPreview,
} from '@ophion/client';
import type { ChoiceExercise } from '@ophion/learning';
import { action, atom, computed, wrap } from '@reatom/core';
import type { ConfirmedStudyAttempt } from '@/shared/study-sync';

export type TutorClient = Pick<LearningHostClient,
  'tutorGet' | 'tutorModels' | 'tutorStart' | 'tutorClarify' | 'subscribeTutorEvents'
>;

export type AttemptContext = { anchor: TutorAnchor; problem: string; answer: string };

export const tutorContext = (
  exercise: ChoiceExercise,
  { submission, outcome }: ConfirmedStudyAttempt,
): AttemptContext | null => {
  const { attemptId, courseId, courseRevision, exerciseId, answer } = submission;
  if (outcome.status !== 'failed' || courseId !== exercise.courseId ||
    courseRevision !== exercise.courseRevision || exerciseId !== exercise.exerciseId) return null;
  const choice = exercise.choices.find(({ choiceId }) => choiceId === answer.choiceId);
  if (!choice) return null;
  return {
    anchor: { attemptId, courseId, courseRevision, exerciseId },
    problem: exercise.prompt,
    answer: choice.label,
  };
};

const requestMessages = {
  invalid_request: 'Хост не принял запрос к тьютору.',
  attempt_not_found: 'Хост не нашёл эту попытку.',
  attempt_not_failed: 'Хост не подтвердил ошибку в этой попытке.',
  model_unavailable: 'Выбранная модель недоступна. Другая модель не использовалась.',
  tutor_conflict: 'Обсуждение уже начато. Проверьте его состояние.',
  dialogue_not_found: 'Хост не нашёл обсуждение. Проверьте его состояние.',
  turn_unavailable: 'Это уточнение недоступно. Проверьте состояние обсуждения.',
  host_unavailable: 'Тьютор на хосте сейчас недоступен.',
} satisfies Record<Extract<TutorGetReply, { kind: 'request_failed' }>['error']['code'], string>;

const requestMessage = (reply: Exclude<TutorGetReply, { kind: 'result' }>) => {
  switch (reply.kind) {
    case 'request_failed': return requestMessages[reply.error.code];
    case 'offline':
    case 'disconnected': return 'Нет связи с учебным хостом.';
    case 'timeout': return 'Хост не ответил вовремя.';
    case 'invalid_params': return 'Не удалось подготовить запрос к тьютору.';
    case 'protocol_error': return 'Не удалось прочитать ответ учебного хоста.';
  }
};

type Catalog = { kind: 'idle' | 'loading' | 'error' } | { kind: 'ready'; models: TutorModel[] };
type Session = {
  client: TutorClient;
  read: number;
  // The first get on each connection supersedes any snapshot held while offline.
  hydrated: boolean;
};
export const MAX_TUTOR_CLARIFICATION_LENGTH = 1000;
type SendIntent = { model: TutorModel } | { text: string };
type Conversation = {
  connection: 'offline' | 'checking' | 'ready' | 'error';
  catalog: Catalog;
  dialogue: TutorDialogue | null;
  isSending: boolean;
};

const chooseTurn = (
  intent: SendIntent,
  { connection, catalog, dialogue, isSending }: Conversation,
) => {
  if (connection !== 'ready' || isSending) return null;
  if ('model' in intent) {
    const { model } = intent;
    if (dialogue || catalog.kind !== 'ready' || !catalog.models.includes(model)) return null;
    return { model, text: null };
  }
  const { text } = intent;
  if (!dialogue || dialogue.initial.status !== 'completed' || dialogue.clarification ||
    !text.trim() || text.length > MAX_TUTOR_CLARIFICATION_LENGTH) return null;
  return { model: dialogue.model, text };
};

const confirmsTurn = (
  incoming: TutorDialogue,
  operationId: string,
  turn: 'initial' | 'clarification',
  model: TutorModel,
) => {
  if (incoming.model.providerId !== model.providerId ||
    incoming.model.modelId !== model.modelId) return false;
  const replyTurn = turn === 'initial' ? incoming.initial : incoming.clarification?.turn;
  return replyTurn?.operationId === operationId;
};

/** A view of one immutable attempt; closing the panel does not cancel an approved turn. */
export const reatomAttemptTutor = (
  anchor: TutorAnchor,
  newOperationId: () => string,
  onExposure: () => Promise<void>,
) => {
  const state = atom({
    connection: 'offline' as 'offline' | 'checking' | 'ready' | 'error',
    catalog: { kind: 'idle' } as Catalog,
    dialogue: null as TutorDialogue | null,
    preview: null as TutorPreview | null,
    issue: null as string | null,
    isSending: false,
  }, 'practice.tutor.state');
  let session: Session | null = null;
  let exposureReported = false;

  const reportExposure = (incoming: TutorDialogue) => {
    if (incoming.anchor.attemptId !== anchor.attemptId ||
      incoming.anchor.courseId !== anchor.courseId ||
      incoming.anchor.courseRevision !== anchor.courseRevision ||
      incoming.anchor.exerciseId !== anchor.exerciseId) return false;
    if (!exposureReported) {
      exposureReported = true;
      void onExposure().catch(wrap(() => {
        exposureReported = false;
        state.set({ ...state(), issue: 'Не удалось сохранить отметку о разборе.' });
      }));
    }
    return true;
  };

  const acceptSnapshot = (incoming: TutorDialogue) => {
    if (!reportExposure(incoming)) return;
    const { dialogue, preview } = state();
    // The host creates at most one dialogue and appends at most one turn.
    if (dialogue && (dialogue.initial.operationId !== incoming.initial.operationId ||
      (dialogue.initial.status !== 'pending' && incoming.initial.status === 'pending') ||
      (dialogue.clarification && (!incoming.clarification ||
        (dialogue.clarification.turn.status !== 'pending' &&
          incoming.clarification.turn.status === 'pending'))))) return;
    const turn = preview?.turn === 'clarification' ? incoming.clarification?.turn : incoming.initial;
    const nextPreview = turn && (turn.status !== 'pending' || turn.operationId !== preview?.operationId)
      ? null : preview;
    state.set({ ...state(), dialogue: incoming, preview: nextPreview, issue: null });
  };

  const get = action(async (blocking = true) => {
    const current = session;
    if (!current) return;
    const read = ++current.read;
    if (blocking) state.set({ ...state(), connection: 'checking' });
    const reply = await wrap(current.client.tutorGet({ anchor }));
    if (session !== current || current.read !== read) return;
    if (reply.kind === 'result') {
      if (!current.hydrated) {
        current.hydrated = true;
        state.set({ ...state(), dialogue: null });
      }
      if (reply.result.dialogue) acceptSnapshot(reply.result.dialogue);
      state.set({ ...state(), connection: 'ready' });
    } else {
      state.set({ ...state(), connection: reply.kind === 'disconnected' || reply.kind === 'offline'
        ? 'offline' : 'error', preview: null, issue: requestMessage(reply) });
    }
  }, 'practice.tutor.get');

  const connect = action((client: TutorClient | null) => {
    state.set({ ...state(), connection: 'offline', catalog: { kind: 'idle' },
      preview: null, isSending: false, issue: null });
    if (!client) return undefined;
    const current: Session = { client, read: 0, hydrated: false };
    session = current;
    const unsubscribe = client.subscribeTutorEvents(wrap((event) => {
      if (session !== current || event.attemptId !== anchor.attemptId) return;
      const { preview, dialogue } = state();
      if (preview) {
        const next = reduceTutorPreview(preview, event);
        if (next !== preview) {
          state.set({ ...state(), preview: next });
          if (next.status !== 'streaming') void get(false);
          return;
        }
      }
      if (event.event === 'tutor.settled') {
        const known = event.turn === 'initial' ? dialogue?.initial : dialogue?.clarification?.turn;
        // A settle can arrive before an ACK or the first read, including from another device.
        if (!known || (known.operationId === event.operationId && known.status === 'pending')) {
          void get(false);
        }
      }
    }));
    void get();
    return () => {
      if (session === current) session = null;
      unsubscribe();
    };
  }, 'practice.tutor.connect');

  const loadModels = action(async () => {
    const current = session;
    const { catalog, connection, dialogue } = state();
    if (!current || connection !== 'ready' || dialogue || catalog.kind === 'loading') return;
    state.set({ ...state(), catalog: { kind: 'loading' }, issue: null });
    const reply = await wrap(current.client.tutorModels({}));
    if (session !== current || state().dialogue) return;
    if (reply.kind === 'result') {
      state.set({ ...state(), catalog: { kind: 'ready', models: reply.result.models } });
    } else {
      state.set({ ...state(), catalog: { kind: 'error' }, issue: requestMessage(reply),
        connection: reply.kind === 'disconnected' || reply.kind === 'offline' ? 'offline' : 'ready' });
    }
  }, 'practice.tutor.loadModels');

  const send = action(async (intent: SendIntent) => {
    const current = session;
    const turn = chooseTurn(intent, state());
    if (!current || !turn) return;
    const { model, text } = turn;
    const operationId = newOperationId();
    const kind = text === null ? 'initial' : 'clarification';
    const preview = createTutorPreview({ attemptId: anchor.attemptId, operationId, turn: kind });
    state.set({ ...state(), isSending: true, preview, issue: null });
    const consent = { approved: true, providerId: model.providerId, modelId: model.modelId } as const;
    const reply = await wrap(text === null
      ? current.client.tutorStart({ operationId, anchor, consent: { ...consent, disclosure: 'failed_attempt' } })
      : current.client.tutorClarify({ operationId, anchor, text,
        consent: { ...consent, disclosure: 'clarification_with_prior_context' } }));
    // Closing the panel while the request is in flight does not undo a reservation.
    if (reply.kind === 'result' && confirmsTurn(reply.result.dialogue, operationId, kind, model)) {
      reportExposure(reply.result.dialogue);
      if (session !== current) return;
      acceptSnapshot(reply.result.dialogue);
      state.set({ ...state(), isSending: false });
      return;
    }
    if (session !== current) return;
    const known = kind === 'initial' ? state().dialogue?.initial : state().dialogue?.clarification?.turn;
    if (known?.operationId === operationId) {
      state.set({ ...state(), isSending: false });
      return;
    }
    const issue = reply.kind === 'result' ? 'Не удалось подтвердить состояние обсуждения.' : requestMessage(reply);
    const isOffline = reply.kind === 'offline' || reply.kind === 'disconnected';
    state.set({ ...state(), isSending: false, preview: null, issue,
      connection: isOffline ? 'offline' : state().connection });
    if (reply.kind === 'request_failed' && reply.error.code === 'model_unavailable') {
      state.set({ ...state(), catalog: { kind: 'idle' } });
    } else if (!isOffline) {
      // A missed ACK cannot authorize another write. Read the host's record instead.
      void get();
    }
  }, 'practice.tutor.send');

  return { state: computed(() => state(), 'practice.tutor.view'), connect, get, loadModels, send };
};
