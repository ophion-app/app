import { uuid } from 'expo-modules-core';
import type { StudyStore } from '@/shared/study-sync';
import { reatomPracticeModel, type PracticeModel } from './model/practice';
export { PairingPanel, type PairingState } from './ui/pairing-panel';
export {
  PracticeFrame,
  PracticeNotice,
  PracticeScreen,
} from './ui/practice-screen';
export type { CheckResult, PracticeModel } from './model/practice';

export const reatomPractice = (store: StudyStore, now?: () => Date): PracticeModel =>
  reatomPracticeModel(store, uuid.v4, now);
