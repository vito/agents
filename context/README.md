# context

A session's working truth as a set of **Blocks**, held in module state
*beside* the agent's conversation, not inside it, and published to a gist
for humans to read, answer and resume from.

```sh
dagger install github.com/vito/agents/context
```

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

## For the human: the gist loop

A Context lives in a gist, not in the repo. The gist keeps it out of the
project's history, but it can still be linked, has its own revisions, and
any later session can pick it up again.

1. **Publish.** Ask the agent to publish its Context. It exports JSON into
   a scratch directory of its own and syncs that directory to a gist with
   whatever gist tool it has (`gistSync`, `gh gist create`, ...). The
   directory is only staging for the gist, so don't commit it.

   ```
   exportContext(formats: [JSON], path: "tmp/context", title: "<what it explains>")
   ```

   A new gist needs a `title` that names the task, branch or PR. Gists are
   secret by default, so anyone with the link can read them but they aren't
   listed.

2. **Read.** Open the hosted viewer:

   ```
   https://vito.github.io/agents/context/v1/?gist=<id>
   https://vito.github.io/agents/context/v1/?gist=<id>&view=questions
   https://vito.github.io/agents/context/v1/?gist=<id>&view=history
   ```

   The main page shows "At a glance" (the Blocks named in `lead:`), open
   questions, kind and tag filters, and every Block as a card. The history
   view shows each revision of the gist, what changed between revisions,
   and how to revert to one.

3. **Answer.** The questions view lists open questions by priority, with
   their options as radio buttons and a notes box. It builds a prompt
   citing `Q-` numbers that you paste back to the agent. The agent records
   each answer as a `DECISION` that supersedes the question.

4. **Update in place.** The agent re-exports with `gist: <id>` and syncs to
   the same gist, so the URL and revision history stay the same. The export
   starts from the gist's current files. That keeps its title, viewer
   settings, Q-number high-water mark, and any Blocks other sessions wrote
   there. It warns before overwriting a Block whose gist copy differs.

5. **Resume.** In a fresh session, or after `install`/`reload` (which reset
   module state), run:

   ```
   importContext(from: "<gist id or URL>")
   ```

   This brings the Blocks back with their statuses and Q-numbers.
   `https://gist.github.com/<id>#<revision>` imports an older revision.
   `onConflict: KEEP | REPLACE` decides what happens when the session
   already holds an id.

6. **Browse them all.** `dashboard/` is a local, single-user page that
   shows every Context gist you own as a card, secret gists included. It
   uses your token from `gh`, which stays on the server side:

   ```sh
   dagger -m github.com/vito/agents/context/dashboard call \
     --token=cmd://"gh auth token" serve up --ports=8080:8080
   ```

Other formats exist for edge cases. `formats: [HTML], offlineHtml: true`
writes self-contained pages that work over `file://`, and `MARKDOWN` writes
one front-matter file per Block.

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
| Move    | `exportContext` | Stage `context.json` in pending changes, ready to publish as a gist. `gist:` refreshes an existing one. |
|         | `importContext` | Load Blocks from a gist (at any revision), a git URL, a workspace path, or another agent's commit (`at:`). |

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
  its sandboxed git history: it exports them to `handoff/<name>`, and you
  run `importContext(from: ..., at: <its history>)`. Leave that commit out
  when you harvest the worker's code.
- **Publish before recomposing.** State survives compaction but not
  `install`/`reload`, so push it to the gist first.

Every mutation prints a short confirmation plus the set's headline (counts
and pin cost), so the end of the transcript always shows the set's shape.

## Files

- `main.dang`: the `Context` type, its tools, and the agent system prompt.
- `io.dang`: JSON/Markdown formats, plus reading from a gist, a git URL or
  a workspace path.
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
The durable half isn't here: verification of context against the code
(anchors, asserts, drift) and the CI checks for it.
