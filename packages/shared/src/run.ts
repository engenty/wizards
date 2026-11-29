// SPDX-License-Identifier: FSL-1.1-MIT OR MIT

import type { Surface } from "@engenty/chatviews/surface";
import {
  type AheadForm,
  type CardOption,
  type EngentyCostume,
  type Format,
  isLang,
  type Lang,
  type ModelClass,
  type Step,
  type WizardDefinition,
} from "./definition.js";
import type { ShareJobView } from "./sharing.js";
import type { StartEvent } from "./starts.js";
import type { ConnectionKind, ConnectionView, ListDef, ListRow } from "./store.js";
import { type Gap, type Line, lineText, type Texts, type TextTable, textOf } from "./texts.js";
import type { ThemeColours, ThemeEffect, ThemeShape } from "./theme.js";

export type RunStatus =
  | "waiting_input"
  | "sleeping"
  | "waiting_signal"
  | "running"
  | "done"
  | "failed"
  | "cancelled";

/** The statuses a run stays in once it is over; any other is still going, a wait included. */
export const RUN_ENDED: ReadonlySet<RunStatus> = new Set(["done", "failed", "cancelled"]);

/** A person can step back from these; `RunView.canBack` and `goBack` read this one list. */
export const CAN_GO_BACK: ReadonlySet<RunStatus> = new Set(["waiting_input", "done", "failed"]);

export interface AssetRef {
  id: string;
  /** image | video | html | text | json */
  kind: string;
  mime: string;
  name: string;
  /**
   * Media a model made ("generated") or changed ("edited"). Shown with a label wherever it is
   * displayed; the file itself carries the marking in its metadata (EU AI Act, Art. 50).
   */
  ai?: "generated" | "edited";
}

export interface StepOutput {
  text?: string;
  json?: unknown;
  /** A decision step: how probable each answer is (1 or 0 where a language model answered). */
  decided?: Record<string, number>;
  /** A view from the surface catalog and the data it is bound to. */
  surface?: Surface;
  assets?: AssetRef[];
  /**
   * What the person did in the step's view, kept with the run: a checklist's ticks by component
   * id, the value of each Choice, Toggle and Slider by its `state`, a widget's own state
   * (`wizard.save`).
   */
  view?: Record<string, unknown>;
  /** Widgets: what loading it with this run's data showed. */
  widget?: {
    /** Seconds of animation the widget registered for video export; null = a still widget. */
    duration: number | null;
    errors: string[];
  };
  at: string;
}

/** A durable agent step's turn, on the row: whoever goes on with the run finds it here. */
export interface RunTurn {
  stepId: string;
  /** The run of the turn in Mastra's store: `<run>.<random>`, so its snapshots go with the run. */
  id: string;
  /** What the turn last asked the person. */
  question?: string;
  /** Their answer to `question`, kept until the turn has gone on with it. */
  answer?: string;
  /** What the turn's tools made so far: a process that goes on no longer has them in memory. */
  assets?: AssetRef[];
  /** A tool of the turn may have done something: a failure then ends it, and no try repeats that. */
  acted?: boolean;
  /** How the turn ended: Mastra has dropped its snapshot by then, so a repeat would start it over. */
  end?: { text: string; closing: string };
}

export interface RunState {
  /**
   * A run of a wizard in version 0.3.0 (docs/plans/kernel.md): what the kernel keeps of it besides
   * its rows. The other entries of this state stay empty for such a run.
   */
  kernel?: {
    /** Null until the run began: it then asks for its input where it was given none. */
    input: Record<string, unknown> | null;
    startedAt: number;
    /** Where the rows of the step the run stands in begin; null between two steps. */
    open: number | null;
    status: "running" | "waiting" | "paused" | "done" | "failed" | "stopped";
    grant?: unknown;
    output?: Record<string, unknown>;
  };
  values: Record<string, unknown>;
  outputs: Record<string, StepOutput>;
  /** Interactive steps answered, oldest first — "back" pops this. */
  history: string[];
  /** Regenerate notes per step. */
  notes: Record<string, string>;
  /** A guest's run: a hash of the answers the input check passed, so the same are not asked again. */
  inputChecked?: string;
  /** What the content rules stopped, where they stopped the run (safety.ts ContentKind). */
  blocked?: string;
  /** Steps that make several results: the entries (from 0) to make again; the others stay. */
  redo?: Record<string, number[]>;
  /** The step whose `ask` branches are being decided; the run waits on that decision. */
  deciding?: string;
  /** What decided `ask` branches answered, by step. */
  decisions?: Record<string, BranchDecision>;
  /** The signals this run took, by id: each only once. */
  signals?: string[];
  /** What the result step's `data` names, filled as the run reaches it: the data the run gives back. */
  data?: Record<string, unknown>;
  /** Pages whose fields a decision chose: the field ids kept, by page. */
  pages?: Record<string, { shown: string[] }>;
  /** How often each branch was taken, by "<step>→<goto>": loops stop at the rule's max. */
  loops?: Record<string, number>;
  /** File fields with `listen`: what is said in the recording, piece by piece with its times. */
  heard?: Record<string, { start: number; end: number; text: string }[]>;
  /**
   * A run a start began: what started it (`start`, read as `{{start.row.Firma}}` and by the AI
   * steps) and the answers it brings for the pages (`fill`, by field id), given as the run
   * reaches each page.
   */
  start?: StartEvent;
  fill?: Record<string, unknown>;
  /**
   * A test run's own copy of the wizard's memory: the pages it wrote, by title. The wizard's
   * pages stay as they are; the copy goes with the run.
   */
  memory?: Record<string, string>;
  /**
   * Finished results translated on request, by language and step: the text the person reads in
   * place of the step's own (`StepOutput.text`); the step's output stays as it was made.
   */
  translated?: Record<string, Record<string, string>>;
  /**
   * How often a fixed `call` step on a connection was entered, by step, written before it acts: a
   * restart keeps the number, a real re-entry gets a new one (broker/effect.ts).
   */
  visits?: Record<string, number>;
  /** The step whose visit is open; finishing it, or going back, closes it. */
  visiting?: string;
  /** The step that keeps failing, how often it was given another try, and since when. */
  retries?: {
    step: string;
    count: number;
    since: string;
    told?: RunPause["kind"];
    /** Tries after the step's own failures, as its `retries` allows. */
    failures?: number;
  };
  /** Why a run that sleeps is not at a `wait` step; gone once it wakes. */
  pause?: RunPause;
  /** Who answered each page or review of someone in the organization, by step. */
  answeredBy?: Record<string, { userId: string; name: string }>;
  /**
   * The last page a runner sent with a number (`POST …/pages/:stepId` with `seq`), and the tab that
   * sent it: a retry of a number the run already has, from that tab, is answered as done. Another
   * tab's answer to the same page is not a retry, and is refused as before.
   */
  pagesSent?: { n: number; step: string; tab?: string };
  /**
   * A person's step gave its credit hold back while it waited, and was answered: the run holds again
   * right before its next step that costs anything, not while the person waits for the next page.
   */
  holdLater?: true;
  /**
   * Who gave the last answer, and the step it led to: a wait reached right there tells them nothing,
   * since they did it themselves. A step that worked in between is news to them again.
   */
  lastBy?: { userId?: string | null; visitorId?: string | null; next: string | null };
  /**
   * When the last answer came, and the step it led to, until the run waits again: the time from
   * answer to page is logged by whichever process gets there, often not the one that took the answer.
   */
  answered?: { at: number; next: string | null };
  /** The durable agent step at work (engine/durable-turn.ts); gone when the step has finished. */
  turn?: RunTurn;
}

/**
 * A run that sleeps for something other than a `wait` step. `retry`: the step tries again at
 * `wakeAt`. `credits`, `sign_in`: it waits for a person, and looks at `wakeAt` whether they acted.
 * `connection`: the wizard's connection (its id in `connections`) the sign-in is for; none where
 * the sign-in is no connection's.
 */
export type RunPause =
  | { kind: "retry" }
  | { kind: "credits" }
  | { kind: "sign_in"; service: string; connection?: string };

/**
 * What a run that waits for a sign-in to one of the wizard's connections offers this viewer.
 * `connection`: the connect card, for the person whose run it is: the wizard's own account, or
 * their own sign-in to a connection of the space where each person signs in. `admin`: the
 * connection signs in as the space, and an admin of the space signs it in again.
 */
export type RunSignIn = { connection: ConnectionView } | { admin: true };

/** What a decision over a step's `ask` branches found. */
export interface BranchDecision {
  /** The index of the rule in the step's `next`, or null: none of them, go on. */
  rule: number | null;
  source: "systemone" | "llm";
  probabilities?: Record<string, number>;
  at: string;
}

/** A branch decision as the studio sees it: with the step's branches it was made over. */
export interface ShownDecision extends BranchDecision {
  over: NonNullable<Step["next"]>;
}

interface AskBase {
  id: string;
  stepId: string;
  /** Why the wizard asks, in the person's language. */
  reason: string;
  at: string;
}

/**
 * A running step asks the person to sign in on a page the wizard's browser has open. What the
 * person types goes into that page; the model never sees it.
 */
export interface LoginAsk extends AskBase {
  kind: "login";
  site: { host: string; title: string };
  /** Inputs found on the page, to fill here instead of clicking into the picture. */
  fields: { id: string; label: string; secret: boolean }[];
}

/** A running step wants to change something in one of the person's accounts and asks first. */
export interface ConfirmAsk extends AskBase {
  kind: "confirm";
  /** The connected service, e.g. "Notion". */
  service: string;
  action: { id: string; summary: string; destructive: boolean };
  /** What would be sent, as readable JSON. */
  input: string;
  /** Asked for this one thing: there is nothing to allow for the rest of the run. */
  once?: boolean;
  /** It was interrupted before and may have happened already: is it to happen again? */
  again?: boolean;
}

/** What a running step asks the person; the step waits for the answer. */
export type RunAsk = LoginAsk | ConfirmAsk;

/** A question as a step puts it; the runner adds id, step and time. */
export type AskInput =
  | Omit<LoginAsk, "id" | "stepId" | "at">
  | Omit<ConfirmAsk, "id" | "stepId" | "at">;

/**
 * `fill` and `done` answer a sign-in (remember = keep the sign-in); `done` also allows a change
 * (remember = allow that action for the rest of the run); `skip` declines either.
 */
export type AskAnswer =
  | { type: "fill"; values: Record<string, string>; remember?: boolean }
  | { type: "done"; remember?: boolean }
  | { type: "skip" };

/** One thing the person does in the wizard's browser while it waits for them. */
export type BrowserAct =
  /** Where on the picture, as a share of its width and height (0–1). */
  | { type: "click"; fx: number; fy: number }
  | { type: "type"; text: string }
  | { type: "key"; key: "Enter" | "Tab" | "Backspace" | "Escape" }
  | { type: "scroll"; dy: number };

/** A stored list the current step shows. */
export interface ShownList {
  def: ListDef;
  rows: ListRow[];
  formats: Format[];
  label: string | null;
}

/**
 * What a step reports while it works, in words for each language: the runtime writes the English
 * line into the run's log, a runner shows it in the language the person reads. The runtime's
 * answers to the person running a shared wizard (a refusal, a failure) are notes too: it answers
 * them in the wizard's language.
 */
const NOTES_EN = {
  entry: "Entry {n} of {total}",
  deciding: "Deciding what to do next…",
  choosingFields: "Choosing the right questions…",
  batchDone: "{done} of {total} done",
  editing: "Editing {n} of {total}",
  filming: "Filming {n} of {total}",
  clipsRendering: {
    one: "Rendering {count} clip – this takes a few minutes.",
    other: "Rendering {count} clips – this takes a few minutes.",
  },
  videoRendering: "Rendering the video – this usually takes 1–3 minutes.",
  photo: "Looking at photo {n} of {total}",
  // An entry a step has just written, while it writes the rest: "Rezepte: Shakshuka mit Feta".
  found: "{label}: {name}",
  listen: "Listening to “{label}”…",
  listenFailed: "“{label}” couldn’t be transcribed.",
  motionCutting: "Rendering the video – this takes about a minute.",
  motionProgress: "{pct} % rendered",
  motionError: "The video reports: {detail}",
  widgetError: "The widget reports an error: {detail}",
  reads: "Reading {name}",
  readsMany: { one: "Reading {count} document", other: "Reading {count} documents" },
  opens: "Opening {name}",
  clicks: "Clicking in the browser",
  clicksOn: "Clicking “{name}”",
  types: "Typing in the browser",
  typesText: "Typing “{text}”",
  selects: "Choosing “{option}”",
  scrolls: "Scrolling",
  presses: "Pressing {key}",
  goesBack: "Going back a page",
  waitsForPage: "Waiting for the page",
  fastLoop: "Doing in the browser: {goal}",
  personDrives: "You’re driving the browser – the wizard waits",
  agentDrives: "The wizard carries on in the browser",
  looksAtPage: "Looking at the page",
  waitsForSignIn: "Waiting for you to sign in to {name}",
  downloads: "Downloading {name}",
  attaches: "Attaching {name}",
  runs: "Running: {command}",
  noSandbox: "Working without the sandbox – this run can’t run code",
  noDurable: "This step starts over after an interruption: its model can’t go on where it stopped",
  turnWentOn: "Went on after an interruption",
  loadsModel: "Loading the model",
  modelReads: "The model reads what the step holds",
  turnAsked: "Asks you: {question}",
  turnAnswered: "Goes on with your answer",
  // What the run may reach outside, from its grant (broker/grant.ts), as its log opens.
  grant: "This run may: {what}",
  grantReads: "read in {name}",
  grantWrites: "write in {name}",
  grantSends: "send through {name}",
  grantDeletes: "delete in {name}",
  grantCalls: "call {actions} in {name}",
  grantSearchesWeb: "search the web",
  grantReadsWeb: "read web pages",
  grantBrowser: "use the browser",
  grantRunsCode: "run code",
  grantDrawsImages: "draw images",
  grantCallsApis: "call APIs on the web",
  grantCallsHosts: "call {hosts}",
  grantWritesPages: "write pages",
  grantPlugin: "use the plugin {name}",
  python: "Running Python",
  runsProgram: "Working through the data in one go",
  runsTool: "Running {name}",
  asksAgent: "Asking {name}",
  drawing: "Drawing an image",
  writesPage: "Writing the page “{title}”",
  searchesDocuments: "Searching the documents: {query}",
  searchesKnowledge: "Searching knowledge: {query} – {relevant} of {candidates} fit",
  listsKnowledge: "Listing knowledge",
  readsSkill: "Reading the skill {name}",
  searchesMail: "Searching {label}",
  savesReceipts: {
    one: "Saving {count} receipt from {label}",
    other: "Saving {count} receipts from {label}",
  },
  remembers: "Remembering {title}",
  files: { one: "Filing {count} file", other: "Filing {count} files" },
  motionSetup: "Setting up the folder for the video",
  motionClient: "{client} is working on the video – this usually takes 10–40 minutes.",
  motionTask: "On the video: {task}",
  motionLooks: "Looking at frames of the video",
  motionFix: "The video didn’t render – Claude Code is fixing it",
  motionResume: "Picking the video up where it stopped",
  wizardUnavailable: "This wizard isn’t available right now.",
  translationFailed: "This wizard can’t be translated right now. It’s shown as it was written.",
  translationOff: "This wizard is only offered as it was written.",
  translationPlaceholder:
    "The translation of “{text}” needs every placeholder in curly brackets the original has.",
  wizardLimit: "This wizard has reached its limit for today. Try again tomorrow.",
  guestBudget: "This page has reached its limit for today. Try again tomorrow.",
  wizardPaused: "This wizard is paused for now. Try again later.",
  confirmHuman: "Confirm that you’re a person.",
  tooManyRuns: "You’ve started a lot of runs just now. Try again in an hour.",
  clientRefused: "This app may not start runs here.",
  clientLimit: "This app has started a lot of runs just now. Try again later.",
  runOver: "The run is over.",
  runSleeps: "The run is waiting. It goes on by itself.",
  stepRetries: "This step didn’t work this time. It tries again by itself in about {minutes} min.",
  stepWaitsCredits:
    "This wizard has run out of credits for now. It goes on by itself once there are credits again.",
  stepWaitsSignIn: "{service} needs a new sign-in. This step goes on by itself after that.",
  stepWaitsConnect: "{service} isn’t connected yet. This step goes on by itself once it is.",
  stepWaitsAdminSignIn:
    "{service} needs a new sign-in by an admin of the space. This step goes on by itself after that.",
  stepFailedGoesOn: "This step didn’t work, so the wizard goes on with “{step}”.",
  signalKeyEmpty: "This step waits for a signal, but “{key}” came out empty.",
  signalCame: "The event arrived.",
  signalTimedOut: "The deadline passed.",
  stepTimedOut: "The time to answer ran out, and the wizard went on.",
  runWaitsAnswerUntil: "waits for an answer, until {until} at the latest",
  answerTooLate: "The time to answer ran out, and the wizard has gone on.",
  reminderSent: "Sent a reminder.",
  waitsOff: "This wizard has a wait step, and those aren’t turned on here yet.",
  codeStepsOff: "This wizard runs code of its own, and that isn’t turned on here yet.",
  oldFormatOff: "This wizard is in the format before step files, which isn’t loaded here.",
  oldFormatWrite:
    "A wizard is made of step files (version 0.3.0): write its definition with a “kernel” entry, and one steps/<id>.ts per step.",
  kernelSample: "Sample",
  kernelSampleText: "*Sample.* After a test run, this shows what the step made.",
  pluginsMissing: "This wizard needs {plugins}, which isn’t installed here.",
  connectorsCantConnect: "{connectors} can’t connect here yet.",
  connectorNeedsSettings: "To connect {connector}, engenty wizards needs {settings} here.",
  connectorNotInSpace: "This space has no connector “{connector}”.",
  connectorsInstead: {
    one: "{connectors} connects instead.",
    other: "{connectors} connect instead.",
  },
  codeMissing: "The code “{entry}” isn’t in the wizard’s files.",
  codeFailed: "The code stopped with an error: {detail}",
  codeOutputUnfit: "The code returned something other than this step declares: {detail}",
  wizardToolMissing: "The tool “{name}” isn’t in the wizard’s files.",
  wizardToolBroken: "The tool “{name}” can’t be used: {detail}",
  wizardToolNoSandbox: "The tool “{name}” runs in a sandbox, and this run has none here.",
  wizardAgentMissing: "The agent “{name}” isn’t in the wizard’s files.",
  wizardAgentBroken: "The agent “{name}” can’t be used: {detail}",
  agentNeedsChanged:
    "What the wizard says the agent “{name}” needs isn’t what its file says. Save the wizard again.",
  waitDateUnreadable: "“{date}” isn’t a date this step can wait for.",
  runStarted: "Run started",
  runStartedBy: "Run started by {name}",
  runWaitsUntil: "waits until {until}",
  runWaitsSignal: "waits for an event",
  runWaitsSignalUntil: "waits for an event, until {until} at the latest",
  runWaitOver: "The wait is over",
  runWokenBy: "{name} chose “Continue now”",
  runStoppedBy: "{name} stopped the run",
  stepAnsweredBy: "{name} answered “{step}”",
  stepApprovedBy: "{name} approved “{step}”",
  stepDeclinedBy: "{name} declined “{step}”",
  answeredAlready: "{name} has answered this already.",
  notAnApproval: "This review has nothing to decline.",
  notYourStep: "Someone else answers this step.",
  teamNobodyNamed:
    "Name who answers this wizard’s team steps first, under “Answered by” in the share dialog.",
  runWithdrawn: "Withdrawn by the person who started the run",
  runResumed: "Picked up again after an interruption",
  effectMailMayBeSent:
    "The mail to {to} may have been sent already. The step won’t send it again. Check your outbox to see if it’s there.",
  effectMayHaveHappened:
    "“{what}” may have happened already. The step won’t do it again. Check the service to see if it arrived.",
  runMovedOn: "The run has moved on and no longer waits. Look at where it stands now.",
  runBusy: "The wizard is working right now.",
  pageOutdated: "This page is out of date.",
  noStepBefore: "There is no step before this one.",
  checkFields: "Check the marked fields.",
  talkOff: "Live conversations aren’t turned on for this wizard.",
  talkKeyRefused: "The conversation couldn’t start: the OpenAI API key was refused.",
  talkFailed: "The conversation couldn’t start ({status}).",
  talkNoSecret: "The conversation couldn’t start: no access key came back.",
  tryLater: "Try again later.",
  recordingTooLarge: "The recording can be 10 MB at most.",
  fileTooLarge: "Choose a file of {mb} MB or less.",
  uploadNotPicture: "This file isn’t a picture that can be read. Choose a PNG, JPEG, WebP or GIF.",
  uploadPictureTooLarge: "This picture is too large. Choose one of {mp} megapixels or less.",
  uploadNotItsType: "This file holds something other than its type says. Choose the file again.",
  uploadSvgNotUsable: "This SVG can’t be used. Save it again as a plain SVG, or choose a PNG.",
  askClosed: "This question is no longer open.",
  toolCallIdRepeated:
    "This model’s server repeats its tool call ids, so this step can’t keep track of what it did. Use another model for it, or switch off “Survives interruptions”.",
  noBrowser: "The wizard has no browser open right now.",
  notWaiting: "The wizard isn’t waiting for you right now.",
  pageActFailed: "That didn’t work on the page.",
  linkGone: "This link has expired or was withdrawn.",
  connected: "Connected. You can close this window.",
  connectFailed: "Connecting didn’t work. Try again.",
  connectCancelled: "Connecting was cancelled.",
  appleOff:
    "Apple Intelligence is turned off on this Mac. Turn it on in System Settings → Apple Intelligence & Siri.",
  appleLoading:
    "Apple is still loading the model for Apple Intelligence onto this Mac. Try again in a moment.",
  appleMissing: "The helper for Apple Intelligence (wizards-apple) is missing from this install.",
  appleOs: "Apple Intelligence needs macOS 26 or later.",
  appleDevice: "Apple Intelligence only works on a Mac with Apple silicon.",
  appleBusy: "Apple Intelligence isn’t taking more requests right now. Try again in a moment.",
  appleTooLong:
    "The text is too long for Apple Intelligence on this Mac (4,096 tokens for question and answer). Choose another model for this class under Settings → Models.",
  appleRefused: "Apple Intelligence turned the request down: Apple’s content rules don’t allow it.",
  appleLanguage: "Apple Intelligence doesn’t understand the language of this request.",
  appleFormat: "Apple Intelligence can’t answer in this format: {detail}",
  appleFailed: "Apple Intelligence: {detail}",
  appleNoFfmpeg:
    "Apple Intelligence can’t read {type}, and without ffmpeg the recording can’t be converted. Install ffmpeg or record as MP4 in the browser.",
  appleNotConverted: "Apple Intelligence couldn’t convert the recording: {detail}",
  connectorAlreadyExistsSpace: "The connector “{id}” already exists in this space.",
  connectorNotExist: "This connector doesn’t exist.",
  connectorPrivateAddress:
    "{host} is in a private network. A connector reaches such an address only on your own computer, not in the cloud.",
  connectorSignInUnknown:
    "{host} asks for a sign-in and doesn’t describe one. Choose a key in a header or no sign-in.",
  connectorAddressNotRead:
    "Neither an MCP server nor an OpenAPI description answered at {host}. Check the address: {detail}",
  connectorNoSignedInConnection:
    "{name} lists its actions only to a signed-in account. Set up a connection and sign in, then reload.",
  connectorNoRecipientField: "The action “{id}” has no field “{field}”.",
  connectorKeyRefused: "{host} didn’t accept the key. Check the header and the key.",
  connectorRegistryUnknown:
    "integrations.sh doesn’t list {domain}. Check the address, or add the service under “By address”.",
  connectorRegistryNoAnswer: "integrations.sh didn’t answer. Try again in a moment.",
  fieldMissing: "“{label}” is missing.",
  mailServerNotExist:
    "The mail server{host} doesn’t exist. Enter the IMAP server. For Gmail and Google Workspace, it’s imap.gmail.com.",
  mailServerNotResponding:
    "The mail server{host} isn’t responding. Check the IMAP server and port.",
  connectingNotWork: "Connecting didn’t work{host}: {detail}",
  connectEngentyAccountFirst:
    "Connect your engenty account first (Settings → Account). Then you can connect Google here.",
  engentyAccountNotReached: "Your engenty account can’t be reached right now. Try again later.",
  googleNoLongerAccepts: "Google no longer accepts this connection. Connect the account again.",
  googleNotConnectedThrough: "Google can’t be connected through your engenty account right now.",
  composioNoKey: "No Composio API key is entered here. Add yours in Settings → Models.",
  composioOwnKeyLocalOnly:
    "Your own Composio API key goes into engenty wizards on your computer only.",
  composioNotReached: "Composio can’t be reached right now. Try again later.",
  composioBusy: "Composio takes no more calls right now. engenty wizards tries again shortly.",
  composioKeyRefused: "Composio didn’t accept the API key. Check it in Settings → Models.",
  composioFailed: "Composio didn’t do it: {detail}",
  composioSignInNotFinished: "The sign-in at Composio didn’t finish. Sign in again.",
  composioNotAvailable: "Services from Composio can’t be connected here yet.",
  composioOnlySpaceConnection:
    "{name} comes from Composio. An admin connects it under Capabilities → Connectors first.",
  stepNeedsToolPlugin:
    "This step needs the tool “{id}”. The plugin “{plugin}” isn’t installed here.",
  stepCallsUnknownConnection:
    "This step calls the connection “{id}”, which the wizard doesn’t have.",
  stepCallNotAllowed: "The change in {service} wasn’t allowed, so this step stopped.",
  stepCallRefused: "{service} didn’t run “{action}” for this step: {reason}",
  stepCallsPerRun:
    "{service} takes only so many calls from one run, and this run has made them, so this step stopped.",
  stepCallsPerDay:
    "{service} takes only so many calls a day, and today’s are made, so this step stopped. Try again tomorrow.",
  stepCallMayHaveHappened:
    "“{action}” in {service} was interrupted and may have happened already. It wasn’t repeated, so this step stopped. Check in {service} whether it’s there.",
  clientNotSignedIn: "{name} isn’t signed in on this computer. Sign in under Settings → Models.",
  clientNotInstalled:
    "{name} isn’t installed on this computer. Install it under Settings → Models.",
  clientNoCredit: "The account {name} is signed in with has no credit or quota left.",
  clientAccountNotServed:
    "{name} no longer serves the account it is signed in with. Sign it in with another account, or choose another way under Settings → Models.",
  anthropicAccountClaudeCode:
    "The Anthropic account Claude Code is signed in with has no credit. Sign Claude Code in with your subscription under Settings → Models.",
  chatgptAccountCodexSigned:
    "The ChatGPT account Codex is signed in with has used up its quota. Try again later or choose another client.",
  builtTerminalNotAvailable:
    "The built-in terminal isn’t available on this computer. Run the command in your own terminal.",
  terminalNoLongerExists: "This terminal no longer exists.",
  imageTypeNotReadable: "Images of type {mime} can’t be read (PNG, JPEG and WebP work).",
  fileNotReadable: "“{name}” ({mime}) can’t be read.",
  creditsNotSignedIn: "This is set to run on credits, but you’re not signed in to an account.",
  accountNoLongerSigned:
    "The account is no longer signed in. Sign in again under Settings → Account.",
  modelNotUsedYet:
    "The model “{ref}” can’t be used yet. Add an API key under Settings → Models, or sign in to an account.",
  noModelForImages: "No model is set up for images.",
  noModelForVideos: "No model is set up for videos.",
  noModelForSpeech: "No model is set up for speech.",
  noOpenaiApiKey: "No OpenAI API key is set for voice conversations (Settings → Models).",
  modelNotAvailableAccount: "This model isn’t available with your account.",
  accountNoModelSet: "Your account has no model set up for this.",
  claudeCodeMakesMotion:
    "Claude Code makes motion graphics on this computer, using your subscription. Set it up as an AI subscription under Settings → Models.",
  macNeedsFfmpegTranscribe:
    "This Mac needs ffmpeg to transcribe recordings from Chrome or Firefox (WebM, Ogg). Safari and the app don’t. Install ffmpeg, e.g. with “brew install ffmpeg”.",
  fieldRequired: "Required",
  chooseAtLeast: "Choose at least {min}",
  chooseAtMost: "At most {max} – remove some",
  enterNumber: "Enter a number",
  numberAtLeast: "At least {min}",
  numberAtMost: "At most {max}",
  invalidChoice: "Invalid choice",
  timeNotOffered: "This time isn’t offered",
  notValidEmailAddress: "Not a valid email address",
  notValidUrl: "Not a valid URL",
  wizardRunOutCredits: "This wizard has run out of credits for now. Try again later.",
  providerCreditLow:
    "Your credit with the model provider isn’t enough for this (videos need a minimum balance there). Top up there and try again.",
  aiServiceBusyRight: "The AI service is busy right now. Try again in a moment.",
  stepTookTooLong: "The step took too long. Try again.",
  aiServiceNotReached: "The AI service can’t be reached right now. Try again later.",
  notAvailableNow: "That isn’t available here right now.",
  fileNotFound: "File not found",
  connectFirst: "Connect first",
  noEntriesStepWork: "There are no entries for this step to work on.",
  stepNotReturnResult: "The step didn’t return a result.",
  documentNotCreated: "The document couldn’t be created.",
  stepMissingSourcesImages: "This step is missing its sources (images or scenes).",
  noTextReadAloud: "There is no text to read aloud.",
  wizardStillErrors: "The wizard still has errors.",
  noLanguageModelSet: "No language model is set up here.",
  creditsUsedUp: "Your credits are used up.",
  chooseFile: "Choose a file.",
  pageNotReached: "The page can’t be reached.",
  unknownEntry: "Unknown entry.",
  chooseWizardFileMb: "Choose a wizard file ({PACKAGE_EXTENSION}) of 30 MB or less.",
  recordingMbMost: "The recording can be 10 MB at most.",
  onlyFinishedResultsShared: "Only finished results can be shared.",
  gradientFailed: "Couldn’t make a gradient from that. Try describing it differently.",
  onlyOneSpaceAllowed: "Only one space is allowed here.",
  spaceChoiceNotHere: "This space can’t be set that way: only a space in the organization can.",
  mostSpaces: {
    one: "You can have at most {count} space here.",
    other: "You can have at most {count} spaces here.",
  },
  twoEntriesSameKey: "Two entries have the same key.",
  pageSlugInvalid: "A page address holds lower-case letters a–z, digits and hyphens.",
  pageSlugTaken: "Another space of your organization has this address.",
  pageSlugReserved: "This address belongs to the client portal. Choose a different one.",
  pageTaken: "The page is already at “{space}”.",
  notDeleteLastSpace: "You can’t delete the last space.",
  connectorGone: "There is no connector “{id}” in this space.",
  connectorNoAction: "{name} has no action “{id}”.",
  tooManyConnections: "This space has as many connections as it can hold.",
  connectionEachPersonSignsIn: "Each person signs in to this connection themselves.",
  connectionNoMailbox: "This connection has no mailbox that a run can wait on.",
  connectionSignsInAsSpace: "This connection signs in as the space. Its admins sign it in.",
  connectionNotForYou: "This connection is not open to you.",
  personSignInNotInPlan:
    "The {plan} plan doesn’t include each person signing in. A connection signs in as the space.",
  personSignInNotInOrganizationPlan:
    "Your organization’s plan doesn’t include each person signing in. A connection signs in as the space.",
  pluginConnectionSignsInAsSpace: "A plugin uses this connection. It signs in as the space.",
  connectorSignsIn: "{name} is connected by signing in, not with keys.",
  connectorTakesKeys: "{name} takes keys, not a sign-in.",
  notFound: "This doesn’t exist or was deleted.",
  categoryNeedsName: "A category needs a name.",
  unknownCategoryType: "Unknown type “{type}”.",
  spaceMostCategories: {
    one: "A space can have at most {count} category.",
    other: "A space can have at most {count} categories.",
  },
  categoryAlreadyExists: "The category “{name}” already exists.",
  onlyChoiceCategoriesValues: "Only choice categories have values.",
  onlyValuesOneCategory: "Only values of one category can be merged.",
  templateNeedsNewerVersion:
    "This template needs a newer version of engenty wizards. Update engenty wizards first.",
  chatNotExist: "This chat doesn’t exist.",
  unknownRunner: "There’s no runner “{unknown}” here.",
  leastOneRunnerStay: "At least one runner has to stay on.",
  linkOpenRunnerTurned: "The link has to open a runner that’s turned on.",
  jobNotExistAlready: "This job doesn’t exist or has already finished.",
  accountAlreadySpace: "This account already has a space here.",
  accountAlreadySpaces: {
    one: "This account already has {count} space here.",
    other: "This account already has {count} spaces here.",
  },
  roomMostPublishedWizards: {
    one: "There’s room for at most {count} published wizard here.",
    other: "There’s room for at most {count} published wizards here.",
  },
  spaceIdAlreadyExists:
    "A space with this ID already exists here and didn’t come from your computer.",
  wizardIdAlreadyBelongs: "A wizard with this ID already belongs to another space here.",
  idAlreadyUse: "This ID is already in use here.",
  wizardNotSpace: "This wizard isn’t in the space.",
  invalidColumns: "Invalid columns.",
  spaceMostTables: {
    one: "A space can have at most {count} table.",
    other: "A space can have at most {count} tables.",
  },
  tableBelongsOneWizard:
    "This table belongs to one of the wizard’s lists. Its columns come from the wizard.",
  entryAlreadyExists: "This entry already exists.",
  tableMostRows: {
    one: "A table can have at most {count} row.",
    other: "A table can have at most {count} rows.",
  },
  spaceMostPages: {
    one: "A space can have at most {count} page.",
    other: "A space can have at most {count} pages.",
  },
  pageNotSubpages: "This page can’t have subpages.",
  pageNotOwnSubpage: "A page can’t be its own subpage.",
  pageNeedsTitle: "A page needs a title.",
  unknownSpace: "There’s no space “{space}”.",
  noParentPage: "There’s no page with the key “{parent}” to put this page under.",
  onlyOrganizationAdmins:
    "Only organization admins can do that. As a member, you can edit the wizards that already exist.",
  // A member and the rule of the space „Mitglieder dürfen ins Studio“ (docs/plans/capabilities.md).
  studioClosedToMembers:
    "This space’s studio is open to its admins only. An admin can let members in, in the space’s info.",
  onlyAdminsPublish:
    "Only the space’s admins publish a wizard or share it outside the space. Ask one of them.",
  forbidden:
    "You don’t have permission to {verb} this {what} ({id}). An admin of the space can change that.",
  // The result page of a guest: a step that read a connection the space keeps for its members.
  resultKeptInSpace: "This part of the result stays with the team that made the wizard.",
  rwxDocument: "document",
  rwxTable: "table",
  rwxPage: "page",
  rwxConnection: "connection",
  rwxMail: "email",
  rwxHost: "host",
  rwxSandbox: "sandbox",
  clientsInCloud: "Clients are invited in the cloud, where they have accounts of their own.",
  rwxWizard: "wizard",
  rwxSkill: "skill",
  rwxSetup: "space setup",
  rwxMount: "folder in Dateien",
  rwxData: "wizard’s data",
  rwxRead: "read",
  rwxWrite: "change",
  rwxRun: "run",
  spaceEditedLocally: "You edit this space in engenty wizards on your computer, not here.",
  wizardsRunOncePublished:
    "Wizards run here once you publish them in engenty wizards on your computer. You build and edit them there.",
  logoImagePngSvg: "A logo is an image (PNG, SVG, JPEG, WebP).",
  patternImageSvgPng: "A pattern is an image (SVG, PNG, JPEG, WebP).",
  filesGoHere:
    "Images, videos, audio, PDFs, fonts, Lottie and 3D models go here. Texts to look things up in go under knowledge.",
  addressNotReached: "The address can’t be reached.",
  addressResponded: "The address responded with {status}.",
  addressLeadsWebPage: "The address leads to a web page, not an image.",
  addressFileTooLarge: "The file is too large.",
  onlyDocumentsIndex: "Only documents are in the index.",
  emptyTooLargeDocument: "“{name}” is empty or too large for a document.",
  spaceMostDocuments: {
    one: "A space can have at most {count} document.",
    other: "A space can have at most {count} documents.",
  },
  accountSignedOut: "The account is signed out. Sign in again.",
  spaceOfOtherOrganization:
    "This space belongs to {organization}. Switch to {organization} to keep it the same as in the cloud again.",
  syncChangesWaiting: "Changes made here haven’t arrived in the cloud yet.",
  switchChangesWaiting:
    "Changes in {spaces} haven’t arrived in the cloud yet. If you switch now, they stay on this computer and arrive when you switch back.",
  cloudNotReachedRight: "The cloud can’t be reached right now.",
  syncUpdateHere:
    "The cloud runs a newer version than this computer. Update engenty wizards, then your changes arrive in the cloud again.",
  syncUpdateCloud:
    "This computer runs a newer version than the cloud. Your changes arrive there once the cloud is updated.",
  syncSpaceNotInCloud: "This space isn’t in the cloud.",
  syncOtherSpace: "In the cloud this belongs to another space.",
  syncChangeRefused: "The cloud doesn’t take this change: {detail}",
  syncFileMissing: "A file of this change hasn’t arrived in the cloud yet. It’s sent again.",
  publishWizardFirst: "Publish the wizard first.",
  wizardJsonUnreadable: "This isn’t a wizard file: its wizard.json can’t be read.",
  wizardFileComesNewer:
    "This wizard file comes from a newer version, or it’s damaged. Update engenty wizards or export the wizard again.",
  fileOver5Mb: "{name} is larger than 5 MB.",
  wizardFileTooLarge:
    "The wizard file is too large: a workspace holds at most 200 files and 25 MB.",
  wizardFileNotOpened:
    "The wizard file can’t be opened. Export the wizard again and try once more.",
  wizardJsonMissing: "This isn’t a wizard file: wizard.json is missing.",
  notValidFilePath: "“{name}” isn’t a valid file path.",
  workspaceWizardFileLarger: "The workspace in the wizard file is larger than 25 MB.",
  unknownTemplate: "There’s no template “{starterId}”.",
  wizardChangedMeantime: "The wizard was changed in the meantime.",
  itemChangedMeantime: "This was changed elsewhere in the meantime.",
  valueNotExist: "This value doesn’t exist.",
  nothingFiledUnderValue: "Nothing is filed under this value yet.",
  motionNotRenderedNeeds:
    "The video couldn’t be rendered. It needs ffmpeg and a timeline in the widget.",
  signInRefused:
    "The sign-in was refused{host}. Are the address and (app) password right? Gmail and Google Workspace need an app password and IMAP turned on.{answer}",
  serverSaid: " The server said: {answer}",
  viaAccountFailed: "Connecting through your engenty account didn’t work ({code}).",
  pluginInvalidInput: "“{id}” got invalid input: {path} – {problem}",
  motionClientStopped:
    "{name} stopped working on the video: {detail}. The work is saved. A new try carries on from there.",
  motionWorkSaved: "{problem} The work is saved. A new try carries on from there.",
  motionRenderFailed: "The video couldn’t be rendered: {detail}",
  commandNotStarted: "The command couldn’t start: {detail}",
  providerKeyMissing: "{provider} is chosen for {makes}, but no API key is set.",
  noModelFor: "No model is set up for {makes}.",
  contentBlocked: "This wasn’t made: the request goes against the content rules.",
  contentCheckFailed: "Nothing was made, because the content check couldn’t run: {detail}",
  chatNoWay:
    "The chat has nothing to run on yet. Pick a subscription, a key or the credits under Settings › Models › Agent chat.",
  noApiKeyFor: "No API key is set for {provider}.",
  freeTier:
    "Your AI Gateway key is on Vercel’s free tier, which doesn’t include {model}. Top up at Vercel ({url}) or choose another model under Settings → Models.",
  thisModel: "this model",
  quoted: "“{text}”",
  viewErrors: "The view has errors: {detail}",
  blockedSteps: "{steps}: {problem}",
  joined: "{first} {second}",
  stepFailed: "This step failed: {detail}",
  answersMissing: "Answers are missing or don’t fit: {answers}",
  fieldError: "{field} – {message}",
  templateNeedsPlugins: {
    one: "This template needs the plugin {plugins}: included with Pro on engenty.ai.",
    other: "This template needs the plugins {plugins}: included with Pro on engenty.ai.",
  },
  pageMostChars: {
    one: "A page can have at most {count} character.",
    other: "A page can have at most {count} characters.",
  },
  chooseFileUpTo: "Choose a file of {mb} MB or less.",
  fontSourceNoFont: "{family} needs a font file of the space: choose a .woff2 from the assets.",
  roomMostFiles: {
    one: "There’s room for at most {count} file here.",
    other: "There’s room for at most {count} files here.",
  },
  makesText: "text",
  makesImages: "images",
  makesVideos: "videos",
  makesSpeech: "speech",
  makesVoiceNotes: "voice notes",
  makesDecisions: "decisions",
  makesSearch: "search",
  tierLeavesOutMaker:
    "{tier}, your organization’s tier, leaves out {maker}. Pick another maker in the Inspector.",
  tierOffersNo: "{tier}, your organization’s tier, offers no model for {what}.",
  tierOffersNoWhy: "{tier}, your organization’s tier, offers no model for {what} ({why}).",
  tierWhyUnbound: "none is bound yet",
  tierWhyRegion: "no route in the tier’s regions",
  tierWhyRetention: "{model} keeps data on every route",
  tierWhyTraining: "{model} may train on what it gets",
  tierRefused: "Didn’t run: {problem} Change the step, or ask an admin.",
  tierNoSearch:
    "{tier}, your organization’s tier, allows no web search. This step runs without it.",
  notInPolicy:
    "Didn’t run: your organization’s admins haven’t approved {what} for wizards. Pick an approved model in the Inspector, or ask an admin.",
  masked: {
    one: "{count} personal detail masked and put back in the answer: {kinds}",
    other: "{count} personal details masked and put back in the answer: {kinds}",
  },
  maskedPerson: { one: "{count} name", other: "{count} names" },
  maskedEmail: { one: "{count} e-mail address", other: "{count} e-mail addresses" },
  maskedPhone: { one: "{count} phone number", other: "{count} phone numbers" },
  maskedIban: { one: "{count} IBAN", other: "{count} IBANs" },
  maskedId: { one: "{count} ID number", other: "{count} ID numbers" },
  maskedAddress: { one: "{count} address", other: "{count} addresses" },
  maskedContract: { one: "{count} contract number", other: "{count} contract numbers" },
  maskedTerm: { one: "{count} term of your own", other: "{count} terms of your own" },
  maskedOther: { one: "{count} other detail", other: "{count} other details" },
  unwatchedNeedsChoice:
    "This wizard can’t start on its own yet. An admin chooses which connection it uses for {service}, in the wizard’s settings.",
} as const satisfies Record<string, Line>;
export type RunNoteCode = keyof typeof NOTES_EN;

const NOTES_DE: Partial<Record<RunNoteCode, Line>> = {
  entry: "Eintrag {n} von {total}",
  deciding: "Entscheidet, wie es weitergeht …",
  choosingFields: "Wählt die passenden Fragen …",
  batchDone: "{done} von {total} fertig",
  editing: "Bearbeitet {n} von {total}",
  filming: "Dreht {n} von {total}",
  clipsRendering: {
    one: "{count} Clip wird gerendert – das dauert einige Minuten.",
    other: "{count} Clips werden gerendert – das dauert einige Minuten.",
  },
  videoRendering: "Das Video wird gerendert – das dauert meist 1–3 Minuten.",
  photo: "Sieht sich Foto {n} von {total} an",
  found: "{label}: {name}",
  listen: "Hört „{label}“ an …",
  listenFailed: "„{label}“ konnte nicht verschriftlicht werden.",
  motionCutting: "Das Video wird gerendert – das dauert etwa eine Minute.",
  motionProgress: "{pct} % gerendert",
  motionError: "Das Video meldet: {detail}",
  widgetError: "Das Widget meldet einen Fehler: {detail}",
  reads: "Liest {name}",
  readsMany: { one: "Liest {count} Dokument", other: "Liest {count} Dokumente" },
  opens: "Öffnet {name}",
  clicks: "Klickt im Browser",
  clicksOn: "Klickt auf „{name}“",
  types: "Tippt im Browser",
  typesText: "Tippt „{text}“",
  selects: "Wählt „{option}“",
  scrolls: "Scrollt",
  presses: "Drückt {key}",
  goesBack: "Geht eine Seite zurück",
  waitsForPage: "Wartet auf die Seite",
  fastLoop: "Erledigt im Browser: {goal}",
  personDrives: "Du steuerst den Browser – der Wizard wartet",
  agentDrives: "Der Wizard macht im Browser weiter",
  looksAtPage: "Sieht sich die Seite an",
  waitsForSignIn: "Wartet auf deine Anmeldung bei {name}",
  downloads: "Lädt {name} herunter",
  attaches: "Hängt {name} an",
  runs: "Führt aus: {command}",
  noSandbox: "Arbeitet ohne Sandbox – dieser Lauf kann keinen Code ausführen",
  noDurable:
    "Dieser Schritt beginnt nach einer Unterbrechung neu: sein Modell kann nicht dort weitermachen",
  turnWentOn: "Nach einer Unterbrechung weitergemacht",
  loadsModel: "Lädt das Modell",
  modelReads: "Das Modell liest, was der Schritt enthält",
  turnAsked: "Fragt dich: {question}",
  turnAnswered: "Macht mit deiner Antwort weiter",
  grant: "Dieser Lauf darf: {what}",
  grantReads: "in {name} lesen",
  grantWrites: "in {name} schreiben",
  grantSends: "über {name} senden",
  grantDeletes: "in {name} löschen",
  grantCalls: "in {name} {actions} aufrufen",
  grantSearchesWeb: "im Web suchen",
  grantReadsWeb: "Webseiten lesen",
  grantBrowser: "den Browser nutzen",
  grantRunsCode: "Code ausführen",
  grantDrawsImages: "Bilder zeichnen",
  grantCallsApis: "APIs im Web aufrufen",
  grantCallsHosts: "{hosts} aufrufen",
  grantWritesPages: "Seiten schreiben",
  grantPlugin: "das Plugin {name} nutzen",
  runsProgram: "Arbeitet die Daten in einem Zug durch",
  runsTool: "Führt {name} aus",
  asksAgent: "Fragt {name}",
  python: "Führt Python aus",
  drawing: "Zeichnet ein Bild",
  writesPage: "Schreibt die Seite „{title}“",
  searchesDocuments: "Sucht in den Dokumenten: {query}",
  searchesKnowledge: "Sucht in Wissen: {query} – {relevant} von {candidates} passen",
  listsKnowledge: "Listet Wissen",
  readsSkill: "Liest den Skill {name}",
  searchesMail: "Durchsucht {label}",
  savesReceipts: {
    one: "Speichert {count} Beleg aus {label}",
    other: "Speichert {count} Belege aus {label}",
  },
  remembers: "Merkt sich {title}",
  files: { one: "Legt {count} Datei ab", other: "Legt {count} Dateien ab" },
  motionSetup: "Richtet den Arbeitsordner für das Video ein",
  motionClient: "{client} arbeitet am Video – das dauert meist 10–40 Minuten.",
  motionTask: "Am Video: {task}",
  motionLooks: "Sieht sich Bilder des Videos an",
  motionFix: "Das Video ließ sich nicht rendern – Claude Code bessert nach",
  motionResume: "Macht dort weiter, wo das Video stehen geblieben ist",
  wizardUnavailable: "Dieser Wizard ist gerade nicht verfügbar.",
  translationFailed:
    "Dieser Wizard lässt sich gerade nicht übersetzen. Du siehst ihn so, wie er geschrieben wurde.",
  translationOff: "Diesen Wizard gibt es nur so, wie er geschrieben wurde.",
  translationPlaceholder:
    "Die Übersetzung von „{text}“ braucht jeden Platzhalter in geschweiften Klammern, den das Original hat.",
  wizardLimit: "Für heute ist das Limit dieses Wizards erreicht. Versuch es morgen wieder.",
  guestBudget: "Für heute ist das Limit dieser Seite erreicht. Versuch es morgen wieder.",
  wizardPaused: "Dieser Wizard ist gerade pausiert. Versuch es später wieder.",
  confirmHuman: "Bestätige kurz, dass du ein Mensch bist.",
  tooManyRuns: "Du hast gerade viele Läufe gestartet. Versuch es in einer Stunde wieder.",
  clientRefused: "Diese App darf hier keine Läufe starten.",
  clientLimit: "Diese App hat gerade viele Läufe gestartet. Versuch es später wieder.",
  runOver: "Der Lauf ist beendet.",
  runSleeps: "Der Lauf wartet. Er geht von selbst weiter.",
  stepRetries:
    "Dieser Schritt hat gerade nicht geklappt. Er versucht es in etwa {minutes} Min. von selbst noch einmal.",
  stepWaitsCredits:
    "Das Guthaben dieses Wizards ist aufgebraucht. Er macht von selbst weiter, sobald wieder Guthaben da ist.",
  stepWaitsSignIn:
    "{service} braucht eine neue Anmeldung. Danach macht dieser Schritt von selbst weiter.",
  stepWaitsConnect:
    "{service} ist noch nicht verbunden. Sobald das passiert, macht dieser Schritt von selbst weiter.",
  stepWaitsAdminSignIn:
    "{service} braucht eine neue Anmeldung durch einen Admin des Space. Danach macht dieser Schritt von selbst weiter.",
  stepFailedGoesOn:
    "Dieser Schritt hat nicht geklappt, darum macht der Wizard mit „{step}“ weiter.",
  signalKeyEmpty: "Dieser Schritt wartet auf ein Ereignis, aber „{key}“ ist leer.",
  signalCame: "Ereignis angekommen.",
  signalTimedOut: "Frist abgelaufen.",
  stepTimedOut: "Die Zeit für eine Antwort ist abgelaufen, und der Wizard ging weiter.",
  runWaitsAnswerUntil: "wartet auf eine Antwort, höchstens bis {until}",
  answerTooLate: "Die Zeit für eine Antwort ist abgelaufen, und der Wizard ist weitergegangen.",
  reminderSent: "Erinnerung gesendet.",
  waitsOff: "Dieser Wizard hat einen Warten-Schritt, und die sind hier noch nicht eingeschaltet.",
  codeStepsOff: "Dieser Wizard führt eigenen Code aus, und das ist hier noch nicht eingeschaltet.",
  oldFormatOff:
    "Dieser Wizard ist im Format vor den Schritt-Dateien, und das wird hier nicht geladen.",
  oldFormatWrite:
    "Ein Wizard besteht aus Schritt-Dateien (Version 0.3.0): seine Definition mit einem Eintrag „kernel“, und eine steps/<id>.ts je Schritt.",
  kernelSample: "Beispiel",
  kernelSampleText: "*Beispiel.* Nach einem Testlauf steht hier, was dieser Schritt erstellt.",
  pluginsMissing: "Dieser Wizard braucht {plugins}, und das ist hier nicht installiert.",
  connectorsCantConnect: {
    one: "{connectors} lässt sich hier noch nicht verbinden.",
    other: "{connectors} lassen sich hier noch nicht verbinden.",
  },
  connectorNeedsSettings: "Um {connector} zu verbinden, braucht engenty wizards hier {settings}.",
  connectorNotInSpace: "Diesem Space fehlt der Connector „{connector}“.",
  connectorsInstead: {
    one: "Stattdessen lässt sich {connectors} verbinden.",
    other: "Stattdessen lassen sich {connectors} verbinden.",
  },
  codeMissing: "Der Code „{entry}“ fehlt in den Dateien des Wizards.",
  codeFailed: "Der Code ist mit einem Fehler stehen geblieben: {detail}",
  codeOutputUnfit: "Der Code hat etwas anderes zurückgegeben, als dieser Schritt angibt: {detail}",
  wizardToolMissing: "Das Werkzeug „{name}“ fehlt in den Dateien des Wizards.",
  wizardToolBroken: "Das Werkzeug „{name}“ lässt sich nicht nutzen: {detail}",
  wizardToolNoSandbox:
    "Das Werkzeug „{name}“ läuft in einer Sandbox, und dieser Lauf hat hier keine.",
  wizardAgentMissing: "Der Agent „{name}“ fehlt in den Dateien des Wizards.",
  wizardAgentBroken: "Der Agent „{name}“ lässt sich nicht nutzen: {detail}",
  agentNeedsChanged:
    "Was der Wizard für den Agenten „{name}“ angibt, passt nicht zu seiner Datei. Speicher den Wizard noch einmal.",
  waitDateUnreadable: "„{date}“ ist kein Datum, auf das dieser Schritt warten kann.",
  runStarted: "Lauf gestartet",
  runStartedBy: "Lauf gestartet von {name}",
  runWaitsUntil: "wartet bis {until}",
  runWaitsSignal: "wartet auf ein Ereignis",
  runWaitsSignalUntil: "wartet auf ein Ereignis, höchstens bis {until}",
  runWaitOver: "Die Wartezeit ist vorbei",
  runWokenBy: "{name} hat „Jetzt weitermachen“ gewählt",
  runStoppedBy: "{name} hat den Lauf gestoppt",
  stepAnsweredBy: "{name} hat „{step}“ beantwortet",
  stepApprovedBy: "{name} hat „{step}“ freigegeben",
  stepDeclinedBy: "{name} hat „{step}“ abgelehnt",
  answeredAlready: "{name} hat das schon beantwortet.",
  notAnApproval: "Bei dieser Prüfung gibt es nichts abzulehnen.",
  notYourStep: "Diesen Schritt beantwortet jemand anderes.",
  teamNobodyNamed:
    "Leg zuerst im Teilen-Dialog unter „Beantwortet von“ fest, wer die Team-Schritte beantwortet.",
  runWithdrawn: "Von der Person zurückgezogen, die den Lauf gestartet hat",
  runResumed: "Nach einer Unterbrechung weitergemacht",
  effectMailMayBeSent:
    "Mail an {to} wurde vielleicht schon gesendet. Der Schritt sendet sie nicht noch einmal. Schau im Postausgang nach, ob sie dort liegt.",
  effectMayHaveHappened:
    "„{what}“ ist vielleicht schon passiert. Der Schritt macht es nicht noch einmal. Schau im Dienst nach, ob es dort angekommen ist.",
  runMovedOn:
    "Der Lauf ist schon weitergegangen und wartet nicht mehr. Schau nach, wo er jetzt steht.",
  runBusy: "Der Wizard arbeitet gerade.",
  pageOutdated: "Diese Seite ist nicht mehr aktuell.",
  noStepBefore: "Kein vorheriger Schritt.",
  checkFields: "Prüf die markierten Felder.",
  talkOff: "Live-Gespräche sind für diesen Wizard nicht eingeschaltet.",
  talkKeyRefused: "Das Gespräch ließ sich nicht starten: Der OpenAI-API-Key wurde abgelehnt.",
  talkFailed: "Das Gespräch ließ sich nicht starten ({status}).",
  talkNoSecret: "Das Gespräch ließ sich nicht starten: Es kam kein Zugang zurück.",
  tryLater: "Versuch es später noch einmal.",
  recordingTooLarge: "Die Aufnahme darf höchstens 10 MB groß sein.",
  fileTooLarge: "Wähl eine Datei bis {mb} MB.",
  uploadNotPicture: "Diese Datei ist kein lesbares Bild. Wähl ein PNG, JPEG, WebP oder GIF.",
  uploadPictureTooLarge: "Dieses Bild ist zu groß. Wähl eins mit höchstens {mp} Megapixeln.",
  uploadNotItsType:
    "In dieser Datei steckt etwas anderes, als ihr Typ sagt. Wähl die Datei noch einmal.",
  uploadSvgNotUsable: "Dieses SVG geht nicht. Speicher es neu als einfaches SVG oder wähl ein PNG.",
  askClosed: "Diese Frage ist nicht mehr offen.",
  toolCallIdRepeated:
    "Der Server dieses Modells wiederholt seine Tool-Call-IDs, deshalb verliert dieser Schritt den Überblick über das, was er getan hat. Nimm ein anderes Modell oder schalte „Übersteht Unterbrechungen“ aus.",
  noBrowser: "Der Wizard hat gerade keinen Browser offen.",
  notWaiting: "Der Wizard wartet gerade nicht auf dich.",
  pageActFailed: "Das hat auf der Seite nicht geklappt.",
  linkGone: "Dieser Link ist abgelaufen oder wurde zurückgezogen.",
  connected: "Verbunden. Du kannst dieses Fenster schließen.",
  connectFailed: "Verbinden hat nicht geklappt. Versuch es noch einmal.",
  connectCancelled: "Verbinden wurde abgebrochen.",
  appleOff:
    "Apple Intelligence ist auf diesem Mac ausgeschaltet. Schalte es unter Systemeinstellungen → Apple Intelligence & Siri ein.",
  appleLoading:
    "Apple lädt das Modell für Apple Intelligence noch auf diesen Mac. Versuch es gleich noch einmal.",
  appleMissing: "Der Helfer für Apple Intelligence (wizards-apple) fehlt in dieser Installation.",
  appleOs: "Apple Intelligence braucht macOS 26 oder neuer.",
  appleDevice: "Apple Intelligence gibt es nur auf einem Mac mit Apple Silicon.",
  appleBusy:
    "Apple Intelligence nimmt gerade keine weiteren Anfragen an. Versuch es gleich noch einmal.",
  appleTooLong:
    "Der Text ist zu lang für Apple Intelligence auf diesem Mac (4.096 Tokens für Frage und Antwort). Wähle unter Einstellungen → Modelle ein anderes Modell für diese Klasse.",
  appleRefused:
    "Apple Intelligence hat die Anfrage abgelehnt: Apples Inhaltsregeln lassen sie nicht zu.",
  appleLanguage: "Apple Intelligence versteht die Sprache dieser Anfrage nicht.",
  appleFormat: "Apple Intelligence kann dieses Antwortformat nicht liefern: {detail}",
  appleFailed: "Apple Intelligence: {detail}",
  appleNoFfmpeg:
    "Apple Intelligence liest {type} nicht, und ohne ffmpeg lässt sich die Aufnahme nicht umwandeln. Installiere ffmpeg oder nimm im Browser als MP4 auf.",
  appleNotConverted: "Apple Intelligence konnte die Aufnahme nicht umwandeln: {detail}",
  connectorAlreadyExistsSpace: "Den Connector „{id}“ gibt es in diesem Space schon.",
  connectorNotExist: "Diesen Connector gibt es nicht.",
  connectorPrivateAddress:
    "{host} liegt in einem privaten Netz. Ein Connector erreicht so eine Adresse nur auf deinem eigenen Computer, nicht in der Cloud.",
  connectorSignInUnknown:
    "{host} verlangt eine Anmeldung und beschreibt keine. Wähl einen Key im Header oder keine Anmeldung.",
  connectorAddressNotRead:
    "Unter {host} hat weder ein MCP-Server noch eine OpenAPI-Beschreibung geantwortet. Prüf die Adresse: {detail}",
  connectorNoSignedInConnection:
    "{name} nennt seine Aktionen nur einem angemeldeten Konto. Richte eine Verbindung ein und melde dich an, dann lade neu.",
  connectorNoRecipientField: "Die Aktion „{id}“ hat kein Feld „{field}“.",
  connectorKeyRefused: "{host} hat den Key nicht angenommen. Prüf den Header und den Key.",
  connectorRegistryUnknown:
    "integrations.sh führt {domain} nicht. Prüf die Adresse oder füg den Dienst unter „Per Adresse“ hinzu.",
  connectorRegistryNoAnswer:
    "integrations.sh hat nicht geantwortet. Versuch es gleich noch einmal.",
  fieldMissing: "„{label}“ fehlt.",
  mailServerNotExist:
    "Den Mail-Server{host} gibt es nicht. Trag den IMAP-Server ein, bei Gmail und Google Workspace imap.gmail.com.",
  mailServerNotResponding: "Der Mail-Server{host} antwortet nicht. Prüf IMAP-Server und Port.",
  connectingNotWork: "Verbinden hat nicht geklappt{host}: {detail}",
  connectEngentyAccountFirst:
    "Verbinde zuerst dein engenty-Konto (Einstellungen → Konto). Dann kannst du Google hier verbinden.",
  engentyAccountNotReached:
    "Dein engenty-Konto ist gerade nicht erreichbar. Versuch es später noch einmal.",
  googleNoLongerAccepts: "Google nimmt diese Verbindung nicht mehr an. Verbinde das Konto neu.",
  googleNotConnectedThrough: "Google lässt sich über dein engenty-Konto gerade nicht verbinden.",
  composioNoKey:
    "Hier ist kein Composio-API-Key eingetragen. Trag deinen unter Einstellungen → Modelle ein.",
  composioOwnKeyLocalOnly:
    "Deinen eigenen Composio-API-Key trägst du nur in engenty wizards auf deinem Computer ein.",
  composioNotReached: "Composio ist gerade nicht erreichbar. Versuch es später noch einmal.",
  composioBusy:
    "Composio nimmt gerade keine Aufrufe mehr an. engenty wizards versucht es gleich noch einmal.",
  composioKeyRefused:
    "Composio hat den API-Key nicht angenommen. Prüf ihn unter Einstellungen → Modelle.",
  composioFailed: "Composio hat es nicht ausgeführt: {detail}",
  composioSignInNotFinished:
    "Die Anmeldung bei Composio ist nicht fertig geworden. Melde dich noch einmal an.",
  composioNotAvailable: "Dienste von Composio lassen sich hier noch nicht verbinden.",
  composioOnlySpaceConnection:
    "{name} kommt von Composio. Ein Admin verbindet es zuerst unter Fähigkeiten → Connectors.",
  stepNeedsToolPlugin:
    "Dieser Schritt braucht das Werkzeug „{id}“. Das Plugin „{plugin}“ ist hier nicht installiert.",
  stepCallsUnknownConnection:
    "Dieser Schritt ruft die Verbindung „{id}“ auf, die der Wizard nicht hat.",
  stepCallNotAllowed:
    "Die Änderung in {service} wurde nicht erlaubt, darum hat dieser Schritt aufgehört.",
  stepCallRefused: "{service} hat „{action}“ für diesen Schritt nicht ausgeführt: {reason}",
  stepCallsPerRun:
    "{service} nimmt aus einem Lauf nur eine bestimmte Zahl von Aufrufen an, und dieser Lauf hat sie gemacht. Darum hat dieser Schritt aufgehört.",
  stepCallsPerDay:
    "{service} nimmt am Tag nur eine bestimmte Zahl von Aufrufen an, und die für heute sind gemacht. Darum hat dieser Schritt aufgehört. Versuch es morgen wieder.",
  stepCallMayHaveHappened:
    "„{action}“ in {service} wurde unterbrochen und ist vielleicht schon passiert. Es wurde nicht wiederholt, darum hat dieser Schritt aufgehört. Schau in {service} nach, ob es da ist.",
  clientNotSignedIn:
    "{name} ist auf diesem Computer nicht angemeldet. Melde dich unter Einstellungen → Modelle an.",
  clientNotInstalled:
    "{name} ist auf diesem Computer nicht installiert. Installiere es unter Einstellungen → Modelle.",
  clientNoCredit:
    "Das Konto, mit dem {name} angemeldet ist, hat kein Guthaben oder Kontingent mehr.",
  clientAccountNotServed:
    "{name} bedient das Konto, mit dem es angemeldet ist, nicht mehr. Melde es mit einem anderen Konto an oder wähle unter Einstellungen → Modelle einen anderen Weg.",
  anthropicAccountClaudeCode:
    "Das Anthropic-Konto, mit dem Claude Code angemeldet ist, hat kein Guthaben. Melde Claude Code unter Einstellungen → Modelle mit deinem Abo an.",
  chatgptAccountCodexSigned:
    "Das Kontingent des ChatGPT-Kontos, mit dem Codex angemeldet ist, ist aufgebraucht. Versuch es später noch einmal oder wähle einen anderen Client.",
  builtTerminalNotAvailable:
    "Das eingebaute Terminal ist auf diesem Computer nicht verfügbar. Führe den Befehl in deinem eigenen Terminal aus.",
  terminalNoLongerExists: "Dieses Terminal gibt es nicht mehr.",
  imageTypeNotReadable: "Bilder vom Typ {mime} lassen sich nicht lesen (PNG, JPEG und WebP gehen).",
  fileNotReadable: "„{name}“ ({mime}) lässt sich nicht lesen.",
  creditsNotSignedIn: "Dafür sind Credits gewählt, aber du bist mit keinem Konto angemeldet.",
  accountNoLongerSigned:
    "Das Konto ist nicht mehr angemeldet. Melde dich unter Einstellungen → Konto neu an.",
  modelNotUsedYet:
    "Das Modell „{ref}“ lässt sich noch nicht nutzen. Hinterleg unter Einstellungen → Modelle einen API-Key oder melde dich mit einem Konto an.",
  noModelForImages: "Für Bilder ist kein Modell eingerichtet.",
  noModelForVideos: "Für Videos ist kein Modell eingerichtet.",
  noModelForSpeech: "Für Sprachausgabe ist kein Modell eingerichtet.",
  noOpenaiApiKey:
    "Für Sprachgespräche ist kein OpenAI-API-Key hinterlegt (Einstellungen → Modelle).",
  modelNotAvailableAccount: "Dieses Modell gibt es mit deinem Konto nicht.",
  accountNoModelSet: "Dafür ist bei deinem Konto kein Modell eingerichtet.",
  claudeCodeMakesMotion:
    "Motion-Grafik macht Claude Code auf diesem Computer mit deinem Abo. Richte es unter Einstellungen → Modelle als KI-Abo ein.",
  macNeedsFfmpegTranscribe:
    "Aufnahmen aus Chrome oder Firefox (WebM, Ogg) schreibt dieser Mac erst mit ffmpeg auf. Safari und die App brauchen es nicht. Installiere ffmpeg, z. B. mit „brew install ffmpeg“.",
  fieldRequired: "Pflichtfeld",
  chooseAtLeast: "Wähl mindestens {min} aus",
  chooseAtMost: "Höchstens {max} – entferne einige",
  enterNumber: "Gib eine Zahl ein",
  numberAtLeast: "Mindestens {min}",
  numberAtMost: "Höchstens {max}",
  invalidChoice: "Ungültige Auswahl",
  timeNotOffered: "Dieser Termin wird nicht angeboten",
  notValidEmailAddress: "Keine gültige E-Mail-Adresse",
  notValidUrl: "Keine gültige URL",
  wizardRunOutCredits:
    "Dieser Wizard hat gerade kein Guthaben mehr. Versuch es später noch einmal.",
  providerCreditLow:
    "Das Guthaben beim Modellanbieter reicht dafür nicht aus (Videos brauchen dort ein Mindestguthaben). Lade dort auf und versuch es noch einmal.",
  aiServiceBusyRight: "Der KI-Dienst ist gerade ausgelastet. Versuch es gleich noch einmal.",
  stepTookTooLong: "Der Schritt hat zu lange gedauert. Versuch es noch einmal.",
  aiServiceNotReached: "Der KI-Dienst ist gerade nicht erreichbar. Versuch es später noch einmal.",
  notAvailableNow: "Das ist hier gerade nicht verfügbar.",
  fileNotFound: "Datei nicht gefunden",
  connectFirst: "Verbinde zuerst",
  noEntriesStepWork: "Es gibt keine Einträge, für die dieser Schritt arbeiten könnte.",
  stepNotReturnResult: "Der Schritt hat kein Ergebnis geliefert.",
  documentNotCreated: "Das Dokument konnte nicht erstellt werden.",
  stepMissingSourcesImages: "Für diesen Schritt fehlen die Vorlagen (Bilder oder Szenen).",
  noTextReadAloud: "Es gibt keinen Text zum Vorlesen.",
  wizardStillErrors: "Der Wizard hat noch Fehler.",
  noLanguageModelSet: "Hier ist kein Sprachmodell eingerichtet.",
  creditsUsedUp: "Dein Guthaben ist aufgebraucht.",
  chooseFile: "Wähl eine Datei.",
  pageNotReached: "Die Seite ist nicht erreichbar.",
  unknownEntry: "Unbekannter Eintrag.",
  chooseWizardFileMb: "Wähl eine Wizard-Datei ({PACKAGE_EXTENSION}) bis 30 MB.",
  recordingMbMost: "Die Aufnahme darf höchstens 10 MB groß sein.",
  onlyFinishedResultsShared: "Nur fertige Ergebnisse lassen sich teilen.",
  gradientFailed: "Daraus ließ sich kein Verlauf machen. Beschreib ihn anders.",
  onlyOneSpaceAllowed: "Hier ist nur ein Space möglich.",
  spaceChoiceNotHere: "Das lässt sich hier nicht einstellen, nur bei einem Space der Organisation.",
  mostSpaces: {
    one: "Hier ist höchstens {count} Space möglich.",
    other: "Hier sind höchstens {count} Spaces möglich.",
  },
  twoEntriesSameKey: "Zwei Einträge haben denselben Schlüssel.",
  pageSlugInvalid: "Eine Seitenadresse besteht aus Kleinbuchstaben a–z, Ziffern und Bindestrichen.",
  pageSlugTaken: "Ein anderer Space deiner Organisation hat diese Adresse.",
  pageSlugReserved: "Diese Adresse gehört zum Kundenportal. Wähle eine andere.",
  pageTaken: "Die Seite ist schon bei „{space}“.",
  notDeleteLastSpace: "Der letzte Space lässt sich nicht löschen.",
  connectorGone: "In diesem Space gibt es keinen Connector „{id}“.",
  connectorNoAction: "{name} hat keine Aktion „{id}“.",
  tooManyConnections: "Dieser Space hat so viele Verbindungen, wie er halten kann.",
  connectionEachPersonSignsIn: "Bei dieser Verbindung meldet sich jede Person selbst an.",
  connectionNoMailbox: "Diese Verbindung hat kein Postfach, auf das ein Lauf warten kann.",
  connectionSignsInAsSpace: "Diese Verbindung meldet sich als Space an. Die Admins melden sie an.",
  connectionNotForYou: "Diese Verbindung steht dir nicht offen.",
  personSignInNotInPlan:
    "Im Paket {plan} meldet sich nicht jede Person selbst an. Eine Verbindung meldet sich als Space an.",
  personSignInNotInOrganizationPlan:
    "Im Paket deiner Organisation meldet sich nicht jede Person selbst an. Eine Verbindung meldet sich als Space an.",
  pluginConnectionSignsInAsSpace:
    "Ein Plugin nutzt diese Verbindung. Sie meldet sich als Space an.",
  connectorSignsIn: "{name} wird per Anmeldung verbunden, nicht mit Keys.",
  connectorTakesKeys: "{name} nimmt Keys, keine Anmeldung.",
  notFound: "Das gibt es nicht oder nicht mehr.",
  categoryNeedsName: "Eine Kategorie braucht einen Namen.",
  unknownCategoryType: "Unbekannter Typ „{type}“.",
  spaceMostCategories: {
    one: "Ein Space hat höchstens {count} Kategorie.",
    other: "Ein Space hat höchstens {count} Kategorien.",
  },
  categoryAlreadyExists: "Die Kategorie „{name}“ gibt es schon.",
  onlyChoiceCategoriesValues: "Werte gibt es nur bei Kategorien vom Typ Auswahl.",
  onlyValuesOneCategory: "Nur Werte einer Kategorie lassen sich zusammenführen.",
  templateNeedsNewerVersion:
    "Diese Vorlage braucht eine neuere Version von engenty wizards. Aktualisiere zuerst engenty wizards.",
  chatNotExist: "Diesen Chat gibt es nicht.",
  unknownRunner: "Einen Runner „{unknown}“ gibt es hier nicht.",
  leastOneRunnerStay: "Mindestens ein Runner muss eingeschaltet bleiben.",
  linkOpenRunnerTurned: "Der Link muss einen eingeschalteten Runner öffnen.",
  jobNotExistAlready: "Diesen Vorgang gibt es nicht, oder er ist schon beendet.",
  accountAlreadySpace: "Dieses Konto hat hier schon einen Space.",
  accountAlreadySpaces: {
    one: "Dieses Konto hat hier schon {count} Space.",
    other: "Dieses Konto hat hier schon {count} Spaces.",
  },
  roomMostPublishedWizards: {
    one: "Hier hat höchstens {count} veröffentlichter Wizard Platz.",
    other: "Hier haben höchstens {count} veröffentlichte Wizards Platz.",
  },
  spaceIdAlreadyExists:
    "Einen Space mit dieser Kennung gibt es hier schon, und er kommt nicht von deinem Computer.",
  wizardIdAlreadyBelongs: "Ein Wizard mit dieser Kennung gehört hier schon zu einem anderen Space.",
  idAlreadyUse: "Diese Kennung ist hier schon vergeben.",
  wizardNotSpace: "Diesen Wizard gibt es im Space nicht.",
  invalidColumns: "Ungültige Spalten.",
  spaceMostTables: {
    one: "Ein Space hat höchstens {count} Tabelle.",
    other: "Ein Space hat höchstens {count} Tabellen.",
  },
  tableBelongsOneWizard:
    "Diese Tabelle gehört zu einer Liste des Wizards. Die Spalten kommen aus dem Wizard.",
  entryAlreadyExists: "Diesen Eintrag gibt es schon.",
  tableMostRows: {
    one: "Eine Tabelle hat höchstens {count} Zeile.",
    other: "Eine Tabelle hat höchstens {count} Zeilen.",
  },
  spaceMostPages: {
    one: "Ein Space hat höchstens {count} Seite.",
    other: "Ein Space hat höchstens {count} Seiten.",
  },
  pageNotSubpages: "Diese Seite kann keine Unterseiten haben.",
  pageNotOwnSubpage: "Eine Seite kann nicht ihre eigene Unterseite sein.",
  pageNeedsTitle: "Eine Seite braucht einen Titel.",
  unknownSpace: "Den Space „{space}“ gibt es nicht.",
  noParentPage: "Es gibt keine Seite mit dem Schlüssel „{parent}“, unter die diese Seite könnte.",
  onlyOrganizationAdmins:
    "Das dürfen nur Admins der Organisation. Als Mitglied bearbeitest du die Wizards, die es schon gibt.",
  studioClosedToMembers:
    "Das Studio dieses Space ist nur für seine Admins offen. Ein Admin kann Mitglieder in den Infos des Space hereinlassen.",
  onlyAdminsPublish:
    "Wizards veröffentlichen oder außerhalb des Space teilen dürfen nur die Admins des Space. Frag einen von ihnen.",
  forbidden: "Du darfst {what} {id} nicht {verb}. Das ändern die Admins des Space.",
  resultKeptInSpace: "Dieser Teil des Ergebnisses bleibt beim Team, das den Wizard gemacht hat.",
  rwxDocument: "Dokument",
  rwxTable: "Tabelle",
  rwxPage: "Seite",
  rwxConnection: "Verbindung",
  rwxMail: "E-Mail",
  rwxHost: "Host",
  rwxSandbox: "Sandbox",
  clientsInCloud: "Kund:innen lädst du in der Cloud ein, wo sie ein eigenes Konto haben.",
  rwxWizard: "Wizard",
  rwxSkill: "Skill",
  rwxSetup: "Einrichtung des Space",
  rwxMount: "Ordner in Dateien",
  rwxData: "Daten des Wizards",
  rwxRead: "lesen",
  rwxWrite: "ändern",
  rwxRun: "ausführen",
  spaceEditedLocally:
    "Diesen Space bearbeitest du in engenty wizards auf deinem Computer, nicht hier.",
  wizardsRunOncePublished:
    "Hier laufen die Wizards, die du in engenty wizards auf deinem Computer veröffentlichst. Gebaut und bearbeitet wird dort.",
  logoImagePngSvg: "Ein Logo ist ein Bild (PNG, SVG, JPEG, WebP).",
  patternImageSvgPng: "Ein Muster ist ein Bild (SVG, PNG, JPEG, WebP).",
  filesGoHere:
    "Hierher gehören Bilder, Videos, Audio, PDFs, Schriften, Lottie und 3D-Modelle. Texte zum Nachschlagen gehören ins Wissen.",
  addressNotReached: "Die Adresse ist nicht erreichbar.",
  addressResponded: "Die Adresse antwortete mit {status}.",
  addressLeadsWebPage: "Unter der Adresse steht eine Webseite, kein Bild.",
  addressFileTooLarge: "Die Datei ist zu groß.",
  onlyDocumentsIndex: "Nur Dokumente stehen im Index.",
  emptyTooLargeDocument: "„{name}“ ist leer oder zu groß für ein Dokument.",
  spaceMostDocuments: {
    one: "Ein Space hat höchstens {count} Dokument.",
    other: "Ein Space hat höchstens {count} Dokumente.",
  },
  accountSignedOut: "Das Konto ist abgemeldet. Melde dich neu an.",
  spaceOfOtherOrganization:
    "Dieser Space gehört zu {organization}. Wechsle zu {organization}, damit er wieder gleich ist wie in der Cloud.",
  syncChangesWaiting: "Änderungen von hier sind noch nicht in der Cloud angekommen.",
  switchChangesWaiting:
    "Änderungen in {spaces} sind noch nicht in der Cloud angekommen. Wechselst du jetzt, bleiben sie auf diesem Computer und kommen an, wenn du zurückwechselst.",
  cloudNotReachedRight: "Die Cloud ist gerade nicht erreichbar.",
  syncUpdateHere:
    "Die Cloud hat eine neuere Version als dieser Computer. Aktualisiere engenty wizards, dann kommen deine Änderungen wieder in der Cloud an.",
  syncUpdateCloud:
    "Dieser Computer hat eine neuere Version als die Cloud. Deine Änderungen kommen dort an, sobald die Cloud aktualisiert ist.",
  syncSpaceNotInCloud: "Diesen Space gibt es in der Cloud nicht.",
  syncOtherSpace: "In der Cloud gehört das zu einem anderen Space.",
  syncChangeRefused: "Diese Änderung nimmt die Cloud nicht an: {detail}",
  syncFileMissing:
    "Eine Datei dieser Änderung ist noch nicht in der Cloud angekommen. Sie wird noch einmal gesendet.",
  publishWizardFirst: "Veröffentliche den Wizard zuerst.",
  wizardJsonUnreadable: "Das ist keine Wizard-Datei: Die wizard.json darin lässt sich nicht lesen.",
  wizardFileComesNewer:
    "Diese Wizard-Datei stammt aus einer neueren Version oder ist beschädigt. Aktualisiere engenty wizards oder exportiere den Wizard neu.",
  fileOver5Mb: "{name} ist größer als 5 MB.",
  wizardFileTooLarge:
    "Die Wizard-Datei ist zu groß: Ein Arbeitsbereich fasst höchstens 200 Dateien und 25 MB.",
  wizardFileNotOpened:
    "Die Wizard-Datei lässt sich nicht öffnen. Exportiere den Wizard neu und versuche es noch einmal.",
  wizardJsonMissing: "Das ist keine Wizard-Datei: Die wizard.json fehlt.",
  notValidFilePath: "„{name}“ ist kein gültiger Dateipfad.",
  workspaceWizardFileLarger: "Der Arbeitsbereich in der Wizard-Datei ist größer als 25 MB.",
  unknownTemplate: "Die Vorlage „{starterId}“ gibt es nicht.",
  wizardChangedMeantime: "Der Wizard wurde inzwischen geändert.",
  itemChangedMeantime: "Das wurde inzwischen anderswo geändert.",
  valueNotExist: "Diesen Wert gibt es nicht.",
  nothingFiledUnderValue: "Unter diesem Wert steht noch nichts.",
  motionNotRenderedNeeds:
    "Das Video ließ sich nicht rendern. Dafür braucht es ffmpeg und eine Zeitleiste im Widget.",
  signInRefused:
    "Anmeldung abgelehnt{host}. Stimmen Adresse und (App-)Passwort? Gmail und Google Workspace brauchen ein App-Passwort und eingeschaltetes IMAP.{answer}",
  serverSaid: " Antwort des Servers: {answer}",
  viaAccountFailed: "Verbinden über dein engenty-Konto hat nicht geklappt ({code}).",
  pluginInvalidInput: "„{id}“ bekam ungültige Angaben: {path} – {problem}",
  motionClientStopped:
    "{name} hat beim Video aufgehört: {detail}. Die Arbeit ist gespeichert. Ein neuer Versuch macht dort weiter.",
  motionWorkSaved: "{problem} Die Arbeit ist gespeichert. Ein neuer Versuch macht dort weiter.",
  motionRenderFailed: "Das Video ließ sich nicht rendern: {detail}",
  commandNotStarted: "Der Befehl konnte nicht starten: {detail}",
  providerKeyMissing: "Für {makes} ist {provider} gewählt, aber kein API-Key hinterlegt.",
  noModelFor: "Für {makes} ist kein Modell eingerichtet.",
  contentBlocked: "Das wurde nicht erstellt: Die Anfrage verstößt gegen die Inhaltsregeln.",
  contentCheckFailed:
    "Es wurde nichts erstellt, weil die Inhaltsprüfung nicht laufen konnte: {detail}",
  chatNoWay:
    "Der Chat hat noch nichts, womit er arbeiten kann. Wähle unter Einstellungen › Modelle › Agent-Chat ein Abo, einen Key oder das Guthaben.",
  noApiKeyFor: "Für {provider} ist kein API-Key hinterlegt.",
  freeTier:
    "Dein AI-Gateway-Key nutzt bei Vercel die kostenlose Stufe, und die schließt {model} aus. Lade bei Vercel Guthaben auf ({url}) oder wähle unter Einstellungen → Modelle ein anderes Modell.",
  thisModel: "dieses Modell",
  quoted: "„{text}“",
  viewErrors: "Die Ansicht hat Fehler: {detail}",
  stepFailed: "Dieser Schritt hat nicht geklappt: {detail}",
  answersMissing: "Antworten fehlen oder passen nicht: {answers}",
  templateNeedsPlugins: {
    one: "Diese Vorlage braucht das Plugin {plugins}: bei Pro auf engenty.ai dabei.",
    other: "Diese Vorlage braucht die Plugins {plugins}: bei Pro auf engenty.ai dabei.",
  },
  pageMostChars: "Eine Seite hat höchstens {count} Zeichen.",
  chooseFileUpTo: "Wähl eine Datei bis {mb} MB.",
  fontSourceNoFont:
    "{family} braucht eine Schriftdatei des Space: Wähl eine .woff2 aus den Assets.",
  roomMostFiles: {
    one: "Hier hat höchstens {count} Datei Platz.",
    other: "Hier haben höchstens {count} Dateien Platz.",
  },
  makesText: "Text",
  makesImages: "Bilder",
  makesVideos: "Videos",
  makesSpeech: "Sprachausgabe",
  makesVoiceNotes: "Sprachnotizen",
  makesDecisions: "Entscheidungen",
  makesSearch: "die Suche",
  tierLeavesOutMaker:
    "{tier}, die Modellstufe deiner Organisation, lässt {maker} aus. Wähl im Inspector einen anderen Hersteller.",
  tierOffersNo: "{tier}, die Modellstufe deiner Organisation, hat kein Modell für {what}.",
  tierOffersNoWhy:
    "{tier}, die Modellstufe deiner Organisation, hat kein Modell für {what} ({why}).",
  tierWhyUnbound: "noch keines festgelegt",
  tierWhyRegion: "kein Weg in den Regionen der Stufe",
  tierWhyRetention: "{model} speichert Daten auf jedem Weg",
  tierWhyTraining: "{model} darf mit den Daten trainieren",
  tierRefused: "Nicht gelaufen: {problem} Ändere den Schritt oder frag die Admins.",
  tierNoSearch:
    "{tier}, die Modellstufe deiner Organisation, erlaubt keine Websuche. Dieser Schritt läuft ohne sie.",
  notInPolicy:
    "Nicht gelaufen: Die Admins deiner Organisation haben {what} für Wizards nicht freigegeben. Wähl im Inspector ein freigegebenes Modell oder frag die Admins.",
  masked: {
    one: "{count} persönliche Angabe maskiert und in der Antwort wieder eingesetzt: {kinds}",
    other: "{count} persönliche Angaben maskiert und in der Antwort wieder eingesetzt: {kinds}",
  },
  maskedPerson: { one: "{count} Name", other: "{count} Namen" },
  maskedEmail: { one: "{count} E-Mail-Adresse", other: "{count} E-Mail-Adressen" },
  maskedPhone: { one: "{count} Telefonnummer", other: "{count} Telefonnummern" },
  maskedIban: { one: "{count} IBAN", other: "{count} IBANs" },
  maskedId: { one: "{count} Ausweisnummer", other: "{count} Ausweisnummern" },
  maskedAddress: { one: "{count} Adresse", other: "{count} Adressen" },
  maskedContract: { one: "{count} Vertragsnummer", other: "{count} Vertragsnummern" },
  maskedTerm: { one: "{count} eigener Begriff", other: "{count} eigene Begriffe" },
  maskedOther: { one: "{count} andere Angabe", other: "{count} andere Angaben" },
  unwatchedNeedsChoice:
    "Dieser Wizard kann noch nicht von selbst starten. Ein Admin wählt in den Einstellungen des Wizards, welche Verbindung er für {service} nutzt.",
};

export const RUN_NOTES: Texts<RunNoteCode> = { en: NOTES_EN, de: NOTES_DE };

/** What fills a note's gaps: words, numbers, other notes (said in the same language), lists. */
export type NoteGap = Gap | RunNote | NoteTime | readonly NoteGap[];

/** A moment in a note: written out in the reader's language and time zone as it is read. */
export interface NoteTime {
  at: string;
}

export function isNoteTime(value: NoteGap | undefined): value is NoteTime {
  return typeof value === "object" && typeof (value as NoteTime).at === "string";
}

/** A line of `RUN_NOTES` with what goes into its gaps. */
export interface RunNote {
  code: RunNoteCode;
  params?: Record<string, NoteGap | undefined>;
}

/** What the person reads: plain words, or a note that has a line for each language. */
export type Said = string | RunNote;

/** A note: a line of `RUN_NOTES`, said in whichever language the reader reads. */
export function note(code: RunNoteCode, params?: Record<string, NoteGap | undefined>): RunNote {
  return params ? { code, params } : { code };
}

/** What is said, in a language. */
export function saidText(said: Said, lang: Lang): string {
  return typeof said === "string" ? said : noteText(said, lang);
}

function timeInNote(at: string, lang: string): string {
  const time = new Date(at);
  return Number.isNaN(time.getTime())
    ? at
    : new Intl.DateTimeFormat(lang, {
        weekday: "long",
        day: "numeric",
        month: "long",
        hour: "numeric",
        minute: "2-digit",
      }).format(time);
}

function gapIn(value: NoteGap, lang: string, table?: TextTable): Gap {
  if (Array.isArray(value)) {
    return value.map((item: NoteGap) => gapIn(item, lang, table));
  }
  if (typeof value === "object" && value !== null && "code" in value) {
    return noteText(value, lang, table);
  }
  if (isNoteTime(value)) {
    return timeInNote(value.at, lang);
  }
  return value as Gap;
}

/**
 * A note in a language, its gaps filled; English where the language lacks the line. A language
 * outside `LANGS` reads its lines from `table`, the notes translated on request.
 */
export function noteText(note: RunNote, lang: string, table?: TextTable): string {
  if (!(note.code in NOTES_EN)) {
    return "";
  }
  const params: Record<string, Gap | undefined> = {};
  for (const [key, value] of Object.entries(note.params ?? {})) {
    params[key] = value === undefined ? undefined : gapIn(value, lang, table);
  }
  const own = table?.[note.code];
  if (own !== undefined) {
    return lineText(own, lang, params);
  }
  return textOf(RUN_NOTES, note.code, isLang(lang) ? lang : "en", params);
}

/**
 * What a run's log holds. `step_started` to `error` from any run. The rest come with `durableRuns`:
 * `run_started`; `wait`, a wait begun, with until when; `woken`, what ended it; `stopped`, by whom;
 * `resumed`, another runner went on after an interruption; `effect_unsure`, an outside action that
 * may have happened already (`run_effect` found `started`).
 */
export const RUN_EVENT_TYPES = [
  "step_started",
  "step_done",
  "tool",
  "info",
  "error",
  "run_started",
  "wait",
  "woken",
  "stopped",
  "resumed",
  "effect_unsure",
] as const;
export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

export interface RunEvent {
  id: number;
  at: string;
  stepId: string | null;
  type: RunEventType;
  /** In German, as the run's log keeps it. */
  message: string;
  /** The same as a note a runner shows in the person's language; null for free text. */
  note?: RunNote | null;
  /** A picture of the run this is about (a photo being looked at, an image just made). */
  asset?: string | null;
}

/** One run as its timeline in the runs panel shows it, for a member of the organization. */
export interface RunTimeline {
  id: string;
  mode: "test" | "live";
  status: RunStatus;
  /** The wizard's `label`, filled from the run's answers; null without one. */
  label: string | null;
  version: number | null;
  createdAt: string;
  /** When a run that sleeps goes on, or until when one waits for a signal; null otherwise. */
  wakeAt: string | null;
  /** Why it sleeps, where that is no `wait` step. */
  pause: RunPause["kind"] | null;
  credits: number;
  /** The step the run stands on; null at its end. */
  stepTitle: string | null;
  /** Who started it, as its log says; null: a visitor, or the one person of this computer. */
  startedBy: string | null;
  /** What it waits for while it waits for a signal: the name, and the key as this run filled it. */
  signal: { name: string; key: string } | null;
  /** The step it stands on is answered by the team. */
  teamStep: boolean;
  /** Whether the person looking may use "Continue now" and "Stop": the owner and the admins, on a test run whoever started it. */
  canAct: boolean;
  /** The steps of the definition the run started on, for their titles. */
  steps: { id: string; title: string }[];
  /** The newest lines of its log, oldest first. */
  events: RunEvent[];
  /** How many lines the log has, `events` or more. */
  total: number;
  /**
   * Set for a run of a wizard in version 0.3.0 (docs/plans/kernel.md): its rows are read from
   * `GET /api/runs/:id/rows`. `roles`: whose answers come from a person, so such a row can be
   * answered differently; every other row can only be asked again.
   */
  kernel?: { roles: string[] };
}

/** A row of a run of a wizard in version 0.3.0: an ask with its answer, or a step that returned. */
export interface KernelRow {
  n: number;
  step: string;
  /** A step that returned: what it left behind and the way it went. */
  left?: true;
  value?: unknown;
  to?: string;
  /** An ask: what kind, who answers, and how it stands. */
  type?: string;
  role?: string;
  title?: unknown;
  state?: "waiting" | "done" | "failed";
  answer?: unknown;
  error?: string;
  by?: string;
  /** On the row that asks the user's leave for an action: the row of that action. */
  approves?: number;
  /** On a row that belongs to another ask, what an agent did in its turn: that ask's row. */
  parent?: number;
}

/** What an eval said of one step that returned, or of the finished run (`end/<name>`). */
export interface KernelScore {
  eval: string;
  row: number;
  score?: number;
  why?: string;
  error?: string;
}

/** What `GET /api/runs/:id/rows` answers: a run's rows in their order, and its scores. */
export interface KernelRows {
  rows: KernelRow[];
  scores: KernelScore[];
  /** Each step's title as its file writes it. */
  titles?: Record<string, { title?: string; working?: string }>;
  /** The wizard's evals, `<step>/<name>` and `end/<name>`, whether or not they judged yet. */
  evals?: string[];
  status?: RunStatus;
}

/** One step's output as the current step shows it. */
export interface ShownStep {
  step: Step;
  output: StepOutput | null;
  formats: Format[];
  label: string | null;
  /**
   * A guest's result: the step read a connection the space keeps for its members, so its output
   * stays in the space (`output` is null here) and the page says so.
   */
  kept?: boolean;
}

export interface RunView {
  id: string;
  status: RunStatus;
  /** When a run that sleeps goes on, or until when one waits for a signal; null otherwise. */
  wakeAt: string | null;
  /** Why it sleeps, where that is no `wait` step. */
  pause: RunPause | null;
  /** While it waits for a sign-in to one of the wizard's connections: what this viewer can do. */
  signIn: RunSignIn | null;
  /** Who a run that waits for a signal waits to hear from; null otherwise. */
  waitsFor: string | null;
  /**
   * This step is someone else's to answer, and whose: the viewer reads along and has nothing to
   * answer. Null where the viewer may answer, or nothing waits for an answer.
   */
  answeredBy: "person" | "owner" | "team" | null;
  /** This viewer started the run and the team has it now: they may take it back. */
  canWithdraw?: boolean;
  mode: "test" | "live";
  wizard: Pick<WizardDefinition, "title" | "description" | "avatar" | "costume" | "intro">;
  /** The language the wizard speaks, by its code: what is read aloud, and in which voice. */
  lang: string;
  /**
   * The run in the viewer's language (a wizard translated on request): every text of the view
   * is written in it, the choices keep their values and show `labels[value]`. Null: the
   * wizard's own words.
   */
  translation: RunTranslation | null;
  /** A live conversation can be started on this run: the runtime has a model for it and the wizard has live voice or video on (always in a test). */
  talk: boolean;
  /** The step the person is on (interactive) or the one running. */
  step: Step | null;
  /** Pages and reviews answered before it, oldest first: what a chat shows above the current step. */
  answered: Step[];
  values: Record<string, unknown>;
  /**
   * What was typed on the current page and not sent yet (`run.unsent`), for a viewer who may answer
   * it: another tab or device starts the page from it.
   */
  unsent?: Record<string, unknown>;
  /** Goes up with every write of the run's state and status: tells a late view from a new one. */
  rev: number;
  /**
   * The plain pages the run can reach from here with no server, the current one included, each
   * with where it goes and the progress bar on it (`nextInBrowser`). For a viewer who may answer.
   */
  ahead?: Record<string, AheadForm & { progress: RunView["progress"] }>;
  /** The number of the last page sent with one (`RunState.pagesSent`): the next is one more. */
  pagesSent?: number;
  /** What fields of the current page start with, from earlier steps (`prefill`). */
  prefill: Record<string, unknown>;
  /** What the current page's `components` read besides its answers (`data`). */
  pageData?: Record<string, unknown>;
  /** What the `when` of the current page's fields read from before the page, by reference. */
  known?: Record<string, unknown>;
  /** Choices of the current page's fields that come from earlier data (`optionsFrom`). */
  options?: Record<string, string[]>;
  /** The same choices as cards, for fields that have `cards`. */
  cards?: Record<string, CardOption[]>;
  /** The decided fields (`ask`, `group`) of the current page that a decision kept. */
  decidedFields?: string[];
  /**
   * What decided branches answered so far, by step, with the branches decided over (test runs:
   * the studio shows them while the draft's branches are still those).
   */
  decisions?: Record<string, ShownDecision>;
  /** Choices of the current page that lead to a step without a model here, by field id. */
  closed: Record<string, ClosedChoice>;
  outputs: Record<string, StepOutput>;
  /** Steps whose outputs the current step shows, with their definitions. */
  shown: ShownStep[];
  /**
   * What stands beside the run (the file's `canvas`): the steps it names that left something, in
   * its order, and the one of them at work now. Missing where the wizard has none.
   */
  canvas?: { title?: string; shown: ShownStep[]; working?: string };
  progress: {
    done: number;
    total: number;
    /** The wizard's parts, if it has any: the bar names them, `current` marked (-1: before the first). */
    sections?: { names: string[]; current: number };
  };
  canBack: boolean;
  error: string | null;
  events: RunEvent[];
  brand: BrandView;
  /** What the running step asks the person right now. */
  ask: RunAsk | null;
  /** What a durable step asks while the run waits for the person; apart from `ask`, which needs a step at work. */
  question: string | null;
  /** Stored lists the current step shows (a page's list fields, a review, the result). */
  lists: ShownList[];
  /** The wizard's connections with what the person has connected. */
  connections: ConnectionView[];
  /**
   * The accounts the run needs before it goes on and has none for, for the person whose run it
   * is: at its start those of the steps every run passes, later the one of the step it waits at.
   * The runner shows the connect card for them before anything else.
   */
  connect: ConnectionView[];
  /** The wizard keeps things for the person between runs (lists, files, accounts). */
  keeps: boolean;
  /** Set once the result is shared. */
  shareUrl: string | null;
  /** When the run and its shared link are deleted; null = kept. */
  expiresAt: string | null;
  /** The result on its way to a share target, or the last one that arrived or failed. */
  shareJob: ShareJobView | null;
}

/** How a run in the viewer's language shows. */
export interface RunTranslation {
  /** The language, by its code ("fr"): any language, not only one of `LANGS`. */
  lang: string;
  /** What a choice shows, by its value. */
  labels: Record<string, string>;
  /** A model wrote some of it; false where the author wrote every text by hand. */
  machine: boolean;
  /** Results shown in this language, by step (`RunState.translated`). */
  results: Record<string, string>;
}

/** A shared result: what `/s/<token>` shows. Never the person's answers. */
export interface ShareView {
  token: string;
  title: string;
  message: string | null;
  wizard: Pick<WizardDefinition, "title" | "description" | "avatar" | "costume">;
  brand: BrandView;
  shown: RunView["shown"];
  createdAt: string;
  expiresAt: string | null;
  /** The wizard's public link, to make your own — when it is published and open. */
  wizardUrl: string | null;
}

export interface BrandView {
  name: string;
  accent: string | null;
  logoUrl: string | null;
  /** How the pages look: the run page sets its tokens from it. */
  theme: RunTheme;
}

/**
 * How a wizard's pages look: its space's brand (`runTheme`) with the wizard's own style on top
 * (`themedLook`). Null: the runner's own.
 */
export interface RunTheme {
  /** Buttons and marks. */
  accent: string | null;
  /** What is there, done or good to know: ticks, tips, group headings. */
  second: string | null;
  /** The ground the pages stand on; its hue tints paper and ink. */
  background: string | null;
  /** Typefaces as CSS names them. */
  display: string | null;
  body: string | null;
  /** The brand fonts of the two typefaces that have a source: the page loads them from there. */
  faces: RunFontFace[];
  /** The brand stands on a dark ground. */
  dark: boolean;
  /** The theme has only dark or only light pages: the person's own setting does not change it. */
  pinned: boolean;
  /** The theme's colours for light and for dark pages; the page takes those of what it shows. */
  modes: { light: ThemeColours | null; dark: ThemeColours | null } | null;
  /** Which of the two the pages show while the person has not chosen. */
  prefer: "light" | "dark" | null;
  shape: ThemeShape | null;
  /** Effects from the runner's library (`THEME_EFFECTS`); names it does not know are skipped. */
  effects: ThemeEffect[];
}

/** A brand font as a run page loads it: from our copy of its file, or from the space's website. */
export interface RunFontFace {
  family: string;
  /** Ours (`/api/public/fonts/…`) or the website's: the font file or a stylesheet that holds it. */
  url: string;
  stylesheet: boolean;
}

export interface PublicWizard {
  token: string;
  title: string;
  description: string;
  avatar: string;
  costume?: EngentyCostume;
  intro: string | null;
  brand: BrandView;
  turnstileSiteKey: string | null;
  available: boolean;
  unavailableReason: string | null;
  /**
   * The runners switched on for this wizard, the one its link opens first: what the page offers
   * beside "Let's go". A page runner has an address; a channel (a number, a bot) has none.
   */
  runners: { id: string; label: string; kind: "page" | "channel"; url: string | null }[];
  /** The language the wizard is written in, by its code: the page opens in it. */
  lang: string;
  /** The author offers the wizard in the viewer's language, translated on request. */
  translatable: boolean;
  /** The page in the viewer's language, where it was asked for (`?lang=`); null: the original. */
  translation: Omit<RunTranslation, "results"> | null;
  /**
   * What the wizard's pages ask, in order: an AI app that starts the wizard (the OpenUI
   * component) can fill in what it already knows. The person still sees and sends each page.
   */
  fields: PublicField[];
}

/** A field of a wizard's page, as `PublicWizard.fields` lists it. */
export interface PublicField {
  id: string;
  label: string;
  kind: string;
  options?: string[];
  required?: boolean;
}

/** The runner's own words in a language outside `LANGS`: `GET /api/public/texts/:lang`. */
export interface UiTexts {
  lang: string;
  /** The runner's table (`packages/shared/src/runner-texts.ts`). */
  runner: TextTable;
  /** The run notes (`RUN_NOTES`). */
  notes: TextTable;
}

/** What a step is expected to cost, in credits. `high` is the 90th percentile once measured. */
export interface StepEstimate {
  credits: number;
  high: number;
  /** From at least five runs of this version; otherwise from a formula. */
  measured: boolean;
}

/** What a run is expected to cost. `available` is false where no credits are involved. */
/** A model class a wizard needs that this runtime cannot serve, with the steps that call it. */
export interface MissingModel {
  cls: ModelClass;
  /**
   * The class as the organization's model tier names it (`anthropic/highest`, `video`), where
   * the tier doesn't offer it; only admins can change that.
   */
  tierClass?: string;
  /** Why the class cannot run, as the person reads it. */
  problem: string;
  steps: { id: string; title: string }[];
  /** A step that needs it lies on every path: the run cannot start. */
  blocking: boolean;
}

/**
 * A connection a wizard needs where some of its connectors can't connect here, with the steps
 * that use it. Kind `mail` is served as long as one of its connectors connects.
 */
export interface MissingConnection {
  /** The connection's id in the definition. */
  id: string;
  /** Its title, else the name of the one connector it names; null: its `kind` names it. */
  name: string | null;
  kind: ConnectionKind | null;
  /** The connectors that can't connect here, by id. */
  connectors: string[];
  /** Why, as the person reads it: which connectors can't connect, and what they need. */
  problem: string;
  steps: { id: string; title: string }[];
  /** No connector of it connects, and a step on every path uses it: the run cannot start. */
  blocking: boolean;
}

/** A page's choice whose values lead to a step this runtime has no model for. */
export interface ClosedChoice {
  /** The options (or a toggle's true / false) that lead there; empty = the field as a whole. */
  values: (string | boolean)[];
  /** What is missing on the way. */
  classes: ModelClass[];
}

export interface RunEstimate {
  available: boolean;
  credits: number;
  /** Credits held when a run starts. */
  reserve: number;
  steps: Record<string, StepEstimate>;
}
