# Proposed local protocol v1

Use a local-only named pipe restricted to the signed-in user and intended session. Verify peer identity, authorize each receiver and reject unknown versions. Exchange length-prefixed UTF-8 JSON control messages with a 16 KiB limit. Never transport raw frames or unmasked previews over the control pipe.

| Message    | Sender                         | Effect                                                                  |
| ---------- | ------------------------------ | ----------------------------------------------------------------------- |
| hello      | Client                         | Negotiate version and role while covered                                |
| preview    | Desktop main                   | Request a fresh candidate session                                       |
| approve    | Desktop main after user action | Approve the exact reviewed session                                      |
| cover      | Authorized client or engine    | Latch cover, invalidate approvals and flush queued frames               |
| frameReady | Engine                         | Identify a completed protected texture slot and increasing frame number |
| status     | Receiver                       | Report displayed state, session and reason                              |

Example control exchange after a private preview, with illustrative IDs.

```json
[
  { "v": 1, "type": "approve", "session": "s42", "request": 7 },
  { "v": 1, "type": "frameReady", "session": "s42", "sequence": 1, "slot": 0 },
  {
    "v": 1,
    "type": "status",
    "session": "s42",
    "state": "sharing",
    "sequence": 1
  },
  { "v": 1, "type": "cover", "reason": "shortcut" },
  { "v": 1, "type": "status", "state": "covered", "reason": "shortcut" }
]
```

Generate unique session IDs in the engine. Bind approval to the current connection and configuration. Give cover priority over pending approvals. Treat malformed messages, lost synchronization or a broken connection as faults. Measure frame age on the receiver using a monotonic clock. The reference model uses 250 ms for experimentation only. A production deadline needs measurements.

Before implementation specify handle transfer, synchronization primitives, allowed fields per role, retry limits and compatibility negotiation.
