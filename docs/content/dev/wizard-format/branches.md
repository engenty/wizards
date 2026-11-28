---
title: Ways and loops
description: The map of a wizard, edges and limits, how a step picks its way, and loops back.
version: 0.22.1
---

The file is the map. `start` names the first step, and `edges` lists every way each step may go:

```json
"start": "offer",
"edges": {
  "offer": ["check", "legal", "offer"],
  "legal": ["check", "offer"],
  "check": ["accept", "offer"],
  "accept": ["end"]
},
"limits": { "legal": 3, "check": 3 }
```

- Every step of `steps/` is in `edges`, and every way leads to a step or to `"end"`, which ends
  the run.
- A step picks its way when it returns: `return { value, to: "legal" }`. Left out, the first way
  is taken.
- A `to` that is not one of the step’s ways fails the run. `wizards validate` reads the step
  files and names a way the map does not have, and a step no way leads to.

## Picking a way

A way is picked in code, from what the step knows:

```ts
export default async function (run, ask) {
  const draft = await ask({ type: "agent", model: "standard", instructions: "…",
    fields: [{ id: "text", kind: "text" }, { id: "price", kind: "number" }] });
  return { value: draft, to: draft.price > 5000 ? "legal" : "check" };
}
```

A rule over numbers, dates or answers needs no model. Where the way depends on what a text means,
a `decision` ask answers yes or no, a choice or a score in one cheap call, and the step picks its
way from that answer. See [Decisions](./agent-steps.md#decisions).

## Loops

A loop is a way back to an earlier step, or to the step itself. A review that sends a draft back
is one:

```ts
export default async function (run, ask) {
  const review = await ask({ type: "review", show: ["offer"], approve: true });
  return { value: review, to: review.approved ? "accept" : "offer" };
}
```

The step that runs again reads why: `run.last` is `{ step, value, to }` of the step before, here
the review with its `note`. `run.count("offer")` says how often `offer` was reached in this run,
this time included, so a step can stop trying after a few rounds.

`limits` holds a loop without trusting the code: a step reached more often than its limit fails
the run. A step without a limit may be reached 10 times.

## What later steps read

`run.steps.<id>` is the latest value of each step that returned. A step reached again replaces its
value, so after a loop later steps read the last draft, not the first.
