# context

A session's working truth as a set of **Blocks**, held in module state
*beside* the agent's conversation, not inside it.

## The problem

A conversation is an append-only log. It is ordered by accident, hard to
review, and can't be pruned: you can't unsay a message. When it gets
compacted, the summarizer decides what survives. Long-running agent sessions
lose decisions, re-learn facts, and carry dead ends around.

A **Context** is a set, not a log. Each Block is a distilled text payload
plus a compact header (id, kind, tags, pin). Blocks are:

- **addressable**: path-shaped ids (`facts/engine-caches-by-id`) you can
  cite, link and supersede;
- **editable**: you can take things *out* of composition;
- **idempotent**: writing the same id twice converges on one Block instead
  of leaving two paragraphs that mostly agree.

The set lives in module state, which rides on the LLM's environment outside
the message log. Compaction rewrites messages but can't touch it. Blocks
aren't pushed into the conversation. The agent pulls them back, within a
bounded budget.

## Tool surface

| Phase   | Tool            | What it does |
|---------|-----------------|--------------|
| Curate  | `blockWrite`    | Add or replace a Block by id. `supersedes:` retires the Blocks it replaces. |
|         | `blockEdit`     | Exact-match text replacement inside one Block. |
|         | `blockPin`      | Toggle a Block's pin flag without rewriting it. |
|         | `blockDrop`     | Take Blocks out of composition but keep them on record. `forget: true` deletes them. |
| Query   | `orient`        | After compaction, a bounded view of active pinned Blocks (12000 characters by default). |
|         | `blockIndex`    | One line per Block (id, kind, size, tags, flags) under a totals headline. |
|         | `compose`       | Selected Blocks by `ids`/`tags`/`kinds`, with a manifest of what was left out and why. |
| Move    | `exportContext` | Write Markdown, JSON or HTML into the workspace's pending changes. |
|         | `importContext` | Read Blocks back from a workspace path, a git URL, a gist, or another agent's commit (`at:`). |

**Kinds:** `GLOSSARY`, `FACT`, `DECISION`, `DESIGN`, `RESULT`, `QUESTION`,
`NOTE`. `compose` renders them in that order, so definitions come before the
things that use them.

**Questions** get a stable short id, `Q-<n>`, which works anywhere an id
does. A question also carries a priority (`P0`–`P3`), a one-line summary,
what it blocks, and its options with one marked as recommended. You answer a
question by writing the `DECISION` or `FACT` that supersedes it.

**Status:** a Block is *active*, *superseded* (something replaced it) or
*dropped* (it stopped mattering). Inactive Blocks are never composed, but
they are kept and remain readable by id. The reasoning outlives the
conclusion.

## For the agent

The `@agent` system prompt teaches the habits below. The prompt and the
tools both survive compaction.

- **Write as you resolve.** As soon as something future turns will need is
  settled, `blockWrite` it. Record the distilled truth, not the steps that
  led to it.
- **Read narrowly.** Call `orient` first after compaction, then `blockIndex`
  to find ids, then `compose` for the task at hand. Don't reread the whole
  archive every turn.
- **Curate.** Pins are for compact cross-task orientation (current goals,
  constraints, pointers), not for marking importance. Supersede a Block that
  has been contradicted, and drop one that is moot.
- **Delegate the noise.** Give exploration to a sub-agent and `blockWrite`
  only the answer it brings back. A worker's own Blocks come back through
  git: it exports them to `handoff/<name>`, and you run
  `importContext(from: ..., at: <its history>)`.
- **Export before recomposing.** State survives compaction but not
  `install`/`reload`.

Every mutation prints a short confirmation plus the set's headline (counts
and pin cost), so the end of the transcript always shows the set's shape.

## For the human

- **Review in the repo.** `exportContext` (Markdown by default) writes one
  front-matter `.md` per Block under `context/`, ready to commit next to the
  code that motivated it.
- **Read it in a browser.** Export JSON (with a `title`) into its own
  directory and publish it as a gist. Then open:

  ```
  https://vito.github.io/agents/context/v1/?gist=<id>
  https://vito.github.io/agents/context/v1/?gist=<id>&view=questions
  https://vito.github.io/agents/context/v1/?gist=<id>&view=history
  ```

  Update the gist in place (`exportContext(gist: <id>)`) to keep its
  revision history and any Blocks other sessions added.
- **Answer questions.** The questions view lists open questions by priority,
  with their options as radio buttons and a notes box. It builds a prompt
  citing the `Q-` numbers that you paste back to the agent.
- **Offline.** `formats: [HTML], offlineHtml: true` produces self-contained
  pages that work over `file://`.
- **Dashboard.** `dashboard/` is a local, single-user page that shows every
  Context gist you own as a card:

  ```sh
  dagger -m ./context/dashboard call --token=cmd://"gh auth token" \
    serve up --ports=8080:8080
  ```

## Files

- `main.dang`: the `Context` type, its tools, and the agent system prompt.
- `io.dang`: Markdown/JSON formats, plus reading from a workspace path, a
  git URL or a gist.
- `html.dang`, `dynamic.dang`: offline HTML rendering and the JSON-backed
  page shells.
- `render.js`, `interactions.js`, `boot.js`, `context.css`: viewer assets
  shared by exports and the hosted viewer.
- `history.js`, `viewer.html`, `build-viewer.cjs`: the hosted viewer
  (`node context/build-viewer.cjs <out>`).
- `dashboard/`: the gist dashboard module.

## Scope

This module is the *session* half of the
[Context/Blocks design](https://gist.github.com/vito/6c12ba8aff1e3576f9ce2b9d446540f0).
The durable half isn't here: verification of committed context (anchors,
asserts, drift) and the CI checks for it. `exportContext` is the bridge
between the two.

Install it with `dagger install github.com/vito/agents/context`.
