---
title: The wizard format
description: A wizard in version 0.3.0 of the format, a file and one TypeScript function per step, what the file holds and how a run moves.
version: 0.22.1
---

A wizard is a **file**, `wizard.json`, and a folder of **step files**, `steps/<id>.ts`. The file
says what the wizard needs and may reach, what it asks first and gives back, and how its steps
connect. A step file is one function that computes and asks. That is version 0.3.0 of the format,
and every new wizard is written in it.

```text
offer/
├── wizard.json        requires, connections, input, output, start, edges, limits
└── steps/
    ├── offer.ts       one function per step, always the same interface
    ├── legal.ts
    └── check.ts
```

The format is open. The engine that runs it, `packages/kernel`, is under the
[MIT licence](https://github.com/engenty/wizards/blob/main/packages/kernel/LICENSE), and so is
the code that reads and packs a wizard, so any tool may read, write and run wizards.
[Licensing](../licensing.md) lists the files. The kernel’s
[examples](https://github.com/engenty/wizards/tree/main/packages/kernel/examples) are two
complete wizards: `offer`, with a loop, three roles and evals, and `mail`, with a connection that
asks the user before it sends.

## The file

```json
{
  "$schema": "https://engenty.ai/schema/v0.3.0/wizard.json",
  "version": "0.3.0",
  "title": "Offer",
  "description": "From a customer’s request to a signed offer.",
  "avatar": "round",
  "lang": "en",
  "requires": { "models": ["standard"], "roles": { "legal": "Legal" } },
  "input": {
    "fields": [
      { "id": "customer", "label": "Customer", "kind": "text", "required": true },
      { "id": "budget", "label": "Budget", "kind": "number" }
    ]
  },
  "start": "offer",
  "edges": {
    "offer": ["check", "legal", "offer"],
    "legal": ["check", "offer"],
    "check": ["end", "offer"]
  },
  "limits": { "legal": 3, "check": 3 },
  "output": { "offer": "offer.text", "price": "offer.price" }
}
```

| Key | What it holds |
|---|---|
| `version` | `"0.3.0"`. See [Version](#version) |
| `title` | What people get, short. See [Title, description and intro](#title-description-and-intro) |
| `description` | One sentence about the wizard |
| `intro` | One sentence in the wizard’s voice, on the first page above the first question |
| `avatar` | The engenty shown to people. See [The avatar](#the-avatar) |
| `lang` | The language the wizard speaks, as a two-letter code. See [Languages](#languages) |
| `requires` | What a run may use: model classes, tools, roles, hosts, other wizards. See [What a wizard may reach](#what-a-wizard-may-reach) |
| `connections` | Each connection by its kind, with the actions the wizard uses. See [Lists and connections](./lists-and-connections.md) |
| `lists` | Tables the wizard keeps between runs. See [Lists and connections](./lists-and-connections.md) |
| `input` | What a caller sends, or the person fills in on the first page: `fields`, and `title`, `description`, `cta` for that page. See [Forms and fields](./forms-and-fields.md) |
| `start` | The step a run begins with |
| `edges` | Every way each step may go. See [Ways and loops](./branches.md) |
| `limits` | How often a step may be reached in one run, by step. 10 when a step has none |
| `output` | What a finished run gives back: a name, and where it is read from, `<step>.<path>` |
| `result` | The last page: `title`, `message` and `downloads`. See [Review and result](./review-and-result.md) |
| `canvas` | What stands beside the run while it goes: `title`, and `show`, the steps whose results are shown there. See [The canvas](./review-and-result.md#the-canvas) |

Nothing about a single step is in the file. What a step does is in its step file.

## A step

Every step file exports one function, with the same interface for every step:

```ts
export default async function (run, ask) {
  const review = await ask({ type: "review", role: "legal", show: ["offer"], approve: true, timeout: "3d" });
  return { value: review, to: review.approved ? "check" : "offer" };
}
```

- **`run`** is the run, to read and never to change:

  | | |
  |---|---|
  | `run.input` | What the run was given, by field id |
  | `run.today` | The day, as `2026-11-28` |
  | `run.steps.<id>` | The latest value of each step that returned |
  | `run.last` | The step before: `{ step, value, to }` |
  | `run.count("<id>")` | How often a step was reached in this run, this time included |

- **`ask(spec)`** is the only way to do anything. It returns the answer. Someone answers it: a
  person, a model, a tool, a signal or the clock. See [What a step asks](#what-a-step-asks).
- **`return { value, to }`**: `value` is what later steps read as `run.steps.<id>`. `to` is one of
  the step’s ways in `edges`; left out, the first way is taken. `"end"` ends the run.

A step file may import other files of the wizard’s own workspace, and nothing else: no Node
modules, no packages, no network and no timers. Texts are built in code, with template strings
such as `` `Write an offer for ${run.input.customer}.` ``. The host still fills three kinds of
placeholder in an ask’s texts: `{{brand.…}}`, `{{facts.…}}` and `{{lists.…}}`.

## What a step asks

An ask is what a step of version 0.2.0 was, as an object: the same keys, without `id`, `title`
and `next`. The pages under Steps describe each one.

| `type` | Answered by | Answers | Page |
|---|---|---|---|
| `form` | A person | The values of its `fields` | [Forms and fields](./forms-and-fields.md) |
| `review` | A person | `{ approved, note }` with `approve: true`; what they changed with `edit` | [Review and result](./review-and-result.md) |
| `agent` | A model, with tools | Its text, or the keys of its `fields` | [Agent steps](./agent-steps.md) |
| `decision` | A model, in one cheap call | Yes or no, a choice or a score | [Agent steps](./agent-steps.md#decisions) |
| `tool` | One action, with no model: `call: "<connection>.<action>"` and `input` | What the action returned | [Agent steps](./agent-steps.md#tool-steps) |
| `generate` | The class for that kind of thing | An image, a video, a voice-over, a document or a dashboard | [Images, video and documents](./generate-steps.md) |
| `surface`, `widget` | A view the person sees | What they did there | [Views and widgets](./views-and-widgets.md) |
| `motion-graphics` | A video made as code | The video | [Motion graphics](./motion-graphics-steps.md) |
| `wait` | The clock or a signal: `timeout`, `signal`, `key` | `{ came }` or `{ timedOut }` | [Runs that last days](./runs-that-last.md) |
| `brand` | The host, with no model | The space’s brand: name, about, colours, fonts, facts | [Lists and connections](./lists-and-connections.md#what-the-host-keeps) |
| `file` | The host, with no model: `path` | A file of the wizard’s own, as text; a `.json` file as its data | [Lists and connections](./lists-and-connections.md#what-the-host-keeps) |
| `list` | The host, with no model: `list` with `query` or `row` | The rows that match, or the row written | [Lists and connections](./lists-and-connections.md#lists) |
| `wizard` | A run of another wizard: `wizard` and `input` | That run’s output | [Another wizard](#another-wizard) |

`timeout` works on every ask: once it has passed, the answer is `{ timedOut: true }`. A form or a
review is answered by the person who runs the wizard, role `user`, unless `role` names someone
else: `operator` or one of the roles in `requires.roles`.

### Which ask for a task

| The task | The ask | Why |
|---|---|---|
| A sum, a date, a rule, a reference number | None: plain code in the step | The same every run, at no cost |
| Research, write, read files, work in a service | `agent` with `tools` | A model plans its own tool calls |
| Fetch data a later step shows unchanged, or write as the space through a connection | `tool` | No model: the same call every run |
| Choose a way: yes or no, one of a few options, a level | `decision`, or code over earlier values | One fast, cheap call, or none |
| An image, a video, a voice-over, a document or a dashboard | `generate` | Made by the class for that kind of thing |

## How a run moves

A run is a cursor and rows. The cursor is the step it stands in. Every ask is a row, and every
step that returned is a row with its value and its way.

- When an ask waits for a person, nothing runs and nothing is kept in memory. When the answer
  comes, the step runs again **from its top**, and `ask` gives the answers it already has back at
  once. So a step may run more than once: it should do nothing but compute and ask.
- A step that returns moves the cursor to its `to`. A way that is not in `edges` fails the run,
  and so does a step reached more often than its limit.
- A run can be paused, resumed and stopped, and the studio can take it back to an earlier step.
  The rows of what is taken back are dropped.

## What a wizard may reach

Steps are code, so what they will ask for cannot be read from them. The file declares it:

```json
"requires": {
  "models": ["standard"],
  "tools": ["http.request"],
  "roles": { "legal": "Legal" },
  "hosts": ["api.example.com"],
  "wizards": ["offer"]
},
"connections": {
  "gmail": { "search_threads": "allow", "read_thread": "allow", "send": "ask" }
}
```

| `requires` key | What it lists |
|---|---|
| `models` | The model classes an ask may name |
| `tools` | Tools that are not a connection’s: the sandbox, the browser, a plugin’s, the wizard’s own |
| `roles` | Roles beyond `user` and `operator`: an id and a title |
| `hosts` | The hosts the HTTP tool may reach |
| `wizards` | The wizards a step may ask |

- An ask that names a model class, tool, role, host, wizard or connection action the file does
  not list fails. An ask narrows the file for itself: `tools: ["gmail.read_thread"]`.
- An action set to `ask` first asks the user, as a row of its own. Nothing is done before the
  answer, and a no fails the action.
- The grant is made from the file when a run starts and kept on the run. A later edit of the
  file does not widen a run that is open.
- A runtime that lacks something the file requires does not start the wizard, and says what is
  missing.
- The file names kinds of connection, never accounts. Whose account it is, is bound where the
  wizard is installed.

## Another wizard

A step can ask another wizard: `ask({ type: "wizard", wizard: "offer", input })`. A run of it
starts, and when that run is done its output is the answer; when it fails or is stopped, the ask
fails. Its own asks are answered in that run. Pausing, stopping or asking again the step that
asked does the same to that run. Wizards ask wizards at most five deep, and only those in
`requires.wizards`.

## Title, description and intro

| Key | Where people read it | How to write it |
|---|---|---|
| `title` | On the wizard’s page, in its chat, in the link preview, in the studio and the marketplace, and in AI apps over MCP | What people get, in a few words: “Create an invoice” |
| `description` | Under the title and in the link preview. AI apps read it to pick the wizard | One sentence on what comes out |
| `intro` | On the first page, above the first question | One sentence in the wizard’s own voice: “Show me your fridge.” |

`title` is required. All three are written in the wizard’s language.

## The avatar

`avatar` names the engenty that stands for the wizard: the one-eyed figure on its pages, in its
chat and calls, and in the studio’s and marketplace’s lists. It is one of ten shapes:

`round` (the default), `drop`, `dome`, `flame`, `oval`, `bean`, `pebble`, `sprout`, `tower` and
`wedge`.

The list is fixed. Any other value is an error in the JSON Schema and in `wizards validate`, and
a wizard cannot bring a picture of its own. Each shape has its own colour.

Every shape is in [`assets/engenty/`](https://github.com/engenty/wizards/tree/main/assets/engenty)
as a 512 × 512 PNG on a transparent ground. Seven of them also come wearing Goose’s flight
helmet. The figures are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): you
may use, change and share them, commercially too, with credit:

```text
engenty figures © Thru The Heart Creative GmbH - Matthias Platzer, CC BY 4.0, engenty.ai
```

Using a figure or the name engenty as your own brand, logo or mascot needs permission. See
[TRADEMARKS.md](https://github.com/engenty/wizards/blob/main/TRADEMARKS.md).

## Languages

A wizard is written in one language, and `lang` names it: `en`, `de`, `it`, `fr` and so on. It
sets the runner’s own words and how numbers and dates are written. People who read another
language can have the wizard translated, from Share → Settings in the studio. Ids, code and the
values of choices are never translated.

## Version

`version` is the version of the format, `"0.3.0"`, not of the wizard. The versions of a wizard
itself, its drafts and what is published, are kept in the studio.

Wizards made before are in version 0.2.0: one JSON document of steps run from top to bottom. A
runtime loads them only where the switch `version020` is on. In the studio, “Convert” makes a copy
of such a wizard in version 0.3.0, as a new draft, with notes on what did not carry over. The file
of version 0.3.0 has no place for a run’s `label`, the wizard’s own database (`data`), `themes`
and `costume`.

The format is in beta until 1.0. Until then it can change; `wizards validate` and the studio name
what no longer fits. The schemas of each version stay online in their own folder
(`/schema/v0.3.0/`, `/schema/v1/`).

## Files and checks

- [The .wizard file](./wizard-file.md): what the zip holds and what the import takes.
- [JSON Schema and validation](./validate.md): the JSON Schema for your editor and `wizards validate`.

The studio’s MCP tool `get_authoring_guide` gives an AI client the same format with its rules for
good wizards.
