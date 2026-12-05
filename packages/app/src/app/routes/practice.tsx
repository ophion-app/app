import { LearningHostHandshakeError } from '@ophion/client';
import { useAtom } from '@reatom/react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  disconnectStudyHost,
  getStudyProfile,
  pairStudyHost,
  reconnectStudyHost,
  type StudyConnection,
  type StudyProfile,
} from '@/shared/study-profile';
import type { StudyStore } from '@/shared/study-sync';
import { openExpoStudyStore } from '@/shared/study-sync/expo';
import {
  PairingPanel,
  PracticeFrame,
  PracticeNotice,
  PracticeScreen,
  reatomPractice,
  type PairingState,
  type PracticeModel,
} from '@/pages/practice';

type Session = {
  model: PracticeModel;
};

type WorkspaceProps = {
  session: Session;
  profile: StudyProfile | null;
  verified: StudyConnection | null;
  pairing: PairingState;
  onPair: (hostUrl: string, secret: string) => Promise<void>;
  onReconnect: () => void;
  onSync: () => void;
  onDisconnect: () => void;
};

function PracticeWorkspace({
  session, profile, verified, pairing, onPair, onReconnect, onSync, onDisconnect,
}: WorkspaceProps) {
  const [connection] = useAtom(session.model.connection);

  return (
    <PracticeScreen model={session.model} tutorClient={verified?.client ?? null}
      onReconnect={onReconnect} reconnecting={pairing === 'busy'}
      onSync={verified ? onSync : undefined}>
      <PairingPanel
        profile={profile}
        connection={connection}
        connected={verified !== null}
        pairing={pairing}
        onPair={onPair}
        onReconnect={onReconnect}
        onSync={onSync}
        onDisconnect={onDisconnect}
      />
    </PracticeScreen>
  );
}

export default function PracticeRoute() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<StudyProfile | null>(null);
  const [verified, setVerified] = useState<StudyConnection | null>(null);
  const [pairing, setPairing] = useState<PairingState>('idle');
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let store: StudyStore | null = null;

    const load = async () => {
      try {
        const local = await getStudyProfile();
        if (cancelled) return;
        setProfile(local);
        store = await openExpoStudyStore(local.profileId);
        if (cancelled) {
          await store.close();
          store = null;
          return;
        }
        const model = reatomPractice(store);
        await model.restoreCourse();
        if (cancelled) return;
        setSession({ model });

        const reconnected = await reconnectStudyHost().catch(() => null);
        if (cancelled || reconnected === null) return;
        setProfile(reconnected.profile);
        if (reconnected.status === 'connected') {
          setVerified(reconnected.connection);
          void model.sync(reconnected.connection);
        } else {
          setVerified(null);
          void model.sync(null);
        }
      } catch (error) {
        if (cancelled) return;
        setFailure(
          error instanceof Error
            ? error.message
            : 'Could not open local practice on this device.',
        );
      }
    };

    void load();
    return () => {
      cancelled = true;
      disconnectStudyHost();
      void store?.close();
    };
  }, []);

  const pair = async (hostUrl: string, secret: string) => {
    if (session === null) return;
    setPairing('busy');
    try {
      const result = await pairStudyHost(hostUrl, secret);
      setProfile(result.profile);
      if (result.status !== 'connected') {
        setPairing('conflict');
        return;
      }
      setVerified(result.connection);
      setPairing('idle');
      await session.model.sync(result.connection);
    } catch (error) {
      setPairing(
        error instanceof LearningHostHandshakeError &&
          error.code === 'unsupported_transport'
          ? 'unsupported'
          : 'failed',
      );
    }
  };

  const reconnect = async () => {
    if (session === null) return;
    setPairing('busy');
    try {
      const result = await reconnectStudyHost();
      setProfile(result.profile);
      if (result.status !== 'connected') {
        setVerified(null);
        void session.model.sync(null);
        setPairing('idle');
        return;
      }
      setVerified(result.connection);
      setPairing('idle');
      await session.model.sync(result.connection);
    } catch (error) {
      setPairing(
        error instanceof LearningHostHandshakeError &&
          error.code === 'unsupported_transport'
          ? 'unsupported'
          : 'failed',
      );
    }
  };

  const syncNow = () => {
    if (session === null || verified === null) return;
    void session.model.sync(verified);
  };

  const disconnect = () => {
    disconnectStudyHost();
    setVerified(null);
    if (session !== null) void session.model.sync(null);
  };

  let content: ReactNode;
  if (failure !== null) {
    content = <PracticeNotice message={failure} tone="warning" />;
  } else if (session === null) {
    content = <PracticeNotice message="Открываем локальную практику…" />;
  } else {
    content = (
      <PracticeWorkspace
        session={session}
        profile={profile}
        verified={verified}
        pairing={pairing}
        onPair={pair}
        onReconnect={() => void reconnect()}
        onSync={syncNow}
        onDisconnect={disconnect}
      />
    );
  }

  return <PracticeFrame>{content}</PracticeFrame>;
}
