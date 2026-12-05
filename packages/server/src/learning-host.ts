import { checkChoice, findChoiceExercise, findCourse } from '@ophion/learning';
import {
  startAuthenticatedHost,
  type AuthenticatedHostOptions,
} from './authenticated-host.ts';
import { openAttemptService, type AttemptServiceOptions } from './index.ts';
import type { TutorModelAdapter } from './ollama-tutor.ts';

export { createOllamaTutor } from './ollama-tutor.ts';
export type { OllamaTutorOptions, TutorModelAdapter } from './ollama-tutor.ts';

export interface LearningHostOptions
  extends Omit<AuthenticatedHostOptions, 'service'>, AttemptServiceOptions {
  /** SQLite study database, separate from authPath. */
  attemptPath: string;
  /** Trusted host-only adapter. No provider is enabled by default. */
  tutor?: TutorModelAdapter;
  tutorProviderLabel?: string;
}

/**
 * Start the first learning flow on loopback, or pass `tls` for WSS.
 * Create offers with the returned handle in the trusted host process only.
 * `close()` stops the listener before releasing both stores.
 */
export const startLearningHost = async ({
  attemptPath,
  restoredFromBackup,
  tutor,
  tutorProviderLabel,
  ...hostOptions
}: LearningHostOptions) => {
  const service = openAttemptService(attemptPath, {
    checkChoice: (selection) =>
      checkChoice(findChoiceExercise(findCourse(selection), selection), selection),
    shouldAwardCredit: (_learnerId, { courseId, courseRevision }) =>
      // Only these immutable revisions have a server-side no-hint policy.
      // Adding a course or revision to the catalog does not grant credit.
      courseRevision === '1' &&
      (courseId === 'test-course' || courseId === 'sql-null-sample'),
    tutor: {
      adapter: tutor,
      providerLabel: tutorProviderLabel,
      onError: () => hostOptions.onError?.(new Error('Tutor settlement failed')),
    },
  }, { restoredFromBackup });

  try {
    const host = await startAuthenticatedHost({ ...hostOptions, service });
    let closing: Promise<void> | undefined;
    return {
      ...host,
      close: () => closing ??= host.close().finally(() => service.close()),
    };
  } catch (error) {
    service.close();
    throw error;
  }
};
