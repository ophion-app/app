import type { TutorEvent } from '@ophion/protocol';

export type TutorPreviewKey = Pick<
  TutorEvent, 'attemptId' | 'operationId' | 'turn'
>;

export type TutorPreview = Readonly<TutorPreviewKey & {
  status: 'streaming' | 'gap' | 'settled';
  seq: number;
  text: string;
}>;

/** Initialize with the durable operation ID before dispatch, not from an ACK. */
export const createTutorPreview = (key: TutorPreviewKey): TutorPreview => ({
  ...key, status: 'streaming', seq: 0, text: '',
});

/** Read tutorGet on gap or settlement; snapshots never resume this preview. */
export const reduceTutorPreview = (
  preview: TutorPreview,
  event: TutorEvent,
): TutorPreview => {
  if (preview.attemptId !== event.attemptId ||
    preview.operationId !== event.operationId || preview.turn !== event.turn ||
    preview.status === 'settled') return preview;

  if (event.event === 'tutor.settled') {
    return { ...preview, status: 'settled', text: '' };
  }
  if (preview.status === 'gap' || event.seq <= preview.seq) return preview;

  if (event.seq !== preview.seq + 1 ||
    preview.text.length + event.text.length > 4_096) {
    return { ...preview, status: 'gap', text: '' };
  }
  return { ...preview, seq: event.seq, text: preview.text + event.text };
};
