# Learning host and WebSocket protocol

Architecture decision and implementation plan for the first course. Learner outcomes and acceptance scenarios remain in the sibling `hub` repository under `openspec/changes/launch-first-course`.

## Package boundaries

| Package | Stack | Responsibility |
| --- | --- | --- |
| `protocol` | TypeScript, Zod 4, JSON | Shared request, response, and event schemas. Both ends validate incoming messages. No learning rules or socket implementation. |
| `server` | Node.js LTS, `ws`, SQLite (`node:sqlite`) | Learning host. Authenticates paired devices, runs host-side checks and tutoring, persists results, and exchanges progress with clients. |
| `client` | TypeScript, platform `WebSocket` | Typed SDK for Expo and Electron. Owns the connection, request correlation, and reconnect flow; UI does not build wire messages. |
| `learning` | TypeScript without runtime dependencies | Shared rules for local checks, credit, progress, and the daily plan. Runs on the host and the phone without sockets, React, or provider SDKs. |

The phone uses `expo-sqlite` for downloaded courses, drafts, and attempts awaiting sync. Devices exchange records, not database files. The host and the phone use the same learning rules; a draft requiring a host-side check earns no credit while offline.

## Transport and recovery

Use WebSocket as the main app-to-host channel. Start with JSON text messages; do not duplicate the same operations in a REST API or introduce binary frames. Use `wss://` for network connections outside loopback. A relay for access outside the local network is a separate decision, not a feature supplied by WebSocket itself.

- **Requests and events are distinct.** A `requestId` correlates a response with its request. Live tutor deltas are events. Opening a new connection does not recover the old socket's state.
- **Attempts survive reconnects.** The client creates and persists an `attemptId` before sending. The host commits the checked result and its effect on progress in one SQLite transaction, with a uniqueness constraint on the attempt identity. If the reply is lost, resending the same attempt returns the stored result without reapplying credit. Reusing the ID for a different submission is a conflict, not a new attempt.
- **Tutor replies outlive sockets.** The host keeps an accepted tutoring request running when the client disconnects and stores the completed reply against the original exercise. The client retrieves it on reconnect without starting another model call. Neither a streamed delta nor a completed reply grants credit.

## First integration check

Send an offline attempt. Drop the connection after the host commits it but before the client receives the reply. Reconnect and resend with the same `attemptId`. The client receives the stored result, and both devices converge on one credited attempt and the same progress.

## Delivery order

1. **Submit one kind of attempt.** `@ophion/protocol` defines `attempt.submit` for a choice exercise and its result. Both ends validate incoming frames. Keep pairing, course encoding, sync, and tutor messages separate; add each when its producer and consumer need it.
2. **Implement in parallel against that contract.**
   - **Learning (`packages/learning`):** define versioned exercise criteria and the shared choice checker, then implement credit and the daily plan. Publish the choice-check input and output types first so persistence and transport can integrate before scheduling is finished.
   - **Host (`packages/server`):** implement the WebSocket listener, restrict access to trusted devices, and persist the attempt, its check result, and its credit together. Read the stored result before checking a replay. Use the shared checker, not a second implementation.
   - **Device (`packages/client` and the app's local data layer):** implement request correlation and a durable offline queue; retry under a new `requestId` with exactly the same submission. Preserve pending attempts on disconnect and stop automatic retries on a conflict. Wire local choice checking once the shared checker lands.
   - **Course and import:** evaluate the Dolphy candidate and map its progress to Ophion's model. Evaluate now; wire the import after course and progress formats are defined.
3. **Prove continuity.** Land the commit-before-reply disconnect test first. Then define `study.sync` using the host's attempt/progress model and have host and client implement it in parallel. Verify that both devices show the same plan after reconnect, and that a host-only draft never earns offline credit. The app binds to the client and learning APIs, not wire messages.
4. **Add guided practice.** Define model listing and tutor start, stream, and retrieval contracts once stored attempts are available. Provider integration and client/UI can then proceed in parallel. Verify provider consent, failure without switching providers, and reply recovery without a second model call. Close the first-course OpenSpec checklist only after its learner scenarios pass.

### First wire contract

- `version: 1` identifies the message format; request and response carry the same `requestId` and `method`.
- `attempt.submit` carries the stable `attemptId`, course and revision, exercise, UTC answer time, and selected choice. The host checks against the submitted revision, never against a newer revision's criteria.
- The host scopes attempt identity to the learner across paired devices. An identical replay returns the original result under the new `requestId`; a changed submission under the same ID returns `attempt_conflict`. Deduplication lasts as long as the attempt is retained.
- `passed`, `failed`, and `not_checked` are exercise outcomes, not request errors. Only `passed` can report earned credit, and a pass need not earn credit. `earnedCredit` describes the original outcome, not a new increment on replay. A transport or request error is a separate response and never reports an exercise outcome.
