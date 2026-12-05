import { getItemAsync, setItemAsync, WHEN_UNLOCKED_THIS_DEVICE_ONLY } from 'expo-secure-store';
import type { StoredStudyProfile, StudyProfileStorage } from './study-profile';

const KEY = 'ophion.study-profile.v1';
const options = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const studyProfileStorage: StudyProfileStorage = {
  async read() {
    const value = await getItemAsync(KEY, options);
    return value === null ? null : JSON.parse(value) as StoredStudyProfile;
  },
  write(profile) {
    return setItemAsync(KEY, JSON.stringify(profile), options);
  },
};
