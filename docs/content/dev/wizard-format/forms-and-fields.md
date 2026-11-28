---
title: Forms and fields
description: A form step and its fields, the field kinds, and fields that show only when they fit.
version: 0.7.10
---

> **In a step file.** A form is an ask: `const answers = await ask({ type: "form", fields: [ … ] })` gives the values by field id. The file’s `input` takes the same fields for the run’s first page. The keys below are the ask’s. In the JSON examples, `id`, `title` and `next` are those of a step in version 0.2.0: in a step file the step is the file, and its way is what it returns. Texts such as `{{topic}}` are built in code there, from `run.input` and `run.steps`.

A `form` step asks the person: every field is something they give. It holds at least one field,
and a good form has at most five. `components` stand between the fields as context.
`cta` is the button’s label.

```json
{
  "id": "about", "type": "form", "title": "What is it about?", "cta": "Write it",
  "fields": [
    { "id": "topic", "label": "Topic", "kind": "textarea", "required": true,
      "placeholder": "e.g. We open our new studio on Friday", "help": "For the first line" },
    { "id": "tone", "label": "Tone", "kind": "select",
      "options": ["Casual", "Professional"], "default": "Casual" }
  ]
}
```

A field’s `id` is unique in the whole wizard, because later steps read the answer by it. Every
field has a `label` and a `kind`, and may have `required`, `placeholder`, `help` and `default`.

## Field kinds

| Kind | What the person gives | Keys of its own |
|---|---|---|
| `text`, `textarea` | A line, or a few paragraphs | `scan` (text): fill it from a QR code or barcode |
| `number` | A number | `min`, `max`, `increment`, `unit`, `look` |
| `date`, `email`, `url` | A date, an address, a link | |
| `select`, `multiselect` | One or several of `options` | `optionsFrom`, `cards`; `look` (select) |
| `toggle` | Yes or no | |
| `color` | A colour | |
| `image` | Photos, taken or uploaded | `multiple`, `min`, `max` (up to 30) |
| `file` | Documents, photos, recordings | `multiple`, `min`, `max`, `camera`, `video`, `listen` |
| `items` | Line items with totals | `columns`, `vat`, `currency` |
| `location` | Where they are, or an address they type | |
| `audio` | A voice note of up to 5 minutes, written down before the next step | |
| `signature` | A signature drawn with the finger | |
| `slot` | One appointment time, shown by day | `options` or `optionsFrom`, as ISO 8601 date-times |
| `connection` | Connects one of their accounts | `connection`: the id of a wizard connection |
| `list` | Checks and corrects a stored list | `list`: the id of a wizard list |

## Numbers and how a field looks

A number field can have a range and a unit. The server refuses a value outside `min` and `max`.

```json
{ "id": "budget", "label": "Budget", "kind": "number", "unit": "€",
  "min": 2000, "max": 30000, "increment": 500, "default": 17000, "look": "slider" }
```

`look` says how a field is drawn, where its kind has more than one way:

| `look` | Kind | What it draws |
|---|---|---|
| `slider` | `number`, with `min` and `max` | The value large, above a slider. Until the person moves it, it shows “–” and holds no answer, unless the field has a `default`. |
| `stepper` | `number` | Minus and plus around the value, which can also be typed. |
| `list` | `select` | One row with a round button per choice, for choices that need a line of text. |

Without `look`, a number is a text box, up to five short choices are buttons, and longer ones are a
dropdown.

## How a form is laid out

Without `components`, a form’s fields stand one under the other. With them, a form is laid out from
the [surface catalog](./views-and-widgets.md#surfaces): text, figures, images and callouts between its
fields.

```json
{
  "id": "budget", "type": "form", "title": "Wie hoch ist dein Budget?",
  "fields": [
    { "id": "budget", "label": "Budget", "kind": "number", "unit": "€",
      "min": 2000, "max": 30000, "increment": 500, "look": "slider" },
    { "id": "name", "label": "Projektname", "kind": "text" }
  ],
  "components": [
    { "id": "root", "component": "Column", "children": ["b", "share", "n"] },
    { "id": "b", "component": "Field", "name": "budget" },
    { "id": "share", "component": "Metric", "label": "Davon für die Demo",
      "value": { "calc": "demo / budget", "as": "percent" } },
    { "id": "n", "component": "Field", "name": "name" }
  ],
  "data": { "demo": "steps.estimate.total" }
}
```

Each field of the form is placed by exactly one `Field`, which has only a `name`: the field itself
says how it asks. A field whose `when` does not hold draws nothing where it is placed. Paths and
[calculations](./views-and-widgets.md#calculated-values) read the form’s answers by field id, as the
person types, and the keys of `data`, which reads what a surface step’s `data` reads. A key of
`data` is not also a field id.

Only the run page draws `components`. A form answered in a chat, in a call or by an AI client
asks its fields one after the other.

## Uploads

The runtime checks each file an `image` or `file` field receives, from the run page or a runner
plugin’s `runs.upload`, before it keeps it. A space’s files go through the same check. Up to
15 MB per file, 40 MB for a clip.

| Check | What happens |
|---|---|
| Name | Folders, control characters and direction overrides go. At most 120 characters |
| Type | The first bytes must fit the declared type: a picture, a recording or clip, a PDF, an Office file, a font, text. Otherwise the upload is refused with `400`. A picture is kept under the type its bytes show |
| Size | A picture of more than 50 megapixels or 16 384 pixels on a side is refused before it is decoded |
| Pictures | PNG, JPEG, WebP and AVIF are decoded and encoded again in their own format, in a separate process: no EXIF, XMP or GPS, nothing after the picture’s end, upright as the EXIF orientation said. Animated pictures, GIF, HEIC, BMP and ICO keep their bytes |
| SVG | Written again from an allowlist of drawing elements. Scripts, `foreignObject`, animations, event handlers and references that don’t start with `#` go. A DOCTYPE or entity declaration is refused |

A type the runtime doesn’t check (`application/octet-stream`, for example) is kept and served
only as a download. The plan with what comes next is [docs/plans/upload-checks.md](https://github.com/engenty/wizards/blob/main/docs/plans/upload-checks.md).

## Line items

An `items` field takes positions and computes the totals itself:

```json
{ "id": "positions", "label": "Positions", "kind": "items", "currency": "EUR",
  "vat": { "rate": 20 },
  "columns": [
    { "id": "what", "label": "Service", "kind": "text" },
    { "id": "hours", "label": "Hours", "kind": "number" },
    { "id": "rate", "label": "Rate", "kind": "money" }
  ] }
```

A row’s amount is the product of its `number` and `money` columns. `vat.field` reads the rate
from another field instead. Documents take the table with its totals from `{{positions}}`. See
[Templates](./templates.md).

## Answers from earlier steps

- `prefill` (`"steps.<id>.<key>"`): what the field starts with. An `items` field takes a table
  whose columns are its column ids, and the person corrects the rows.
- `optionsFrom`: the choices of a `select`, `multiselect` or `slot` come from earlier data. It
  names a list output (`steps.<id>.<key>`), a column of a table output
  (`steps.<id>.<key>.<column>`) or a column of a stored list (`lists.<id>.<column>`). `options`
  stand in while that data is empty.
- `cards`: with `optionsFrom` naming a table output, each row is a card. Its keys name the
  table’s columns: `label`, `value` (default: the label), `image`, `subtitle`, `meta` and `link`.

## Fields that show only when they fit

`when` shows a field only while a condition holds. It reads a field of the same form, decided as
the person types, or anything known before the form:

```json
{ "id": "company", "label": "Company", "kind": "text",
  "when": { "field": "customerType", "op": "eq", "value": "Business" } }
```

A hidden field is not asked and not kept.

### Conditions

```json
{ "field": "budget", "op": "gt", "value": 1000 }
```

`field` is the id of another field of the same form, or of a value known before the form.

| `op` | Holds when the value |
|---|---|
| `eq`, `ne` | Is, or is not, `value` |
| `gt`, `gte` | Is greater than a number, or at least that number |
| `lt`, `lte` | Is less than a number, or at most that number |
| `in`, `notIn` | Is one of a list of values, or none of them |
| `contains` | Holds `value`: a multiselect, a list output or a text |
| `exists`, `notExists` | Is filled in, or is empty. These take no `value` |
| `truthy`, `falsy` | Is true, a number other than 0, or a text or list that is not empty; or is none of these. These take no `value` |

#### Several conditions

A list of conditions holds when every one holds, and so does `{ "and": [ … ] }`.
`{ "or": [ … ] }` holds when one of its parts holds, and `{ "not": … }` holds when its condition
does not:

```json
"when": [
  { "field": "country", "op": "eq", "value": "AT" },
  { "or": [
    { "field": "budget", "op": "gte", "value": 5000 },
    { "and": [{ "field": "urgent", "op": "truthy" }, { "not": { "field": "phone", "op": "notExists" } }] }
  ] }
]
```

A part of `or` or `and` is a condition, a `not`, a list that holds when all of it holds, or an
`or` or `and` of conditions. Nothing nests deeper than that. The studio edits a plain list of
conditions and shows the others as text.

Where no rule on one field can say it, a decision picks the fields as the run reaches the page:

- `ask` on a field: a statement. The field shows when the decision finds it true of the run,
  for example “The complaint is about a damaged article”.
- `groups` on the form and `group` on fields: of a group’s fields the decision shows one. With
  `optional`, it may show none.

```json
"groups": [{ "id": "reach", "instructions": "How should we reach the person?" }],
"fields": [
  { "id": "phone", "label": "Phone", "kind": "text", "group": "reach" },
  { "id": "mail", "label": "Email", "kind": "email", "group": "reach" }
]
```

A form with decided fields holds up to 12 fields and shows at most 5. A field has `ask` or
`group`, not both.
