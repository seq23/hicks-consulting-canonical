# Zero paid LLM calls

Owner instruction, 11 Oct 2026: "nothing should be paid … cut the probes and make them free."
Applied to this repository on 26 Oct 2026, through the Search Readiness Checklist (items i3 and
i10). **Nothing paid.**

## What was paid, and what it is now

| Call site | Ran | Model / provider | What it did | Now |
|---|---|---|---|---|
| `scripts/autonomy/lib/llm_provider.mjs` via `scripts/autonomy/run_cycle.mjs` (`autonomy-cycle.yml`, `social-ingestion.yml`) | daily + on dispatch | whatever `secrets.LLM_API_URL` / `secrets.LLM_MODEL` named, OpenAI-compatible **or Anthropic** | drafts structured educational resources and repairs failed drafts | **Free.** Every call goes through `scripts/llm/free_router.mjs`. The models come from the model plan (boss-os `src/shared/models/chains.json`, kind 4) through `search-loop/free-reader`, $0 lanes only; the environment supplies only keys |
| `scripts/search/live_query_observer.mjs` via `npm run autonomy:measure` (`agency-seo-monitor.yml`) | **daily, on a schedule** | OpenRouter **web plugin** pinned to `openai/gpt-4o-mini` | observed which sources search answers cite for the panel queries | **Off.** Records the named stop `PAID_PROBE_DISABLED_BY_OWNER_POLICY` and exits 0. Runs only in `.github/workflows/paid-citation-probe.yml` |
| `scripts/queries/score_discovery_gap.mjs` | daily | none (scores the probe's output) | scored the observation window | Moved into the probe lane, so it never scores a stale window |

The second row is the one that cost money every day. The OpenRouter web plugin bills **per
request** whatever model it carries, so unlike the drafting lane it cannot be made free — it can
only be taken off the schedule and put behind a human.

The first row had not spent anything yet, and was the more dangerous of the two: the model was a
repository secret. Checklist item i3 states it in one line — *if any script can name its own model,
one of them will name a paid one.*

## How free is enforced

- **The model plan is the only model list.** boss-os `src/shared/models/chains.json` (her yes 4 Dec
  2026) names the lanes and models for every repo. This repo reads it at run time through the
  shared reader `search-loop/free-reader` (dependency `github:seq23/search-loop#v1.22.0`), kind 4
  (`public_bulk`, page drafting), and runs only its $0 lanes (Gemini free keys from the plan's key
  pool, OpenRouter `:free` models with `provider.max_price` 0). To change a model, change the plan;
  every site picks it up on its next run.
- **`config/llm_routing.json`** — `policy.max_cost_usd: 0` and `policy.paid_fallback: false`, and
  the register of every paid probe lane, free-router consumer and engine consumer, so the guard
  below has a list to check against rather than a convention to assume. It lists **no models, no
  pricing snapshot and no endpoint**: one coming back is refused.
- **`scripts/llm/free_router.mjs`** — the only code allowed to call a model, a thin call to the
  reader. It refuses to load on a non-$0 policy. A non-zero `usage.cost`, or an answer from a model
  that is not on the plan, throws `PaidCostError` and fails the run loudly. Every call prints a
  `FREE_LLM_RECEIPT` with the outcome, lane, model and attempts — never a key.
  `node scripts/llm/free_router.mjs --check` (keyless) proves the plan reads and kind 4's OpenRouter
  models are still listed at $0.
- **Named stops, exit 0, never a paid fallback:** `NO_FREE_MODEL`, `FREE_MODEL_KEY_MISSING`,
  `MODEL_PLAN_UNREADABLE`. An unreadable plan generates nothing: there is no default model list.
- **The paid lane** calls `paidProbeGate()` and stops with `PAID_PROBE_DISABLED_BY_OWNER_POLICY`
  unless `CONFIRM_PAID=true`, which only `.github/workflows/paid-citation-probe.yml` sets, and only
  when a person dispatches it with `confirm_paid: true` (default false). That workflow has no
  schedule, and a dispatch without the box ticked prints the named stop rather than passing
  silently.
- **Guard:** `_ops/validators/validate_zero_paid_llm.js`, registered in the validation registry and
  in the `all` profile, so it runs on every pull request. It fails on a non-$0 policy, a model list,
  snapshot or endpoint in the config, a router that stops reading the plan through the shared reader
  or names a model of its own, any script calling a provider directly instead of through the
  router, a consumer that stops importing the router, a probe lane with a schedule or without
  `confirm_paid`, any other workflow invoking a probe or setting `CONFIRM_PAID`, a scheduled
  workflow naming a paid model or passing a non-router model key, and `OPENROUTER_API_KEY` given to
  a step that runs no registered free-router consumer. It runs the real router on a stub plan and a
  stubbed provider: every model down must end in `NO_FREE_MODEL`, no key in
  `FREE_MODEL_KEY_MISSING` with no network call, an unreadable plan in `MODEL_PLAN_UNREADABLE`, and
  a reported cost or an off-plan model must throw `PaidCostError`. It also fails if this document or
  the "nothing paid" line in `CLAUDE.md` goes missing — a cost rule nothing reads is a wish.

## If you need a paid call

You almost certainly do not. If a measurement genuinely cannot be made any other way, add it to
`paid_probe_lanes` in `config/llm_routing.json`, give it its own dispatch-only workflow with a
`confirm_paid` input defaulting to false, and call `paidProbeGate()` before the request. Never add
a paid fallback to the router, and never put a probe lane on a schedule.
- **Engine consumers** (`config/llm_routing.json` `engine_consumers`, 3 Nov 2026): `scripts/publishing/write_calendar_slots.mjs` runs the shared search-loop engine's writer in-process, checked out at `seq23/search-loop@v1`, whose lanes are $0 only with no paid fallback; `_ops/validators/validate_zero_paid_llm.js` allows its model keys only in that step of a workflow that pins the engine at v1.
