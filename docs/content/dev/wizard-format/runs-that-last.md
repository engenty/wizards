---
title: Runs that last days
description: Waits and signals, who answers a form or review, timeouts and approvals, and what a step does when an ask fails.
version: 0.22.1
---

A run can wait for hours or days. While an ask waits, nothing runs and nothing is kept in memory:
the run is its cursor and its rows. It spends no credits meanwhile and survives a restart of every
process. When the answer comes, the step runs again from its top and goes on.

## A wait

```ts
export default async function (run, ask) {
  const reply = await ask({ type: "wait", signal: "mail.received", key: `thread:${run.steps.send.thread}`, timeout: "3d" });
  return { value: reply, to: reply.came ? "read" : "remind" };
}
```

| Key | What it does |
|---|---|
| `timeout` | How long to wait: `"90m"`, `"6h"`, `"2d"`. Alone, the ask is a pause of that length |
| `signal` | The name of a signal from outside that ends the wait, such as `"invoice.paid"`. See [Signals](#signals) |
| `key` | Which signal of that name is for this run, such as the customer’s e-mail. Keys compare without case |
| `fields` | What a signal’s data must hold. A signal without them ends nothing, and only these fields reach the run |

The answer is `{ came: true, data, signal }` when a signal ended the wait, with its data under
`data`, so a sender can’t set `came` or `timedOut`. It is `{ timedOut: true }` when the time ran
out first.

## Signals

A signal is written first and matched after, so the sender has its answer before any step runs.
A wait is written where senders look before the run looks for a signal, so a signal that came
first is not missed. No signal answers two waits of one run.

- A signal that came after the run began and before it got to the wait counts, for 30 days.
- One signal reaches every run that waits for it. Each run takes a signal once.
- A wait without `timeout` is kept for about a year, then it goes with the run.

### Names the runtime writes

Nobody can send a name that starts with `run.`, `mail.` or `message.`. A wait can listen to these:

| Name | `key` | Data |
|---|---|---|
| `mail.received` | The sender’s address, or `thread:<id>` for a reply to a mail an earlier step sent | `from`, `name`, `subject`, `text`, `thread`, `message`, `at` |
| `message.received` | `person`: what the person writes on a channel while the run waits | `text` |
| `run.done` | The other run’s id | `status`, `wizardId` |

One mail makes two signals, by sender and by thread. A mail reaches a run only when:

- the connection signs in as the space, and an admin switched the mailbox on in the share dialog
  under **Events**;
- the mailbox didn’t send it itself and no machine wrote it. A sender who fails SPF or DMARC checks
  wakes no wait on that sender, though a wait on the thread still hears it.

A mailbox is read once a minute, only while a run waits on that space’s mail. Only Gmail can be read
so far.

### Sending a signal

The share dialog’s **Events** makes the wizard’s address, with a secret if you ask for one. Both are
shown once.

```bash
curl -X POST https://engenty.ai/api/public/signals/<token> \
  -H "content-type: application/json" \
  -H "x-wizards-signature: sha256=<hmac>" \
  -d '{ "name": "invoice.paid", "key": "anna@example.com", "data": { "amount": 129 }, "delivery": "evt_123" }'
```

The answer is `{ "id": "sig_…", "runs": 1 }`, with how many runs woke. An address reaches only the
runs of its own wizard.

| Key or header | What it does |
|---|---|
| `delivery`, or the header `idempotency-key` | Your id for this event. The same one again wakes nothing and answers what it answered first. Without it a repeated call is a new signal |
| `x-wizards-signature` | With a secret: `sha256=` and the hex HMAC-SHA256 of the raw body |

| Status | Means |
|---|---|
| `401` | The signature is wrong |
| `404` | The address doesn’t exist, or the switch is off |
| `413` | `data` is larger than 64 KB |
| `422` | The body doesn’t fit, the name is one only the runtime writes, or no wait of this wizard takes it |
| `429` | More than `SIGNALS_PER_HOUR` for this address (600 by default) |

The signature has no timestamp, so a recorded call can be sent again. Send a `delivery` to make that
harmless. Plugins send with [`server.signals.send`](../plugins/server.md#signals), AI apps with the
MCP tool `send_signal`, and the studio’s runs panel has **Send test event**.

## Who answers

A form or a review is answered by the person who runs the wizard, the role `user`. `role` names
someone else:

| `role` | Who answers |
|---|---|
| `user` (the default) | The run’s person: its member, its visitor, whoever holds its link |
| `operator` | Someone of the team that runs the wizard |
| A role of `requires.roles` | Someone in that part, such as `"legal": "Legal"` |

A role names a part, never a person, so a `.wizard` file carries no names. Who stands behind
`operator` and the other roles is decided where the wizard runs, not in the file. An ask that names
a role the file does not list fails.
`timeout` on a person’s ask goes on without an answer after that long: the answer is
`{ timedOut: true }`, and the step decides where the run goes.

### Approvals

A review with `approve: true` asks to approve or decline instead of “Looks good”. It answers
`{ approved, note }`, and the step picks its way from it:

```ts
export default async function (run, ask) {
  const review = await ask({ type: "review", role: "legal", show: ["offer"], approve: true, timeout: "2d" });
  if (review.timedOut) return { value: review, to: "chase" };
  return { value: review, to: review.approved ? "accept" : "offer" };
}
```

## What happens once

What a step does through a connection, or with `http_request` other than GET, happens once. It is
written down before it runs. When a run comes back and can’t know whether it happened, it isn’t
repeated: an AI step is told so, and a person can check. Nothing can say this of `browser_*`,
`run_command`, a plugin’s tools, a GET, or a connector called inside `execute_typescript`, so keep
those safe to repeat.

## When an ask fails

An ask that fails throws in the step: a model that does not answer, an action the account refuses,
an ask outside what the file allows. A step that catches it can take another way:

```ts
export default async function (run, ask) {
  try {
    const note = await ask({ type: "tool", call: "hubspot.create_note", input: { text: run.steps.summary.text } });
    return { value: note, to: "done" };
  } catch {
    return { value: null, to: "handOver" };
  }
}
```

A step that does not catch it fails the run. A person can try a failed run again, which runs the
step anew. An automatic ask has a time limit of 8 hours, 12 for motion graphics.
