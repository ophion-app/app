# Learning host: pairing and authenticated study

Start the network listener with `await startAuthenticatedHost({ authPath, service,
host, port, tls })`, where `service` is an already configured `AttemptService`
and `authPath` is a separate, persistent SQLite file in a host-controlled
directory. `host` defaults to `127.0.0.1`; `port` defaults to `0` (see
`host.address.port` on the returned handle). Plain WebSocket is accepted only
when listening on literal `127.0.0.1` or `::1`. For any other bind address pass
Node HTTPS server options with a trusted certificate and use `wss://` for both
paths. Do not expose a plaintext loopback listener through a tunnel or proxy.
`await host.close()` stops the listener; the caller owns and closes `service`.

Only the trusted host process can call `host.createPairingOffer(learnerId)` or
`host.revokeDevice(deviceId)`. The internal `learnerId` must refer to the same
learner on subsequent offers. The offer returns `{ secret, expiresAt }`, with
expiry in Unix milliseconds (five minutes). Deliver the secret privately, not
in a URL or log. There is no network operator API.

Use standard `new WebSocket(url)` with no request headers, cookies, or
subprotocol required. The exact paths take no query string. Send one text JSON
message at most 1 KiB within five seconds of the upgrade:

| Path | First client message | Success message |
| --- | --- | --- |
| `/pair` | `{ "type": "pair.redeem", "secret": "…" }` | `{ "type": "pair.redeemed", "deviceId": "…", "credential": "…", "identity": { "hostId": "…", "learnerScope": "…" } }` |
| `/study` | `{ "type": "study.authenticate", "credential": "…" }` | `{ "type": "study.authenticated", "identity": { "hostId": "…", "learnerScope": "…" } }` |

An invalid, missing, expired, or redeemed token is rejected with close code
`1008`; the transport also enforces a 32 KiB incoming message limit. Redemption
consumes the offer atomically and closes normally after its one reply. If that
reply is lost, obtain a new offer. Store the credential privately and use it on
each reconnect. After the study acknowledgement, existing `attempt.submit` and
`study.sync` messages work unchanged. The peer never supplies `learnerId`.

`identity` contains two persistent, opaque UUIDs, not secrets. Keep the durable
local profile ID independent of URL and credential. On first association bind
that profile to the returned `identity`; on reconnect verify both fields before
sending or reading history. Do not automatically merge histories for different
identities. Devices paired to the same learner on the same host have the same
identity. Revoking a device invalidates its credential and closes its study
sockets without changing that learner's identity or other device credentials.

Run one host per auth database. Keep that database for same-host restarts and
study database restores; resetting the cursor epoch does not reset identity.
For a backup clone intended as an independent host, use a **new auth database**
and pair devices again, even if you copy study data. Copying an auth database
copies its identity and active credentials; rolling it back can undo revocation.
Point both database paths at distinct files and do not roll back auth state as
part of restoring study history.

This is the server transport contract, not a pairing UI or SDK integration.

## Study sync v1

`study.sync` reads submitted attempts and their original outcomes on the same
WebSocket as `attempt.submit`. The socket's authenticated learner determines the
history; no learner identifier is accepted in the request. Start with
`{ "checkpoint": null }`, follow each `nextCursor` with `{ "cursor": token }`,
and keep the terminal `checkpoint` for the next incremental sync. Checkpoints
and cursors are not interchangeable. On `sync_reset_required`, discard the
saved position and start again with a null checkpoint.

A pass includes only attempts committed through its initial server sequence.
Attempts written during a pass appear on the next one, even if their
`answeredAt` predates the ones already read. Pages contain at most 64 attempts
and at most 65,536 bytes of UTF-8 response JSON. The host rejects canonical
submissions over 16,384 UTF-8 bytes. Opening a legacy database containing one
fails before migration commits; no attempts or credits are skipped or dropped.

`study.sync.v2` also returns a record when a learner reserves tutoring for an
exercise. It includes the course, revision, and exercise IDs, not the dialogue
or model. Use a fresh checkpoint for v2; v1 cursors and checkpoints cannot be
reused. The original `study.sync` continues to return attempt records only.

## Restart and restore

Normal restart: call `openAttemptService(path, dependencies)` on the same
SQLite database. The signing key and sequence live in the database, and issued
cursors/checkpoints remain valid for that history.

Offline backup restore, rollback to a database copy, or activation of a copy
as a separate history: stop all hosts using the affected database, install the
consistent SQLite backup, and call
`openAttemptService(path, dependencies, { restoredFromBackup: true })` **before**
accepting WebSocket connections. This atomically installs a fresh signing key
without changing restored attempts, outcomes, credits, or sequence numbers.
Tokens from before the restore then return `sync_reset_required`. Subsequent
ordinary restarts must omit the option. A backup contains the old key, so merely
replacing the file and doing a normal restart cannot reliably detect rollback.
Do not replace a live database or mutate/delete attempts out of band.

## Optional tutoring

Pass `tutor: createOllamaTutor({ endpoint, models, timeoutMs })` to
`startLearningHost`, both exported by `@ophion/server/learning-host`.
Use a trusted loopback Ollama endpoint and explicitly pin each permitted
model's `modelId`, display `label`, and SHA-256 `digest`. Enable Ollama's
cloud-disabled mode; the adapter will not send tutoring requests without
verifying it. Omitting `tutor` keeps ordinary practice available.

Run only one learning host per study database, on a local filesystem and in
one OS PID namespace. A second host is rejected while the owning process is
alive. Pending turns become `interrupted` on clean shutdown or after the
next host confirms the previous PID is gone. PID reuse can conservatively
block startup; never remove an ownership record while a writer is live.
Neither reconnect nor restart resends a reserved operation. Use `tutor.get`
for the durable dialogue; WebSocket deltas and settled events are hints.

Once help is reserved, later submissions for that learner and exact exercise
revision do not earn credit, even if they were answered offline before the
reservation. Previously confirmed outcomes and other exercises are unchanged.
