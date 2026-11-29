# Plan: files in an agent step's output

Status: plan, written on 2026-11-29 against v0.22.1. Nothing built. Built behind a switch,
`outputFiles`, off by default.

## Why

An agent step returns text, or json with `fields` or a `schema`. Files reach its output only as a
side effect of a tool, and the wizard never says so.

| Today | Where |
|---|---|
| `output.format` is `text`, `markdown` or `json` | `definition.ts`, `agentStepSchema.output` |
| A json field is `text`, `number`, `list`, `table`, `yesno`, `choice` or `score`; a schema leaf is a string, a number or a boolean | `definition.ts` `outputFieldShape`, `chatviews/src/shape.ts` |
| Files come from `generate_image`, `export_file`, `files_keep` and the browser's download and screenshot, into `StepOutput.assets` | `tools/index.ts`, `tools/shared.ts`, `tools/browser.ts` |
| The runner shows them under the text: images in a column, other files as a list of names | `runner/src/outputs.tsx`, the `agent` case |
| They download only as one `zip`, and only those of kind `file`; an image an agent made has no download | `render/downloads.ts`, `formatsFor` |
| A later step cannot name one of them. A view cannot bind one. `outputSchema` of the run does not list them | `template.ts`, `surface.ts`, `run-schemas.md` |

So a wizard cannot say "this step returns the signed offer as a PDF", "three pictures, one per
variant", or "a table of invoices, each row with its file". Models now make and handle files as a
matter of course: in a sandbox, with image tools, in a browser. The format has no place for what
they hand back.

## Shape

A file is a kind of value in json output, next to text and number.

The short form, in `fields`:

```json
"output": {
  "format": "json",
  "fields": [
    { "id": "summary", "kind": "text" },
    { "id": "offer", "kind": "file", "accept": ["application/pdf"] },
    { "id": "variants", "kind": "files", "accept": ["image/*"], "max": 4 }
  ]
}
```

In a `schema`, a string with `x-file`:

```json
"invoices": { "type": "array", "title": "Invoices", "items": { "type": "object", "properties": {
  "number": { "type": "string", "title": "Number" },
  "total": { "type": "number", "title": "Total", "x-unit": "€" },
  "pdf": { "type": "string", "title": "File", "x-file": ["application/pdf"] } } } }
```

- `kind: "file"`: one file. `kind: "files"`: a list of files, `max` 1 to 40, default 8. In a
  schema a list of files is an array of `x-file` strings.
- `accept` and `x-file`: mime types the file may have, with `image/*`, `audio/*`, `video/*` as
  groups. `x-file: true` and no `accept` take any file.
- A table column cannot be a file: a table's columns are plain keys. Rows with files use a
  `schema`.
- `text` and `markdown` output stay as they are. A step that returns a file and words about it is
  a json step with a `text` field and a `file` field.

### The value

The model writes the file's id, the one a tool gave it: `generate_image` and `export_file` answer
`{ saved, assetId }` already. `files_keep` and the browser's download answer a path today and give
the id too from now on.

The runtime checks every file value after the step:

1. It names an asset this step made or kept, or an upload of this run. Any other value fails the
   step with a note that says which key.
2. Its mime fits `accept`.
3. A required key has a file. Every key of a shape is required, as today.

What is stored in `StepOutput.json` is the reference, `{ id, name, mime }`, so readers need no
second lookup. `StepOutput.assets` stays the list of everything the step made; a file the json
does not name is still there and still in the `zip`.

The structuring call (`classifier`, when the model's own JSON does not fit) gets the step's assets
as a list of id, name and mime, so it can place them. It never invents an id: an unknown one fails
check 1.

### Reading it

| Reader | Gets |
|---|---|
| A template, `{{steps.make.offer}}` | `asset://ID`, as an image field gives today. `.name` and `.mime` beside it |
| A step file, `run.steps.make.offer` | `{ id, name, mime }` |
| `generate` with `referenceImage: "steps.make.variants"` or `foreach` over it | the images, as from an image field |
| A view, `{ "path": "/offer" }` on `Image`, `Gallery`, `Video`, `Audio`, `File` | the file. The validator checks the component takes that mime group |
| A review and the result without a view | the file by its kind: a picture, a player for sound and video, a PDF in a frame, anything else as a row with its name |
| Result `downloads`, `{ "from": "make.offer", "formats": ["pdf"] }` | the file itself |
| The run's `outputSchema` and `data` | `{ type: "string", format: "uri" }` with the mime types; in `data` a download address |

### Download formats

`FORMATS` is a closed list of twelve. A declared file downloads as what it is, so the list would
have to name every file type a step may return. Instead one new format, `file`: the file as it
was made, with its own extension. `formatsFor` gives `["file"]` for a file key and
`["zip"]` for a `files` key and for a file column of a list of entries.

A download names a key with `from: "<step>.<key>"`. Today `from` is a step id or `lists.<id>`.

## What changes

| Part | Change |
|---|---|
| `chatviews/src/shape.ts` | `FileShape` as a leaf, `x-file` on `StringSchema`, in `shapeOfSchema`, `shapeZod`, `shapeJsonSchema`, `fitData`, `recordsOf`, `shapeLines` |
| `shared/src/definition.ts` | `file` and `files` in `outputFieldShape` with `accept` and `max`; `file` in `FORMATS`; `formatsFor` and `deliverableSchema.from` by key; validator: `accept` only on a file, `foreach` and `referenceImage` over a file key, a view's media component against the mime group |
| `runtime/src/engine/steps.ts` | the three checks after `ownJson` and after structuring; the assets list in the structuring prompt; the same for a code step (`out/` files by name) and a `call` step |
| `runtime/src/tools/*` | every tool that makes or keeps a file answers its id |
| `runtime/src/prompts/step.md` | `format.json`: how to fill a file key |
| `runtime/src/engine/template.ts`, `wizard-code.ts` | the readers above |
| `runtime/src/render/downloads.ts`, `shaped.ts` | `file` for a key; a file leaf in csv, xlsx and md as its name |
| `runner/src/outputs.tsx`, `data.tsx` | `JsonView` draws a file leaf by its kind; the list of names under the text shows only files the json does not name |
| `kernel/src/types-of.ts`, `describe.ts` | the type of an ask's `fields` with a file |
| `runtime/src/prompts/authoring.md`, the MCP authoring guide, `docs/content/dev/wizard-format/` | the new kind, with one example each |
| `apps/docs/public/schema/v0.3.0/wizard.json` | written again with `packages/shared/scripts/write-schema.ts` after any change to `deliverableSchema` or the file's schema; a test compares it |
| `run-schemas.md` output schema | files of a key under `data`, not only under `files` |

### Beside the canvas

The canvas (`canvas` in a wizard's file, PR 793, open on 2026-11-29) shows the steps it names
beside the run, each drawn with `OutputView`.

- A file leaf drawn by its kind in `JsonView` shows on the canvas with no change there. A review
  and the result draw into the canvas with `OutputView` too, so one change reaches all three.
- `canvas.show` takes step ids. One file of a step on the canvas would be `<step>.<key>`, the
  form downloads take here. A later step, after both are on main.
- While a step works the canvas shows the pictures the run's events name (`workPictures`), not
  the step's assets. Once the step returned it draws the step's output, so the declared files
  show then. Nothing to change on either side.
- Both change `definition.ts`, `run.ts` and the format's review and result page, in different
  places. The canvas lands first.

Not part of this plan, and each rests on it:

- Reading what a model returns besides text: its own images, its sources and citations.
- `output.format: "html"`.
- Voice, video and document as tools of an agent step.
- More asset kinds for `generate`.

## Steps

1. Shape: `FileShape`, `x-file`, the short kinds, with tests in `chatviews` and `shared`. The
   validator's rules. No runtime change: a definition with a file key validates and nothing runs
   it yet. Behind `outputFiles`.
2. Runtime: tools answer ids, the checks, the prompt, the structuring call. Templates and step
   files read a file key.
3. Runner: `JsonView` by kind, reviews, views bound by path.
4. Downloads: `file` format, `from` by key, the run's output schema and `data`.
5. Docs, authoring guide, a starter that uses it. Builder eval: two prompts that need a file back.
6. Switch on.

## Open

- **Editing in a review.** A review with `edit` changes text today. Whether a person may replace a
  file there, by an upload.
- **Regenerate one file.** `redo` makes single entries of a `foreach` again. Whether a `files` key
  takes it too.
- **Size.** No limit on an agent step's files today besides the sandbox's. Whether `file` gets a
  `maxSize`.
- **Guests.** A guest's run has a sandbox only where the server allows it. A step with a required
  file key and no way to make one fails; whether the validator warns when the step has no tool
  that makes files.
- **Version.** A new field kind is read by older apps as unknown and dropped. Whether this bumps
  the format, or `requires` names it.
