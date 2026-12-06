import type { StoredStudyProfile, StudyProfileStorage } from './study-profile';

type Metadata = Omit<StoredStudyProfile, 'binding'> & {
  binding: Omit<NonNullable<StoredStudyProfile['binding']>, 'credential'> | null;
};

const KEY = 'ophion.study-profile.v1';

export const createWebStudyProfileStorage = (
  getStorage: () => Pick<Storage, 'getItem' | 'setItem'>,
): StudyProfileStorage => {
  let session: { metadata: string; credential: string } | null = null;

  return {
    async read() {
      const value = getStorage().getItem(KEY);
      if (value === null) return null;
      const { profileId, binding } = JSON.parse(value) as Metadata;
      return {
        profileId,
        binding: binding && {
          ...binding,
          credential: session?.metadata === value ? session.credential : null,
        },
      };
    },
    async write({ profileId, binding }) {
      const metadata = JSON.stringify({
        profileId,
        binding: binding && { hostUrl: binding.hostUrl, identity: binding.identity },
      });
      getStorage().setItem(KEY, metadata);
      session = binding?.credential ? { metadata, credential: binding.credential } : null;
    },
  };
};

export const studyProfileStorage = createWebStudyProfileStorage(() => globalThis.localStorage);
// One origin can have several open tabs. Serialize profile initialization and pairing across them.
studyProfileStorage.exclusive = async (operation) => navigator.locks.request(KEY, operation);
