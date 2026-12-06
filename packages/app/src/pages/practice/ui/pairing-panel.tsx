import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { StudyProfile } from '@/shared/study-profile';
import { PracticeButton, PracticeField } from './practice-controls';
import { styles } from './practice-styles';

export type PairingState = 'idle' | 'busy' | 'conflict' | 'unsupported' | 'failed';

type PairingPanelProps = {
  profile: StudyProfile | null;
  connection: 'offline' | 'syncing' | 'online';
  connected: boolean;
  pairing: PairingState;
  onPair: (hostUrl: string, secret: string) => Promise<void>;
  onReconnect: () => void;
  onSync: () => void;
  onDisconnect: () => void;
};

const bindingNote = (
  profile: StudyProfile | null,
  connected: boolean,
): { text: string; tone: 'muted' | 'positive' | 'warning' } => {
  if (profile === null) return { text: 'Загружаем локальный профиль…', tone: 'muted' };
  if (profile.binding.status === 'unpaired') {
    return {
      text: 'Хост не привязан. Черновики и попытки сохраняются на устройстве.',
      tone: 'muted',
    };
  }
  if (profile.binding.status === 'pairing-required') {
    return {
      text: 'После перезапуска нужно привязать хост снова. Черновики и попытки сохранены.',
      tone: 'warning',
    };
  }
  return connected
    ? { text: 'Подключено. Попытки синхронизируются после проверки.', tone: 'positive' }
    : { text: 'Хост привязан. Подключитесь, чтобы отправить сохранённые попытки.', tone: 'muted' };
};

const pairingMessage = (pairing: PairingState): string | null => {
  switch (pairing) {
    case 'conflict':
      return 'Этот хост связан с другим учебным профилем. Локальные данные не изменились.';
    case 'unsupported':
      return 'На этом устройстве недоступна защищённая привязка. Практика без хоста работает.';
    case 'failed':
      return 'Не удалось привязать хост. Проверьте адрес и код.';
    default:
      return null;
  }
};

export function PairingPanel({
  profile, connection, connected, pairing, onPair, onReconnect, onSync, onDisconnect,
}: PairingPanelProps) {
  const [open, setOpen] = useState(false);
  const [hostUrl, setHostUrl] = useState('');
  const [secret, setSecret] = useState('');
  const binding = profile?.binding;
  const boundHost = binding === undefined || binding.status === 'unpaired'
    ? ''
    : binding.hostUrl;
  const note = bindingNote(profile, connected);
  const message = pairingMessage(pairing);
  const busy = pairing === 'busy' || connection === 'syncing';
  const address = hostUrl === '' ? boundHost : hostUrl;
  const canPair = address.trim() !== '' && secret.trim() !== '' && !busy;

  const submitPairing = async () => {
    if (!canPair) return;
    await onPair(address.trim(), secret.trim());
    setSecret('');
  };

  const noteStyles = {
    muted: styles.muted,
    positive: styles.positive,
    warning: styles.warning,
  };

  let connectionAction: ReactNode = null;
  if (connected) {
    connectionAction = (
      <>
        <PracticeButton
          label={connection === 'syncing' ? 'Синхронизация…' : 'Синхронизировать'}
          disabled={busy}
          onPress={onSync}
        />
        <PracticeButton label="Отключиться" onPress={onDisconnect} />
      </>
    );
  } else if (binding?.status === 'paired') {
    connectionAction = (
      <PracticeButton label="Подключиться снова" disabled={busy} onPress={onReconnect} />
    );
  }

  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <Text style={styles.label}>Подключение к хосту</Text>
        <Text
          aria-live="polite"
          accessibilityLiveRegion="polite"
          style={connection === 'syncing' ? styles.warning : noteStyles[note.tone]}
        >
          {connection === 'syncing' ? 'Синхронизация…' : note.text}
        </Text>
      </View>
      {message !== null && (
        <Text
          aria-live="polite"
          accessibilityLiveRegion="polite"
          style={styles.warning}
        >
          {message}
        </Text>
      )}
      <View style={styles.actions}>
        {connectionAction}
        <PracticeButton
          label={open ? 'Скрыть форму' : 'Привязать хост'}
          onPress={() => setOpen(!open)}
        />
      </View>
      {open && (
        <View style={styles.divider}>
          <PracticeField
            label="Адрес хоста"
            value={address}
            onChangeText={setHostUrl}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            disabled={busy}
          />
          <PracticeField
            label="Код привязки"
            value={secret}
            onChangeText={setSecret}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            disabled={busy}
          />
          <Text style={styles.muted}>
            Код одноразовый. В браузере данные для подключения не сохраняются после перезагрузки.
          </Text>
          <PracticeButton
            label={pairing === 'busy' ? 'Подключаем…' : 'Подключить'}
            disabled={!canPair}
            onPress={() => void submitPairing()}
          />
        </View>
      )}
    </View>
  );
}
