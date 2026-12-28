# Call Session State Machine

This documents the actual state transitions implemented in
`backend/src/types/call.ts` (`CallStatus`, `mapVapiStatus`,
`isTerminalStatus`) and enforced in
`backend/src/routes/vapiWebhook.ts`. It is not aspirational — every
transition below corresponds to a real code path.

## States

| State | Meaning | Reached from |
|---|---|---|
| `ringing` | Call is incoming, not yet answered. | `status-update` with Vapi status `queued` or `ringing`. |
| `in-progress` | Call is connected and active. | `status-update` with Vapi status `in-progress` or `forwarding`. |
| `completed` | Call ended normally. | `status-update` with Vapi status `ended`, later enriched (not re-triggered) by `end-of-call-report`. |
| `failed` | Call ended due to a provider-side failure. | `hang` or `provider.failed` events. |
| `unknown` | An unrecognised Vapi status was received. | `status-update` with any status not in the mapping above — never throws, just surfaces as `unknown` so an unfamiliar future Vapi status can't crash processing. |

`completed` and `failed` are **terminal** (`isTerminalStatus()`). This
matters for the one safety rule enforced on every status write:

> A terminal call can never be moved back to a non-terminal status by a
> later, out-of-order event for the same call ID.

This exists because webhook delivery order isn't guaranteed — a delayed
`ringing` event arriving after the call has already been marked
`completed` must be dropped (for the `status` field only; other fields in
the same patch, if any, still apply).

## Diagram

```mermaid
stateDiagram-v2
    [*] --> ringing: status-update\n(queued / ringing)

    ringing --> in-progress: status-update\n(in-progress / forwarding)
    ringing --> failed: hang / provider.failed
    ringing --> unknown: status-update\n(unrecognised status)

    in-progress --> in-progress: transcript / speech-update\n(no status change)
    in-progress --> completed: status-update (ended)
    in-progress --> failed: hang / provider.failed
    in-progress --> unknown: status-update\n(unrecognised status)

    unknown --> in-progress: status-update\n(in-progress / forwarding)
    unknown --> completed: status-update (ended)
    unknown --> failed: hang / provider.failed

    completed --> completed: end-of-call-report\n(enriches summary/duration/cost,\nnever re-triggers this transition)

    note right of completed
        TERMINAL. A later out-of-order
        ringing/in-progress event is
        dropped for the status field.
        protectTerminalStatus guards this.
    end note

    note right of failed
        TERMINAL. Same protection as
        completed.
    end note

    completed --> [*]
    failed --> [*]
```

Source: [`diagrams/call-state-machine.mmd`](../diagrams/call-state-machine.mmd).

## Why `end-of-call-report` doesn't have its own state

Vapi's `end-of-call-report` always arrives for a call that has already
received a terminal `status-update` (`ended`). Rather than modelling it as
a separate state, `handleEndOfCallReport()` treats it purely as an
**enrichment** of the same, already-`completed` session document — it adds
`durationSeconds`, `summary`, `cost`, and a more specific `endedReason`,
but does not re-fire the `completed` transition or create a second session
for the same `callId`. The dashboard must show "completed" as soon as the
status-update says `ended`, not wait for this report, which can arrive
several seconds later.

## Idempotency vs. state transitions

These are two separate guarantees in the code, worth distinguishing:

- **Idempotency** (`upsertCallSession` keyed on Vapi's `call.id`): the same
  webhook delivered twice (e.g. a Vapi retry after a slow response) never
  creates two session documents — it's always a merge onto the one
  document for that `callId`.
- **Out-of-order protection** (`protectTerminalStatus`): even a
  *different, later* event for the same call — not just an exact
  duplicate — is prevented from reverting a terminal status.

Both are necessary; idempotency alone doesn't prevent a late, distinct
`ringing` event from reviving a completed call.
