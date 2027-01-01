# Airwave Review

A self-run pull request reviewer. `.github/workflows/pr-review.yml` runs Claude Code through [`anthropics/claude-code-action`](https://github.com/anthropics/claude-code-action) on the maintainer's Claude subscription, and posts the result as the **Airwave Review** GitHub App in the same shape CodeRabbit uses on this repo: a walkthrough comment updated in place, a check run, one review with an architecture and security section, and inline comments with severity, category, suggested fixes and a prompt for AI agents.

## When it runs

- Once, when a pull request is opened ready for review or a draft is marked ready.
- Again only when a maintainer (owner, member or collaborator with write access) comments `@claude review`. Any text after the phrase is passed to the reviewer as a note.
- Never on pushes, and never on pull requests from forks.
- Never for bots, except the Capy App (`capy-ai[bot]`): a pull request it opens ready or marks ready is reviewed like a maintainer's.

A re-review focuses new findings on the commits since the last reviewed one, and resolves its own earlier threads that the code now fixes (or that a maintainer reply settled).

## Model and effort

A review started by the pull request itself (opened ready, or marked ready) runs at the initial effort the first time; an `@claude review` comment, or a pull request marked ready again after an earlier review, runs at the follow-up effort. The defaults come from these repository variables, with the workflow's fallbacks in brackets:

| Variable | Default |
| :- | :- |
| `AIRWAVE_REVIEW_MODEL` | `claude-opus-5-5` |
| `AIRWAVE_REVIEW_EFFORT_INITIAL` | `xhigh` |
| `AIRWAVE_REVIEW_EFFORT_FOLLOWUP` | `high` |

Override them for one run with the *model* and *effort* inputs of **Run workflow**, or in the comment: `@claude review effort=xhigh model=claude-sonnet-5-6 <note>`. The `key=value` words must follow the phrase directly. Effort is one of `low`, `medium`, `high`, `xhigh`, `max`; the model must be one of `MODELS` in `review.mjs`. Anything else is ignored with a warning and the default is used. The walkthrough's review info and the check summary show the model and effort each review ran with.

## Files

| File | Purpose |
| :- | :- |
| `prompt.md` | Review instructions and the repository rules the reviewer enforces. |
| `schema.json` | Structured output Claude must return. Keep it free of single quotes. |
| `review.mjs` | Trusted Node script: posts the in-progress status, gathers context, renders and posts the review, resolves threads, completes the check. |
| `app-manifest.json`, `create-app.html` | GitHub App manifest and a one-click page to create the App. |
| `assets/` | Avatar and the in-progress animation. |

The workflow has three jobs. **prepare** checks the trigger and posts the check run and the in-progress comment. **review** runs Claude with read-only tools and the read-only job token, and hands over only its JSON result. **post** runs on a fresh runner that never ran Claude or checked out the pull request head, mints the App token and posts the review. (On a ready-for-review trigger its scripts still come from the pull request's merge commit, like any `pull_request` workflow.) The App has contents write only because GitHub requires it to resolve review threads; a separate token with that permission is minted only in the post job, just for resolving threads.

Before Claude starts, the review job replaces the pull request's agent configuration (`CLAUDE.md`, `AGENTS.md` and `CLAUDE.local.md` at any depth, `.claude/` directories, and `.mcp.json`, `.claude.json`, `.gitmodules`, `.ripgreprc`, `.husky` at the root) with the default branch's copies, on every trigger, so the pull request cannot instruct or configure its reviewer. On pull request events claude-code-action then restores the root paths from the pull request's base branch; for a stacked pull request that is the parent branch, but on those events the pull request's own workflow runs anyway.

On a comment trigger, the workflow, prompt and script come from the default branch, so a pull request cannot change how it is reviewed. On a ready-for-review trigger they come from the pull request, as with any `pull_request` workflow, which is why only same-repository pull requests run.

To try it without posting anything, use **Actions → Airwave Review → Run workflow** with a pull request number and *dry run* ticked: the rendered walkthrough, review and inline comments appear in the run summary. (GitHub shows that button once the workflow is on the default branch.) The script also runs locally with `DRY_RUN=1`, and `node --test .github/review/review.test.mjs` runs its tests against a mock GitHub API (run them by hand; no workflow runs them). Dry runs get their own concurrency group, so they never replace a queued review.

## One-time setup

1. **Create the App.** Open `create-app.html` in a browser signed in as Quixomatic and press *Create GitHub App*, then confirm the name on GitHub. GitHub redirects to the repository with `?code=…` in the address bar.
2. **Store its credentials** (within an hour of step 1), replacing `CODE`:

   ```sh
   (umask 077; app=$(mktemp); trap 'rm -f "$app"' EXIT
   gh api -X POST /app-manifests/CODE/conversions > "$app"
   gh variable set AIRWAVE_REVIEW_CLIENT_ID --repo Quixomatic/Airwave --body "$(jq -r .client_id "$app")"
   jq -r .pem "$app" | gh secret set AIRWAVE_REVIEW_PRIVATE_KEY --repo Quixomatic/Airwave
   jq -r .html_url "$app")
   ```
3. **Install it** on Quixomatic/Airwave only: open the App's page, choose *Install App*, then *Only select repositories*.
4. **Set the avatar:** on the App's settings page, upload `assets/avatar.png` under *Display information*.
5. **App created before contents write was added?** On the App's *Permissions & events* page set Contents to *Read and write*, save, then accept the updated permissions on the installation. Without it, reviews still post but earlier threads are not resolved.
6. **Connect Claude:** run `claude setup-token` locally, then `gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo Quixomatic/Airwave` and paste the token at the prompt.
7. **Optional fallback:** run `claude setup-token` signed in to a second subscription, then `gh secret set CLAUDE_CODE_OAUTH_TOKEN_FALLBACK --repo Quixomatic/Airwave`.

## Limits

- Reviews use the maintainer's Claude subscription and count against its usage limits, shared with interactive Claude Code use. When a review stops on a usage or rate limit and `CLAUDE_CODE_OAUTH_TOKEN_FALLBACK` is set, the review job runs Claude once more with that token. `review.mjs limit` decides from the fields Claude Code sets on the result (`is_error` with `api_error_status` 429 or `api_error_type` `rate_limit_error`) or on its last assistant message (`error: "rate_limit"`); any other failure fails as before. Set the repository variable `AIRWAVE_REVIEW_TOKEN_ORDER` to `fallback-first` while the primary is known to be drained. The review info, the check summary, the comment footer and the run summary name the token used (primary or fallback), never its value. A run that hits the limit on every token fails, marks the check as failed and says so in the walkthrough comment; comment `@claude review` to retry later.
- The OAuth token from `claude setup-token` belongs to one person's subscription. Use it only on repositories that person runs; for shared or team use, switch to an API key (`anthropic_api_key`).
- Reviews take several minutes on large pull requests. Each Claude attempt times out after 40 minutes, and the review job after 90 (room for one retry).
