---
title: Architecture
description: How engenty wizards is built – the runtime and its roles, your computer and the cloud, tenants and spaces, the engine and its sandboxes, skills, plugins, the broker and the feature switches.
version: 0.21.3
---

engenty wizards is one server program, the **runtime**, and one web app, the **studio**, that it
serves. The same code runs on your computer and in the cloud. This page shows the parts and how
they fit, with the folder each one lives in.

![Studio and Work, two modes split per person, reach the runtime’s studio half. Published Wizards (durable Agents) reach the doors, on the guest side. The runner drives the engine, which reaches the models and, through the broker, the connected services. All of them keep their data in libSQL databases and a file store](../../assets/diagrams/architecture-parts.svg)

## The parts

| Part | Folder | What it does |
|---|---|---|
| Runtime | `apps/runtime/src` | The server: the API, the step runner, the databases, the models, the broker, the plugins |
| Studio | `apps/studio/src/studio` | Where people build wizards, and where Work mode lives |
| Runner pages | `apps/studio/src/runner` | What a person sees at a wizard’s link: its pages, its chat, the result |
| Shared | `packages/shared/src` | The wizard definition and its validator, the words the runtime and the studio share, the feature switches |
| `@engenty/wizards` | `packages/wizards` | What code outside the repository imports: the plugin SDK, `@engenty/wizards-runner`, the OpenUI parts |
| Modules | `modules/` | Plugins that ship with the runtime |
| Portal | `apps/portal` | A team’s host at `<team>.wizards.page`: its public pages and the client portal |
| Sandbox | `apps/sandbox` | The cloud’s sandbox: agentOS in a container of its own, one VM per run |

[Packages](./packages.md) lists every app and package, which one imports which, what a release
ships and the folders of the runtime.

## Roles of the runtime

The runtime reads `RUNTIME_ROLE` at start. It says which half of the routes the process serves
and whether it takes runs.

| Role | Serves |
|---|---|
| `studio` | The makers’ half: sign-in, `/api/studio`, `/install.sh`, the studio’s pages. Until the cloud routes them to an `api` process, also what `api` serves |
| `api` | Outside clients: the MCP server (`/api/mcp`) and the API (`/api/v1`), the space’s elements among them, so they scale and fail apart from the studio |
| `doors` | The customers’ half: `/api/public`, shared results, the plugins’ public routes and webhooks, `/embed.js`, the pages `/w/<token>` and `/s/<token>` |
| `web` | Both halves |
| `runner` | Takes the runs that wait and drives them. It serves the routes too, for what only the process holding a run can answer, such as its browser’s screen |
| `broker` | Only the broker’s peer routes: a runner of one tenant (`RUNNER_TENANT`) holds no keys and sends its connector and model calls here. Nothing else of the app |
| `all` | Everything in one process. The default |

Every role serves what both halves need: `/api/health`, `/api/config`, the runs’ API
(`/api/runs`) and the OAuth callback (`/api/connect`).

Studio and Work are two modes of one web app, and the `studio` half serves both: `/api/studio`
and `/api/studio/work`. They share the sign-in, the tenant database and the broker’s rules. The
line between them is drawn per person, not per process: `allowedModes`
(`apps/studio/src/lib/mode.ts`) gives the people who build Studio, Work and Client, and everyone else
Work and Client. Client has no server half of its own. Published wizards come in through `doors`:
a guest’s run has no person signed in, never gets the Docker sandbox and meets the broker as a
guest. That is the one boundary between processes.

A run from a wizard’s link, in the cloud, where each role is its own process:

![A run in the cloud: the doors write the run and put it in line, a runner claims it and writes the steps, and the doors show the person the next page](../../assets/diagrams/architecture-run.svg)

The queue of runs is the control database. A runner claims a run in one statement that also
counts the tenant’s running runs against its limit, and writes a heartbeat while it drives the
run. When a runner falls silent, another takes its runs over. Runners register in the control
database’s `runner` table, and `RUNNER_URL` says where the web reaches one.

## Your computer and the cloud

| | On your computer | In the cloud |
|---|---|---|
| Processes | One, role `all`, on `127.0.0.1:24368` | `studio`, `doors` and `runner` from one image, plus a Chromium container that holds no secrets |
| Tenants | One, `local` | One per organization |
| Databases | libSQL files: `tenants/local.db` and `control.db` in the data folder | libSQL: a control database (`DATABASE_URL`) and one database per tenant, at the address the Manage-App hands out |
| Files | `objects/` in the data folder | An S3-compatible bucket (`S3_ENDPOINT`, `S3_BUCKET`) |
| Sign-in | A one-time link the command line opens | The Manage-App’s tokens (OAuth 2.1 / OIDC), which name the person, the tenant and the role |
| Models | An AI client on the computer (Claude Code, Codex, Antigravity, Cursor Agent), your own API keys, a local model, or a linked account’s credits | The model gateway, which runs a call on the organization’s own account at a provider or on credits. The organization’s keys live in the Manage-App; the runtime holds none (behind `ownKeysGateway`) |

![Your computer runs one process with your own AI and keeps its spaces the same as the cloud’s studio. The cloud runs studio, doors and runner behind a proxy, with the Manage-App and the model gateway beside it](../../assets/diagrams/architecture-places.svg)

The **Manage-App** runs engenty’s accounts, organizations, plans and credits, and the **model
gateway** serves the model classes in the cloud. Both are separate apps, not part of this
repository. A runtime talks to them when `MANAGE_URL` and `GATEWAY_URL` are set. Without them it
runs alone, as on your computer.

A computer signed in to an account keeps its spaces in step with the organization in the cloud
([Spaces in the cloud](../user-guide/cloud-sync.md)). What it publishes runs in the cloud, where
its links work while the computer is off.

## Tenants and spaces

A **tenant** is an organization’s data: its own database, its files and its plugins’ tables. The
runtime sets the tenant once per request, run or background job (`tenants/tenant.ts`), never
from a request body. The control database holds what spans tenants: the links, the index of
runs, the sessions and the settings.

A **space** lives inside a tenant. It holds what its wizards share and produce: info and brand,
knowledge, data, files, results, skills and connections. Every AI step knows its space. The
tenant tables carry a `space_id`, and the code says “space” throughout (`services/spaces.ts`).

Each tenant also has a live feed (`live_change`): numbered writes to what a studio shows. An open
studio reads it and shows what changed elsewhere without a reload (`apps/runtime/src/live/`).

### Tenant isolation

Every tenant has a database of its own and its own folder of files. The databases are libSQL,
reached through Drizzle (`db/client.ts`):

- **The control database** is one per runtime: `DATABASE_URL` with `DATABASE_AUTH_TOKEN`, else
  `control.db` in the data folder.
- **A tenant’s database** is at the address the Manage-App hands out for it, else at
  `TENANT_DB_URL_TEMPLATE` with `{tenant}` filled in, else `tenants/<id>.db` in the data folder.
  Code reaches a tenant’s tables only inside `inTenant()`. Outside it, `db` throws `NoTenantError`.
- **A tenant’s files** sit under the prefix `t/<tenant>/` in the file store (`files/objects.ts`):
  the data folder, or an S3-compatible bucket when `S3_ENDPOINT` and `S3_BUCKET` are set.
  Deleting a tenant removes that one folder.

Inside a tenant, the broker’s RWX rules keep the spaces apart ([The broker](#the-broker)).
[Databases](./databases.md) lists the tables of both databases and how the migrations run.

![The control database is shared. Each tenant has its own libSQL database and its own prefix in the file store, and the broker’s RWX rules stand between its spaces](../../assets/diagrams/architecture-tenants.svg)

## The engine

A wizard is one JSON document ([The wizard format](./wizard-format/index.md)). The step runner
(`engine/runner.ts`) walks it like a cursor: it shows pages, runs AI steps, goes back, makes a
step again and follows branches.

| Step | Runs on |
|---|---|
| `form`, `review`, `result` | The runner pages, with what the person entered |
| `wait` | Nothing: a row until the clock or a signal wakes the run. See below |
| `agent` | A Mastra agent with the step’s tools (`engine/steps.ts`, `tools/index.ts`): web search and fetch, the browser, the sandbox, HTTP, the space’s knowledge and data, connections, MCP, plugins’ tools |
| `generate`, `widget`, `motion-graphics`, `surface` | The AI SDK’s media calls, the widget bundler and the renderers (`widgets/`, `motion-graphics/`, `render/`) |

A run that waits is a row (behind the switch `durableRuns`, [Runs that last days](./wizard-format/runs-that-last.md)).
It has no process, no timer and no slot. `waiting_input` waits for a person, `sleeping` for a time and
`waiting_signal` for a signal. One statement a minute puts whatever came due in line by
`run_index.wake_at`. A signal is written to `run_signal` first, then the rows in `run_wait` with its
name and key are woken. Any runner then claims the run with a higher generation and goes on from
`run.cursor`. A runner that lost its claim can’t write. An outside action writes `run_effect` before
it acts, and a `durable` agent step keeps its conversation in Mastra’s `DurableAgent`
(`engine/durable-turn.ts`).

### Where a run goes

One function decides every move of a run: `transition()` in `packages/shared/src/transition.ts`.
It takes the wizard, where the run stands and what happened. It answers where the run stands now
and the one thing to do next. It reads no database, calls no model and keeps nothing, so a test
walks a wizard through days of waits in milliseconds.

```ts
const event = { kind: "stepDone", stepId: "send", output };
const { run: next, command } = transition(wizard, run, event, host);
// next:    cursor "reply", status "waiting_signal", wakeAt in 3 days
// command: { kind: "waitSignal", name: "mail.received", key: "thread:t-42" }
```

| What happened (`FlowEvent`) | When |
|---|---|
| `start` | A run begins |
| `stepDone`, `stepFailed` | An automatic step finished, or failed with a passing or a final reason |
| `decided` | A model picked one of a step’s `ask` rules |
| `answered`, `reviewed`, `regenerate` | A person answered a page, approved or declined a review, or sent a result back |
| `back` | A person went back a page |
| `signal`, `woke` | A signal the wait matches came, or the clock rang |
| `resume`, `cancel` | “Try again” on a failed run, or the run is stopped |

| What to do next (`FlowCommand`) | The runtime |
|---|---|
| `run` | Runs the AI step, then sends `stepDone` or `stepFailed` |
| `decide` | Asks a model which `ask` rule holds, then sends `decided` |
| `ask` | Shows the page or review to whoever `who` names, with its deadline and reminder |
| `sleep`, `waitSignal` | Writes the wake time, or the wait for the signal, and lets go of the run |
| `end`, `fail` | Ends the run |
| `stay` | Nothing: a wake came early, or a signal came twice |

The runner (`engine/runner.ts`) is the function’s host. It loads the row, sends the event, writes
the answer, and does what the command says: it runs the step, holds credits, tells people and
writes the log. A move after a step or an answer is written at once. The drive loop then stands the
run at a wait, a person’s step or the result (`resume`), because some steps need work first: a start
fills its page, a decision picks a page’s fields. The function’s limits are its own (`FLOW_LIMITS`): retries
after 1, 5 and 30 minutes, a `Retry-After` of at most 6 hours, 30 days for a person to act, and
`onFail` at most three times.

The function is MIT-licensed, like the format’s other files. A tool that checks or shows a wizard
can follow the same flow as the runtime.

A step names a **model class** (`classifier`, `low`, `standard`, `high`, plus `image`, `video`,
`audio`, `speech`), never a model. Which model serves a class is a setting outside the wizard
(`models.ts`).

![The step runner walks the wizard definition: pages for the person, agent steps with their tools, and the steps that make media](../../assets/diagrams/architecture-engine.svg)

### Sandboxes

An agent step with the tool `sandbox` runs shell commands and code in a sandbox. Each run gets
its own, made on first use and thrown away when the run stops (`engine/resources.ts`).

| Engine | What it is |
|---|---|
| `docker` | One container per run through the host’s Docker, from the `engenty-sandbox` image (`SANDBOX_IMAGE`) |
| `agentos` | One VM per run in a helper process, with no Docker: a Linux userland compiled to WebAssembly, Node and Python 3.13. No native programs such as ffmpeg. `wizards sandbox add` installs it. It reaches the npm and PyPI registries and the hosts in `SANDBOX_ALLOW_HOSTS` |

`SANDBOX` picks the engine: `docker`, `agentos`, `off`, or nothing for the first one that is ready.
`SANDBOX_GUESTS` picks the engine for a guest’s run, one that nobody signed in for: `off` (the
default) or `agentos`, never Docker. With `off`, a guest’s run has no sandbox. A member’s run and
an outside client’s `run_command` use the server’s engine.

## Skills

A skill is a folder in the Agent Skills format, kept in the space. A step reads an always-on skill
with every prompt and an on-demand one through a tool when its description fits. Where the skill
may run scripts and the step has the sandbox, its folder goes into the sandbox. [Skills](./skills.md)
has the format, the tools and the routes.

## Plugins

A plugin adds tools for AI steps, routes with tables of their own and pages in the studio. The
runtime finds plugins in its folders at start and again while it runs: the ones in `modules/`,
the folders in `PLUGINS_DIR`, then the ones installed on this runtime. A plugin reaches a connection only
through `server.connections.call`, which goes through the broker as its caller.
[Plugins](./plugins/index.md) explains how to write one.

## The broker

Every call to a connected service goes through one function, `brokerCall`
(`apps/runtime/src/broker/call.ts`): from a wizard step, Goose, a share target, a plugin or
an outside client. It reads the account’s secret (nothing else does), decides allow, ask or deny, runs the
action and writes one line of the log. Model calls don’t pass it.

- **Connections belong to the space.** A connection signs in as the space or as each person,
  is open to admins, members or everyone, and has a rule for each kind of action: read, write,
  delete, send.
- **A run’s grant** is fixed when the run is created, from the definition it starts on: the
  connections, actions and hosts its steps name. An edit never widens a run under way.
- **RWX rules** per space say who may read, write and execute which document, table, page or
  other resource. Unset means deny, and a deny wins.
- **The log** keeps every call. The critical lines reach the admins under the bell in Work.

[The broker](./broker.md) has the details. The studio shows all of it under
[Capabilities](../user-guide/capabilities.md).

![Every caller goes through brokerCall, which checks the grant, the audience and the rule, then runs the action, asks first or refuses, and logs every call](../../assets/diagrams/architecture-broker.svg)

## The tool catalogue

A space’s elements reach every AI through one list (`apps/runtime/src/elements/`): its knowledge,
its skills, its published wizards and, for outside clients, its connections. A wizard’s step,
Goose and the MCP and API clients take their tools from it, for a caller fixed before
a model sees a tool: no tool takes who calls or for whom. Every call goes through the broker’s
gate, which decides wizards (`x` to run), skills (`r` to read, `x` for their scripts) and a
space’s setup (`w`, Goose’s writes) by the RWX rules, and writes a line of the log with the
client’s name.

## Work mode

Work’s chats run on the team’s Bot Server (wizards.bot, a home of `apps/bot`), not in
the runtime. The studio shows that server’s own page in a frame (`apps/studio/src/studio/work/TeamHome.tsx`).
The runtime only finds the server and signs the person in (`routes/work.ts`):

| Step | Who | What |
|---|---|---|
| Find | Runtime → Manage-App | `GET /v1/tenants/:id/home` with the runtime’s service key: the server’s state and origin |
| Sign in | Runtime → Manage-App | `POST /v1/tenants/:id/home/pass`: a link with a pass for this person, good once and for five minutes |
| Show | Studio | The link in a frame. The server’s page pairs the browser as the person and keeps its own token |

The Bot Server allows the frame only for the studio the Manage-App names for its team. Everyone
of the team gets a pass and chats as themselves: owners and admins in the team’s chats, a member
in chats of their own. A client has no chats on a Bot Server. A runtime without a Manage-App has
no Bot Server to show.

The chat knows the space open in the studio and acts there as the person:

| Step | Who | What |
|---|---|---|
| Listen | Bot Server’s page → studio | `{ type: "wizards.ready" }` to its parent, once it listens |
| Tell | Studio → Bot Server’s page | `{ type: "wizards.space", id, name }` after that, and again when the space is switched. Sent to the server’s origin only (`apps/studio/src/studio/work/open-space.ts`) |
| Call | Bot Server → runtime | `/api/mcp` with a ten-minute token of the Manage-App for the person the turn is for. Its client is `wizards-bot-home`, its scopes `data:read elements:read elements:run` |

The runtime treats that token like any other: it checks the space and the space’s rules for the
person on every call. One thing differs. The Bot Server is the team’s own, so the organization’s
model policy for apps on members’ subscriptions doesn’t refuse it (`mcp/handler.ts`). The audit
and the apps seen lately name it “wizards.bot” (`mcp/seen.ts`).

The bell (`GET /api/studio/work/approvals`) stays the runtime’s: the runs that wait for the person
and, for an admin, the broker’s critical lines. [Work mode](../user-guide/work-mode.md) shows it
from the person’s side. It is behind the `workMode` switch.

## Feature switches

Parts that ship in the code but are not on for everyone yet sit behind a switch
(`packages/shared/src/feature-flags.ts`). The runtime asks `feature("name")`, the studio
`useFeature("name")`. A switch gets its value from four layers, the last one winning:

1. The default the code declares, and each plugin’s switches under its id.
2. The `FEATURES` environment variable: `workMode=on,goose=off`.
3. The Manage-App, for the organization in the cloud or the account a computer is linked to.
4. The `.features` file: `~/.engenty/wizards/.features` on your computer, the repository’s root
   in a checkout, the data folder in the cloud. Same shape as `.env`: one `name=on` or
   `name=off` per line.

![Four layers set a switch: defaults, FEATURES, the Manage-App and the .features file, the upper one winning](../../assets/diagrams/architecture-switches.svg)

The runtime reads the file on every call, so a change counts at once. `wizards features` lists
what counts on a computer.
