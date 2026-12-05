import {
  LearningHostHandshakeError,
  type connectPairedLearningHost,
  type LearningHostClient,
  type LearningHostIdentity,
  type PairedDevice,
  type redeemPairingOffer,
} from '@ophion/client';

type HostBinding = {
  readonly hostUrl: string;
  readonly identity: LearningHostIdentity;
};

export type StudyProfile = {
  readonly profileId: string;
  readonly binding:
    | { readonly status: 'unpaired' }
    | (HostBinding & { readonly status: 'paired' | 'pairing-required' });
};

export type StudyConnection = {
  readonly scopeId: string;
  readonly client: LearningHostClient;
};

type Offline<Status extends string> = {
  status: Status;
  profile: StudyProfile;
  connection: null;
};

export type PairStudyHostResult =
  | {
      status: 'connected';
      profile: StudyProfile;
      client: LearningHostClient;
      connection: StudyConnection;
    }
  | Offline<'identity-conflict'>;

export type ReconnectStudyHostResult = PairStudyHostResult
  | Offline<'unpaired'>
  | Offline<'pairing-required'>;

export type StoredStudyProfile = {
  readonly profileId: string;
  readonly binding: (HostBinding & { readonly credential: string | null }) | null;
};

export interface StudyProfileStorage {
  read(): Promise<StoredStudyProfile | null>;
  /** Commits the complete record or rejects without changing the visible record. */
  write(profile: StoredStudyProfile): Promise<void>;
  exclusive?<T>(operation: () => Promise<T>): Promise<T>;
}

type Dependencies = {
  storage: StudyProfileStorage;
  createId: () => string;
  redeem: typeof redeemPairingOffer;
  connect: typeof connectPairedLearningHost;
};

const toPublicProfile = ({ profileId, binding }: StoredStudyProfile): StudyProfile => ({
  profileId,
  binding: binding === null
    ? { status: 'unpaired' }
    : {
        status: binding.credential === null ? 'pairing-required' : 'paired',
        hostUrl: binding.hostUrl,
        identity: { ...binding.identity },
      },
});

const offline = <Status extends string>(status: Status, record: StoredStudyProfile): Offline<Status> =>
  ({ status, profile: toPublicProfile(record), connection: null });

export const createStudyProfileController = ({ storage, createId, redeem, connect }: Dependencies) => {
  let pending = Promise.resolve();
  let activeClient: LearningHostClient | null = null;
  let generation = 0;

  const serialize = <T>(operation: () => Promise<T>) => {
    const result = pending.then(() => storage.exclusive ? storage.exclusive(operation) : operation());
    pending = result.then(() => undefined, () => undefined);
    return result;
  };

  const write = async (record: StoredStudyProfile) => {
    try {
      await storage.write(record);
    } catch {
      throw new Error('Could not save the study profile');
    }
  };

  const load = async () => {
    let stored: StoredStudyProfile | null;
    try {
      stored = await storage.read();
    } catch {
      throw new Error('Could not read the study profile');
    }
    if (stored !== null) return stored;
    const record = { profileId: createId(), binding: null };
    await write(record);
    return record;
  };

  const checkGeneration = (expected: number) => {
    if (expected !== generation) throw new Error('Study host connection cancelled');
  };

  const verify = async (hostUrl: string, credential: string, identity: LearningHostIdentity) => {
    try {
      return await connect(hostUrl, { credential, identity });
    } catch (error) {
      if (error instanceof LearningHostHandshakeError) {
        if (error.code === 'identity_mismatch') return null;
        throw error;
      }
      throw new Error('Could not connect to the study host');
    }
  };

  const activate = (client: LearningHostClient, record: StoredStudyProfile) => {
    activeClient?.close();
    activeClient = client;
    return {
      status: 'connected' as const,
      profile: toPublicProfile(record),
      client,
      connection: { scopeId: record.profileId, client },
    };
  };

  const getStudyProfile = () => serialize(async () => toPublicProfile(await load()));

  const pairStudyHost = (hostUrl: string, secret: string): Promise<PairStudyHostResult> => {
    const expected = generation;
    return serialize(async () => {
      checkGeneration(expected);
      const record = await load();
      checkGeneration(expected);
      let device: PairedDevice;
      try {
        device = await redeem(hostUrl, secret);
      } catch (error) {
        if (error instanceof LearningHostHandshakeError) throw error;
        throw new Error('Could not pair with the study host');
      }
      checkGeneration(expected);
      if (record.binding && (
        record.binding.identity.hostId !== device.identity.hostId ||
        record.binding.identity.learnerScope !== device.identity.learnerScope
      )) {
        return offline('identity-conflict', record);
      }
      const identity = record.binding?.identity ?? device.identity;
      const client = await verify(hostUrl, device.credential, identity);
      if (client === null) return offline('identity-conflict', record);
      const updated = {
        profileId: record.profileId,
        binding: { hostUrl, identity, credential: device.credential },
      };
      try {
        checkGeneration(expected);
        await write(updated);
        checkGeneration(expected);
      } catch (error) {
        client.close();
        throw error;
      }
      return activate(client, updated);
    });
  };

  const reconnectStudyHost = (): Promise<ReconnectStudyHostResult> => {
    const expected = generation;
    return serialize(async () => {
      checkGeneration(expected);
      const record = await load();
      checkGeneration(expected);
      const { binding } = record;
      if (!binding) return offline('unpaired', record);
      const { hostUrl, credential, identity } = binding;
      if (credential === null) return offline('pairing-required', record);
      const client = await verify(hostUrl, credential, identity);
      if (client === null) return offline('identity-conflict', record);
      if (expected !== generation) {
        client.close();
        checkGeneration(expected);
      }
      return activate(client, record);
    });
  };

  const disconnectStudyHost = () => {
    generation++;
    const client = activeClient;
    activeClient = null;
    client?.close();
  };

  return { getStudyProfile, pairStudyHost, reconnectStudyHost, disconnectStudyHost };
};
