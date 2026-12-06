import { connectPairedLearningHost, redeemPairingOffer } from '@ophion/client';
import { uuid } from 'expo-modules-core';
import { Platform } from 'react-native';
import { studyProfileStorage } from './profile-storage';
import { createStudyProfileController } from './study-profile';

export type {
  PairStudyHostResult,
  ReconnectStudyHostResult,
  StudyConnection,
  StudyProfile,
} from './study-profile';

export const {
  getStudyProfile,
  pairStudyHost,
  reconnectStudyHost,
  disconnectStudyHost,
} = createStudyProfileController({
  storage: studyProfileStorage,
  createId: uuid.v4,
  redeem: (hostUrl, secret) => redeemPairingOffer(hostUrl, secret, { platform: Platform.OS }),
  connect: (hostUrl, association) =>
    connectPairedLearningHost(hostUrl, association, { platform: Platform.OS }),
});
