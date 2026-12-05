import type { TutorModel, TutorTurn } from '@ophion/client';
import type { ChoiceExercise } from '@ophion/learning';
import { useAtom, useWrap } from '@reatom/react';
import { uuid } from 'expo-modules-core';
import { ArrowRight, MessageCircle } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import {
  MAX_TUTOR_CLARIFICATION_LENGTH,
  reatomAttemptTutor,
  type AttemptContext,
  type TutorClient,
} from '../model/tutor';
import { PracticeButton, PracticeChoices, PracticeField } from './practice-controls';
import { styles } from './practice-styles';

const headingTabStop = Platform.OS === 'web' ? { tabIndex: -1 as const } : {};
const turnMessages = {
  provider_unavailable: 'Выбранный провайдер недоступен.',
  provider_refused: 'Провайдер отклонил запрос.',
  provider_timeout: 'Провайдер не ответил вовремя.',
  output_limit: 'Ответ провайдера превысил допустимый размер.',
  interrupted: 'Подготовка ответа прервалась.',
} satisfies Record<Extract<TutorTurn, { status: 'failed' }>['code'], string>;

const costLabels = {
  free: 'Без оплаты провайдеру',
  paid: 'Платное использование',
  unknown: 'Стоимость неизвестна',
} satisfies Record<TutorModel['cost']['kind'], string>;

const modelLabel = ({ modelLabel, providerLabel, providerKind, cost }: TutorModel) => {
  const locality = providerKind === 'local' ? 'локальный провайдер' : 'внешний провайдер';
  return `${modelLabel} · ${providerLabel} (${locality})\n${costLabels[cost.kind]}`;
};

type PracticeTutorProps = {
  context: AttemptContext;
  client: TutorClient | null;
  reconnecting: boolean;
  onReconnect: () => void;
  next: ChoiceExercise | undefined;
  onNext: (exercise: ChoiceExercise) => void;
  onExposure: (exercise: AttemptContext['anchor']) => Promise<void>;
};

export function PracticeTutor({ context, client, reconnecting, onReconnect, next, onNext, onExposure }: PracticeTutorProps) {
  const [model] = useState(() => reatomAttemptTutor(context.anchor, uuid.v4, () => onExposure(context.anchor)));
  const [{ connection, catalog, dialogue, preview, issue, isSending }] = useAtom(model.state);
  const connect = useWrap(model.connect);
  const get = useWrap(model.get);
  const loadModels = useWrap(model.loadModels);
  const send = useWrap(model.send);
  const [isOpen, setOpen] = useState(false);
  const [selected, setSelected] = useState<TutorModel | null>(null);
  const [review, setReview] = useState<{ text: string; client: TutorClient | null } | null>(null);
  const [text, setText] = useState('');
  const heading = useRef<Text>(null);
  const entry = useRef<Text>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    return connect(client);
  }, [isOpen, client, connect]);

  useEffect(() => {
    if (Platform.OS === 'web') {
      if (isOpen) heading.current?.focus();
      else if (wasOpen.current) entry.current?.focus();
    }
    wasOpen.current = isOpen;
  }, [isOpen]);

  const close = () => {
    setOpen(false);
    setSelected(null);
    setReview(null);
  };

  const initial = dialogue?.initial;
  const clarification = dialogue?.clarification;
  const pending = isSending || initial?.status === 'pending' || clarification?.turn.status === 'pending';
  const isReady = connection === 'ready';
  const models = catalog.kind === 'ready' ? catalog.models : null;
  const modelOptions = models?.map((item, index) => ({ choiceId: String(index), label: modelLabel(item) }));
  const selectedIndex = selected && models ? models.indexOf(selected) : -1;
  const canClarify = initial?.status === 'completed' && !clarification && !pending;
  const reviewText = review?.client === client ? review.text : null;
  const pendingText = preview?.status === 'streaming' ? preview.text : '';

  useEffect(() => {
    if (!isOpen || !isReady || !pending || isSending) return;
    // Recover if the socket drops silently or a settle notification is missed.
    const timer = setInterval(() => void get(false), 5000);
    return () => clearInterval(timer);
  }, [isOpen, isReady, pending, isSending, get]);

  if (!isOpen) {
    return (
      <View style={styles.stack}>
        <Text ref={entry} {...headingTabStop} style={styles.muted}>
          {client ? 'Разберите эту ошибку с тьютором. Обсуждение не даёт зачёт.' :
            'Для обсуждения с тьютором подключитесь к учебному хосту.'}
        </Text>
        <PracticeButton label="Обсудить ошибку" leading={MessageCircle} onPress={() => setOpen(true)} />
      </View>
    );
  }

  return (
    <View style={styles.tutorPanel} accessibilityLabel="Обсуждение ошибки">
      <Text ref={heading} {...headingTabStop} accessibilityRole="header" style={styles.heading}>Тьютор</Text>
      <Text style={styles.muted}>После начала разбора это упражнение можно повторять, но уже без зачёта.</Text>
      {dialogue && <Text style={styles.muted}>{modelLabel(dialogue.model)}</Text>}
      {connection === 'checking' && (
        <Text style={styles.muted} accessibilityLiveRegion="polite">Проверяем обсуждение на хосте…</Text>
      )}
      {issue && <Text style={styles.warning} accessibilityRole="alert">{issue}</Text>}
      {connection === 'offline' && (
        <View style={styles.stack}>
          {!issue && <Text style={styles.muted}>Нет связи с учебным хостом.</Text>}
          <PracticeButton label="Подключиться к хосту" disabled={reconnecting} onPress={onReconnect} />
        </View>
      )}
      {connection === 'error' && (
        <PracticeButton label="Проверить состояние обсуждения" onPress={() => void get()} />
      )}
      {isReady && !dialogue && !pending && (
        <View style={styles.stack}>
          {catalog.kind === 'loading' && <Text style={styles.muted}>Загружаем список моделей…</Text>}
          {(catalog.kind === 'idle' || catalog.kind === 'error') && (
            <PracticeButton label="Показать доступные модели" onPress={() => void loadModels()} />
          )}
          {modelOptions?.length === 0 && (
            <View style={styles.stack}>
              <Text style={styles.muted}>На этом хосте нет доступных моделей для тьютора.</Text>
              <PracticeButton label="Обновить список моделей" onPress={() => void loadModels()} />
            </View>
          )}
          {!!modelOptions?.length && models && (
            <PracticeChoices label="Модель тьютора" choices={modelOptions}
              value={selectedIndex < 0 ? undefined : String(selectedIndex)}
              onChange={(id) => setSelected(models[Number(id)])} />
          )}
          {selected && selectedIndex >= 0 && (
            <View style={styles.tutorPreview}>
              <Text accessibilityRole="header" style={styles.emphasis}>Что получит выбранная модель</Text>
              <Disclosure context={context} />
              <PracticeButton label="Разрешить передачу и начать обсуждение" primary
                onPress={() => void send({ model: selected })} />
            </View>
          )}
        </View>
      )}
      {initial && <TutorReply label="Ответ тьютора" turn={initial} />}
      {clarification && (
        <View style={styles.stack}>
          <Text style={styles.label}>Ваше уточнение</Text>
          <Text style={styles.body} selectable>{clarification.text}</Text>
          <TutorReply label="Ответ на уточнение" turn={clarification.turn} />
        </View>
      )}
      {pending && (
        <View style={styles.stack}>
          <Text style={styles.muted} aria-live="polite" accessibilityLiveRegion="polite">Тьютор готовит ответ…</Text>
          {pendingText !== '' && (
            <View style={styles.tutorPreview}>
              <Text style={styles.label}>Предварительный текст</Text>
              <Text style={styles.body}>{pendingText}</Text>
            </View>
          )}
        </View>
      )}
      {isReady && canClarify && (
        <View style={styles.stack}>
          {reviewText === null ? (
            <>
              <PracticeField label="Одно уточнение (необязательно)" value={text} onChangeText={setText}
                multiline maxLength={MAX_TUTOR_CLARIFICATION_LENGTH} />
              <PracticeButton label="Проверить, что будет отправлено" disabled={!text.trim()}
                onPress={() => setReview({ text, client })} />
            </>
          ) : (
            <View style={styles.tutorPreview}>
              <Text accessibilityRole="header" style={styles.emphasis}>Что получит та же модель</Text>
              <Disclosure context={context} />
              <Text style={styles.label}>Предыдущий ответ тьютора</Text>
              <Text style={styles.body} selectable>{initial.text}</Text>
              <Text style={styles.label}>Ваше уточнение</Text>
              <Text style={styles.body} selectable>{reviewText}</Text>
              <PracticeButton label="Разрешить передачу и отправить уточнение" primary onPress={() => {
                setReview(null);
                void send({ text: reviewText });
              }} />
              <PracticeButton label="Изменить уточнение" onPress={() => setReview(null)} />
            </View>
          )}
        </View>
      )}
      {initial?.status === 'completed' && !pending && (
        <View style={styles.divider}>
          {next ? (
            <>
              <Text style={styles.muted}>
                Попробуйте применить тот же принцип без подсказки. Возможность зачёта проверит хост.
              </Text>
              <PracticeButton label="К другому упражнению по этой теме" trailing={ArrowRight}
                onPress={() => onNext(next)} />
            </>
          ) : <Text style={styles.muted}>В этой теме не осталось других упражнений без разбора.</Text>}
        </View>
      )}
      <PracticeButton label={selectedIndex >= 0 && !dialogue && !pending ? 'Не отправлять' : 'Вернуться к упражнению'}
        onPress={close} />
    </View>
  );
}

function Disclosure({ context }: { context: AttemptContext }) {
  return (
    <>
      <Text style={styles.label}>Задача</Text>
      <Text style={styles.body} selectable>{context.problem}</Text>
      <Text style={styles.label}>Сохранённый ответ</Text>
      <Text style={styles.body} selectable>{context.answer}</Text>
      <Text style={styles.label}>Результат проверки</Text>
      <Text style={styles.body}>Ответ неверный</Text>
    </>
  );
}

function TutorReply({ label, turn }: { label: string; turn: TutorTurn }) {
  if (turn.status === 'pending') return null;
  if (turn.status === 'failed') {
    return <Text style={styles.warning} accessibilityRole="alert">{turnMessages[turn.code]}</Text>;
  }
  return (
    <View style={styles.tutorPreview}>
      <Text accessibilityRole="header" style={styles.label}>{label}</Text>
      <Text style={styles.body} selectable>{turn.text}</Text>
    </View>
  );
}
