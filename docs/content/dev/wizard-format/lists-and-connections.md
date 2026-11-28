---
title: Lists and connections
description: Tables a wizard keeps between runs, the accounts it uses, and what a step reads from its host.
version: 0.22.1
---

## Lists

A list is a table the wizard keeps between runs, one for each person who runs it. The file
declares it:

```json
"lists": [{
  "id": "contacts", "title": "Contacts", "key": "email",
  "columns": [
    { "id": "name", "name": "Name", "type": "text" },
    { "id": "email", "name": "Email", "type": "text" },
    { "id": "since", "name": "Since", "type": "date", "format": { "kind": "date" } }
  ]
}]
```

| Key | What it does |
|---|---|
| `columns` | `id`, `name` (what people read), `type` and `format` |
| `key` | The column that identifies a row. Saving a row with a known key updates it |
| `shared` | One list for every run, such as leads or sign-ups |

Column types are `text`, `number` (`integer`, `decimal`, `percent` or `currency`), `date`
(`date` or `datetime`), `select` (with `options`) and `boolean`.

A step reads and writes a list with an ask of `type: "list"`, answered without a model:

```ts
const known = await ask({ type: "list", list: "contacts", query: { email: run.input.email } });
if (!known.length) await ask({ type: "list", list: "contacts", row: { name: run.input.name, email: run.input.email, since: run.today } });
```

- `query` gives the rows whose columns equal it; without one, every row.
- `row` writes one row. A row with a key the list already holds updates it.
- An ask for a list the file does not declare fails. Each answer is a row of the run, so a step
  that runs again reads the same rows.
- In the texts of an ask, `{{lists.<id>}}` is the list as the host fills it in.

A `shared` list is never shown to the person running the wizard, who would see what others gave.
It shows in the studio under Space → Data. A result’s `downloads` can name a list in `from`.

## Connections

A connection is an account the wizard works in. The file names each by its kind, with the actions
the wizard uses and, for each, whether it runs at once or asks the user first:

```json
"connections": {
  "mail": { "search_threads": "allow", "read_thread": "allow" },
  "hubspot": { "search_contacts": "allow", "create_note": "ask" }
}
```

- The name is a built-in kind of account, such as `mail` (any mailbox, over Gmail, Outlook or
  IMAP), or the id of a connector the space has: built in, or imported into it.
- `allow` runs the action. `ask` asks the user first, as a row of its own: nothing is done before
  the answer, and a no fails the action. An action the file does not list fails.
- The file names kinds, never accounts. Whose account stands behind a connection is decided where
  the wizard runs: the person connects theirs, and it is kept for their next run.

A step uses an action in one of two ways:

| Ask | What happens |
|---|---|
| `{ type: "tool", call: "hubspot.create_note", input }` | The one action, with no model |
| `{ type: "agent", tools: ["mail.search_threads", "mail.read_thread"], … }` | A model may call these actions in its turn |

An agent is not handed an action the file sets to `ask`: its own turn cannot ask the user yet. Put
such an action in a `tool` ask of its own, after a review.

## What the host keeps

Two more asks read what the host keeps, without a model:

| Ask | Answer |
|---|---|
| `{ type: "brand" }` | The space’s brand: name, about, tagline, colours, fonts, facts |
| `{ type: "file", path: "prices.json" }` | A file of the wizard’s own workspace, as text; a `.json` file as its data |

In the texts of an ask, `{{brand.…}}` and `{{facts.…}}` read the same brand.
