---
name: session-summary
description: Only right before a compaction (end of session / context nearly full — NOT after each release), write an extreme-detail dated session summary to .docs/summaries/ and refresh ONLY the "Where we are" STATE block of .docs/RESUME_PROMPT.md, so a fresh Claude Code context (or the Capy Captain) can pick up exactly where this one left off. Invoke with /session-summary.
---

# Session summary

Captures everything a fresh context needs after compaction. Three outputs:

1. A **new dated summary** in `.docs/summaries/` (never edit old ones; one file per session or big arc).
2. The **"Where we are" STATE block** of `.docs/RESUME_PROMPT.md` — only the text between
   `<!-- STATE:BEGIN … -->` and `<!-- STATE:END -->`. Everything outside the markers is stable; leave it
   alone unless a standing rule or the read list genuinely changed (then say so to James).
3. Refreshed statuses in **`.plans/INDEX.md`** (and the plans whose status changed).

`.docs/` and `.plans/` are gitignored (local only). Running this skill commits nothing and bumps no version.
(The skill FILE itself lives under `.claude/skills/` which IS tracked, but running `/session-summary` only
writes gitignored files.)

## Usage

```
/session-summary [optional focus or slug hint]
```

Run it unprompted only when a compaction is genuinely near (context nearly full / end of session). Never run
it just because a release or phase finished.

## Step 1 — Gather facts (don't write from memory alone)

- `git log --oneline -15`, `git status --short`, `git diff --stat` (uncommitted = in flight).
- `CHANGELOG.md` entries since the previous summary (versions + what each shipped).
- Current version (`apps/*/package.json`, lockstep) and `pnpm check-fast` status.
- `ls .docs/summaries` — find the previous summary to state what this one continues from.
- `.plans/INDEX.md` — which plans are Active/Planned and their statuses; note any that changed this session.
- The auto-memory index `MEMORY.md` (the authoritative project map) — note any new/changed facts to save.
- `ListAgents` — any subagents/crew this session spawned, what each owned, whether it finished.
- What was actually **verified** (check-fast, a real build, a dev boot, a live test, a screenshot) vs only
  written.
- New gotchas, decisions James made (quote the short phrase that defines intent), preferences he expressed,
  ports, DB names, helper scripts created (and where — e.g. the scratchpad), tags cut (or deliberately not).

## Step 2 — Write the summary

Path: `.docs/summaries/YYYY-MM-DD-<kebab-slug-of-main-topics>-v<first>-<last>.md` (date = session start; slug
names the 3–6 main arcs; version range shipped, e.g. `v0_16_0-0_16_10`).

Required sections, in this order (omit one only if truly empty):

```markdown
# Session summary — <start date> → <end date>

<2–5 sentence framing: what this continued from (link the previous summary), the arc of the work, and the
one-line state at the end — including anything IN FLIGHT and uncommitted.>

---

## Versions shipped this session
| Version | What | Tagged? |

## Work progress                      ← by app/area (server, web, tv-web, tv-native, tv-tauri, tv-roku,
                                         desktop, site, mcp): what moved, shipped vs in-progress

## Environment / identities           ← versions/runtimes, ports, DB names, helper scripts + paths,
                                         credential notes (NO secrets), dev servers left running

## Architecture / design changes      ← what was built and WHY (decisions + who decided, alternatives
                                         rejected), with file paths

## Gotchas discovered                 ← numbered; symptom → cause → fix (also save durable ones as memories)

## Workstream log (chronological)     ← numbered arcs; what James asked (quote short intent phrases), what
                                         was done, what broke, how it was verified

## State at end / NEXT STEPS          ← exact uncommitted files, the precise next action, open questions for
                                         James, known gaps still open

## James's preferences observed
```

Style: extreme detail but scannable — tables and short bullets, exact paths and commands. Write what an
engineer (or the Captain) with ZERO context needs to continue without asking James anything. Don't paste
large code.

## Step 3 — Refresh the resume prompt's STATE block

In `.docs/RESUME_PROMPT.md`, replace only the content between the STATE markers with:

```markdown
_Updated YYYY-MM-DD (before a compaction)._
- **Latest summary:** `.docs\summaries\<new file>.md` (read IN FULL). Previous: `<prev file>` (Architecture + Gotchas).
- **Last shipped:** vX.Y.Z (`<hash>`, pushed?); tagged releases vs untagged-on-main.
- **In flight:** <what's mid-way, which agent/crew, done vs not; exact uncommitted files>.
- **Next step:** <the single next concrete action, then what follows>.
- **Open with James:** <questions awaiting his answer>.
```

Keep it to these bullets (≤ ~12 lines). Use Edit on the exact marker block; verify both markers survive.

## Step 3b — Plan statuses

Update `.plans/INDEX.md` (move plans between Active/Planned/Deferred/Done as they changed) and, if a plan
carries a `> Status:` first line, update it too.

## Step 4 — Durable rules

If the session produced a durable rule, preference or gotcha, save it as a **memory** (one fact per file,
indexed in `MEMORY.md`; update rather than duplicate). Never create a CLAUDE.md.

## Step 5 — Confirm

Tell James in 2–3 lines: the summary path, that the RESUME_PROMPT STATE block + `.plans/INDEX.md` are updated,
and that he can compact and paste `.docs/RESUME_PROMPT.md` (everything below its `---`) to resume — in Claude
Code or by handing it to the Capy Captain.

## Do not

- Do NOT rewrite older summaries or the stable parts of the resume prompt.
- Do NOT commit `.docs/` or `.plans/`, and do NOT bump a version for running this skill.
- Do NOT record secrets (passwords, tokens, connection strings with credentials).
- Do NOT write the summary from memory without running Step 1.
