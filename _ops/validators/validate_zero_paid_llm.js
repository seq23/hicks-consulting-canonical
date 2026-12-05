#!/usr/bin/env node
'use strict';
/**
 * Zero-paid-LLM guard. Owner policy, 11 Oct 2026: "nothing should be paid ...
 * cut the probes and make them free."
 *
 * Ported here on 26 Oct 2026 from horse-legal-guide-velocity, where it has run
 * since 11 Oct, for the owner's Search Readiness Checklist items i3 and i10.
 * This repo had neither a routing config nor a router: scripts/autonomy/lib/
 * llm_provider.mjs POSTed to whatever LLM_API_URL / LLM_MODEL named, and the
 * DAILY agency-seo-monitor schedule ran OpenRouter's per-request-billed web
 * plugin pinned to openai/gpt-4o-mini. Checklist item i3 states the defect in
 * one line: if any script can name its own model, one of them will name a
 * paid one.
 *
 * Fails red when:
 *   A. config/llm_routing.json allows cost / paid fallback, or lists models, a
 *      pricing snapshot or an endpoint of its own (models come only from the
 *      model plan, boss-os chains.json, read by search-loop/free-reader), or the
 *      router stops reading the plan through that reader;
 *   B. any script talks to a model provider directly instead of through the
 *      free router - unless it is a registered paid probe lane that carries
 *      paidProbeGate / paid_probe_gate;
 *   C. a free-router consumer stops importing the router;
 *   D. a probe lane workflow has a schedule, lacks confirm_paid (default
 *      false), or lacks the refusing named-stop step; any other workflow
 *      invokes a probe script or sets CONFIRM_PAID;
 *   E. a scheduled workflow passes a model key other than OPENROUTER_API_KEY
 *      and the vetted no-billing Gemini key (secrets.SEARCH_LOOP_GEMINI_API_KEY
 *      as GEMINI_API_KEY, the model plan's geminiKeyPool name), or passes either
 *      anywhere but a step that runs a registered free-router consumer or the
 *      search-loop engine.
 *   F. the real router, on a stub plan and a stubbed provider, does not end in
 *      the named stops (NO_FREE_MODEL, FREE_MODEL_KEY_MISSING,
 *      MODEL_PLAN_UNREADABLE), or does not throw PaidCostError on a reported
 *      cost or an answer from a model off the plan.
 * Usage: node validate_zero_paid_llm.js [repo-root]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(process.argv[2] || process.cwd());
const problems = [];
const fail = (m) => problems.push(m);
const rel = (p) => path.relative(ROOT, p);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));

const PROVIDER_URL = /openrouter\.ai\/api|generativelanguage\.googleapis\.com|api\.openai\.com\/v1|api\.anthropic\.com|api\.perplexity\.ai/;
const PAID_MODEL_SLUG = /\b(anthropic\/claude[\w.-]*|openai\/gpt[\w.-]*|google\/gemini[\w.-]*|perplexity\/[\w.-]+)\b/;
const OTHER_MODEL_KEYS = /\b(GEMINI_API_KEY|GOOGLE_GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|PERPLEXITY_API_KEY)\b/;
const ROUTERS = ['scripts/llm/free_router.mjs', 'scripts/llm/free_router.js', 'scripts/llm/free_router.py'];

// ---------------------------------------------------------------- A. config
let cfg = null;
try { cfg = JSON.parse(read('config/llm_routing.json')); } catch (e) { fail(`config/llm_routing.json unreadable: ${e.message}`); }
if (cfg) {
  const pol = cfg.policy || {};
  if (pol.max_cost_usd !== 0) fail('policy.max_cost_usd must be exactly 0');
  if (pol.paid_fallback !== false) fail('policy.paid_fallback must be false');
  // Models come only from the model plan (boss-os src/shared/models/chains.json), read by
  // search-loop/free-reader. A model list, pricing snapshot or endpoint here would be a
  // second source of model truth: refused.
  for (const k of ['models', 'free_models', 'pricing_snapshot', 'endpoint']) if (k in cfg) fail(`config/llm_routing.json lists "${k}": the model plan is the only model list; remove it`);
}
const lanes = (cfg && cfg.paid_probe_lanes) || [];
const consumers = (cfg && cfg.free_router_consumers) || [];
for (const r of ROUTERS.filter(exists)) {
  const src = read(r);
  if (!/from 'search-loop\/free-reader'/.test(src)) fail(`${r} does not read the model plan through search-loop/free-reader`);
  if (PROVIDER_URL.test(src) || /['"][\w.-]+\/[\w.-]+:free['"]/.test(src)) fail(`${r} names a provider endpoint or model of its own; the model plan is the only model list`);
}
if (!ROUTERS.some(exists)) fail('no free router found under scripts/llm/');

// ------------------------------------------------------- B/C. script scan
const SCAN_DIRS = ['scripts', 'distribution_scripts', '.github/scripts', '_ops', 'functions'];
const files = [];
const walk = (d) => {
  if (!exists(d)) return;
  for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(c?js|mjs|py|sh|ts)$/.test(e.name)) files.push(p);
  }
};
SCAN_DIRS.forEach(walk);
const laneScripts = new Set(lanes.map((l) => l.script));
for (const f of files) {
  if (ROUTERS.includes(f) || /validate_zero_paid_llm/.test(f) || /(^|\/)tests?\//.test(f) || /test_[^/]*$/.test(f)) continue;
  const src = read(f);
  if (!PROVIDER_URL.test(src)) continue;
  // Naming the endpoint is not calling it. Several validators PIN the provider
  // URL as a string they assert on - validate_search_intelligence_contract.js
  // exists to require that the observer uses OpenRouter - and flagging those
  // would make this guard argue with the repo's other guards. A caller also
  // issues a request, so require both.
  if (!/\bfetch\s*\(|\brequests\.(get|post)\(|\bcurl\b|\bhttpx\b|\burllib\b/.test(src)) continue;
  if (laneScripts.has(f)) continue;
  fail(`${f} calls a model provider directly; route it through scripts/llm/free_router or register it as a paid probe lane`);
}
for (const l of lanes) {
  if (!exists(l.script)) { fail(`probe lane script missing: ${l.script}`); continue; }
  if (!/paidProbeGate\(|paid_probe_gate\(/.test(read(l.script))) fail(`probe lane ${l.script} has no paid-probe gate`);
}
for (const c of consumers) {
  if (!exists(c.script)) { fail(`free-router consumer missing: ${c.script}`); continue; }
  const src = read(c.script);
  if (!/free_router/.test(src)) fail(`free-router consumer ${c.script} does not use the free router`);
  if (PROVIDER_URL.test(src)) fail(`free-router consumer ${c.script} also calls a provider directly`);
}

// ------------------------------------------------------------ D/E. workflows
const wfDir = '.github/workflows';
const wfs = exists(wfDir) ? fs.readdirSync(path.join(ROOT, wfDir)).filter((f) => /\.ya?ml$/.test(f)).map((f) => `${wfDir}/${f}`) : [];
const pkgScripts = exists('package.json') ? (JSON.parse(read('package.json')).scripts || {}) : {};
const aliasesFor = (script) => Object.entries(pkgScripts).filter(([, v]) => String(v).includes(script)).map(([k]) => k);
const invokes = (text, script) => text.includes(script) || aliasesFor(script).some((a) => new RegExp(`npm run ${a.replace(/[:.]/g, '\\$&')}(\\s|$|")`, 'm').test(text));
const laneWorkflows = new Set(lanes.map((l) => l.workflow));
const consumerTokens = [...ROUTERS, ...consumers.flatMap((c) => [c.script, ...(c.invoked_by || [])])];
// Scripts that run the shared search-loop engine's own writer in-process (owner ruling 3 Nov 2026:
// the Hicks calendar is written by the engine's writer). Allowed only in a workflow that checks the
// engine out pinned at v1 (seq23/search-loop), whose lanes refuse anything but $0 models, and only in
// the step that runs that script.
const engineConsumers = (cfg && cfg.engine_consumers) || [];
for (const c of engineConsumers) if (!exists(c.script)) fail(`engine consumer missing: ${c.script}`);
const ENGINE_CHECKOUT = /^\s+repository:\s*seq23\/search-loop\s*\n\s+ref:\s*v1(?:\.\d+){0,2}\s*$/m;

// A job that is nothing but a call to the shared search-loop engine, with the key inside that
// job's secrets: block. The engine ref is a v1 tag or a full 40-character commit sha of
// seq23/search-loop's own workflow (boss-os #574 pins callers that way; a sha is stricter than a
// moving tag). Any other repo, workflow path, branch name or short sha is not the engine.
const ENGINE_WORKFLOW = 'seq23\\/search-loop\\/\\.github\\/workflows\\/search-loop\\.yml';
const ENGINE_CALL = new RegExp(`^\\s+uses:\\s*${ENGINE_WORKFLOW}@(?:v1(?:\\.\\d+){0,2}|[0-9a-f]{40})\\s*$`);
const ENGINE_CALLER = new RegExp(`^\\s+uses:\\s*${ENGINE_WORKFLOW}@(?:v\\d+(?:\\.\\d+){0,2}|[0-9a-f]{40})\\s*$`, 'm');
function isEngineCall(lines, i) {
  const ind = lines[i].search(/\S/);
  let secretsLine = -1;
  for (let j = i - 1; j >= 0; j--) {
    const t = lines[j];
    if (!t.trim()) continue;
    if (t.search(/\S/) < ind) { if (/^\s+secrets:\s*$/.test(t)) secretsLine = j; break; }
  }
  if (secretsLine < 0) return false;
  const jobInd = lines[secretsLine].search(/\S/);
  for (let j = secretsLine - 1; j >= 0; j--) {
    const t = lines[j];
    if (!t.trim()) continue;
    if (t.search(/\S/) < jobInd) return false;
    if (t.search(/\S/) === jobInd && /^\s+(steps|run):/.test(t)) return false;
    if (t.search(/\S/) === jobInd && ENGINE_CALL.test(t)) return true;
  }
  return false;
}

function stepOf(lines, i) {
  const ind = lines[i].search(/\S/);
  let stepsLine = -1;
  for (let j = i; j >= 0; j--) if (/^\s*steps:\s*$/.test(lines[j])) { stepsLine = j; break; }
  if (stepsLine < 0) return null;
  for (let j = i; j > stepsLine; j--) {
    const m = /^(\s*)- /.exec(lines[j]);
    if (m && m[1].length < ind) {
      if (lines.slice(stepsLine + 1, j).some((l) => /^\s{2}\S[^:]*:\s*$/.test(l))) return null;
      let k = j + 1;
      while (k < lines.length && !(lines[k].trim() && lines[k].search(/\S/) <= m[1].length)) k++;
      return lines.slice(j, k).join('\n');
    }
  }
  return null;
}

// The model plan's gemini_free lane is $0 only with the vetted no-billing key: the one line
// `GEMINI_API_KEY: ${{ secrets.SEARCH_LOOP_GEMINI_API_KEY }}`, in an engine caller or inside a step
// that runs a registered free-router consumer. Any other Gemini/OpenAI/Anthropic/Perplexity key
// (secrets.GEMINI_API_KEY included: it is not the vetted key), or that line in any other step, is
// returned as the offending key name.
const VETTED_GEMINI = /^\s+GEMINI_API_KEY:\s*\$\{\{\s*secrets\.SEARCH_LOOP_GEMINI_API_KEY\s*\}\}\s*$/;
const runsConsumer = (step) => Boolean(step) && consumerTokens.some((t) => invokes(step, t) || step.includes(t));
function nonRouterKey(text, engineCaller) {
  const lines = text.split('\n');
  const kept = lines.filter((l, i) => !(VETTED_GEMINI.test(l) && (engineCaller || runsConsumer(stepOf(lines, i))))).join('\n');
  const m = kept.match(OTHER_MODEL_KEYS);
  return m ? m[1] : null;
}

// Gemini-key self-test: the real nonRouterKey() on synthetic steps, so a rule loosened to the
// unvetted secret or to any step (or tightened so the drafting lane loses its plan key) fails.
{
  const step = (run, secret) => ['jobs:', '  a:', '    steps:', `      - run: ${run}`, '        env:', `          GEMINI_API_KEY: \${{ secrets.${secret} }}`].join('\n');
  const consumerRun = consumerTokens.find((t) => /\.m?js$/.test(t)) ? `node ${consumerTokens.find((t) => /\.m?js$/.test(t))}` : null;
  if (!consumerRun) fail('gemini-key self-test: no registered free-router consumer to test with');
  else {
    const cases = [
      [step(consumerRun, 'SEARCH_LOOP_GEMINI_API_KEY'), false, null],
      [step(consumerRun, 'GEMINI_API_KEY'), false, 'GEMINI_API_KEY'],
      [step('npm run build', 'SEARCH_LOOP_GEMINI_API_KEY'), false, 'GEMINI_API_KEY'],
      [step('npm run build', 'SEARCH_LOOP_GEMINI_API_KEY'), true, null],
    ];
    for (const [text, eng, want] of cases) {
      const got = nonRouterKey(text, eng);
      if (got !== want) fail(`gemini-key self-test: expected ${want} for ${text.split('\n')[3].trim()} / ${text.split('\n')[5].trim()} (engine ${eng}), got ${got}`);
    }
  }
}

// Engine-ref self-test: the real isEngineCall() and ENGINE_CALLER on synthetic callers, so a
// rule loosened to another repo, path, branch or short sha (or tightened back to tags only) fails.
{
  const SHA = '56a1b11eb0262dd00dd4c379db7ff45dfebde4b6';
  const W = 'seq23/search-loop/.github/workflows/search-loop.yml';
  const cases = [
    [`${W}@${SHA}`, true], [`${W}@v1`, true], [`${W}@v1.12.0`, true],
    [`seq23/other-loop/.github/workflows/search-loop.yml@${SHA}`, false],
    [`seq23/search-loop/.github/workflows/other.yml@${SHA}`, false],
    [`${W}@main`, false], [`${W}@${SHA.slice(0, 12)}`, false], [`${W}@${SHA}0`, false],
  ];
  for (const [ref, want] of cases) {
    const lines = ['jobs:', '  search-loop:', `    uses: ${ref}`, '    secrets:', '      OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}'];
    if (isEngineCall(lines, 4) !== want) fail(`engine-ref self-test: isEngineCall should be ${want} for ${ref}`);
    if (ENGINE_CALLER.test(lines.join('\n')) !== want) fail(`engine-ref self-test: ENGINE_CALLER should be ${want} for ${ref}`);
  }
}

for (const wf of wfs) {
  const text = read(wf);
  const scheduled = /^\s*schedule:/m.test(text);
  const isLane = laneWorkflows.has(wf);
  if (isLane) {
    if (scheduled) fail(`${wf} is a paid probe lane and has a schedule`);
    const lns = text.split('\n');
    const ci = lns.findIndex((l) => /^\s+confirm_paid:\s*$/.test(l));
    const block = ci < 0 ? [] : lns.slice(ci + 1, ci + 7).filter((l, k, arr) => arr.slice(0, k + 1).every((x) => x.search(/\S/) > lns[ci].search(/\S/) || !x.trim()));
    if (!block.some((l) => /^\s+default:\s*false\s*$/.test(l))) fail(`${wf} lacks a confirm_paid input defaulting to false`);
    if (!/NAMED_STOP: PAID_PROBE_DISABLED_BY_OWNER_POLICY/.test(text) || !/inputs\.confirm_paid/.test(text)) fail(`${wf} lacks the step that refuses with a named stop unless confirm_paid is true`);
    continue;
  }
  for (const l of lanes) if (invokes(text, l.script)) fail(`${wf} invokes probe lane ${l.script}; only its confirm_paid workflow may`);
  if (/CONFIRM_PAID/.test(text)) fail(`${wf} sets CONFIRM_PAID outside a probe lane workflow`);
  if (!scheduled) continue;
  if (PAID_MODEL_SLUG.test(text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'))) fail(`${wf} is scheduled and names a paid model (${text.match(PAID_MODEL_SLUG)[1]})`);
  const engineCheckout = ENGINE_CHECKOUT.test(text) && engineConsumers.some((c) => invokes(text, c.script));
  const engineCaller = engineCheckout || ENGINE_CALLER.test(text);
  const badKey = nonRouterKey(text, engineCaller);
  if (badKey) fail(`${wf} is scheduled and passes a non-router model key (${badKey})`);
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (!/OPENROUTER_API_KEY/.test(line) || /^\s*#/.test(line)) return;
    const step = stepOf(lines, i);
    // The one job-level exception: the shared search-loop engine, pinned @v1,
    // takes the key as a reusable-workflow secret. The engine itself refuses any
    // routing file without max_cost_usd 0 and fallback_to_paid false and fails
    // loud on a non-zero usage.cost, so the key still only reaches $0 models.
    if (!step && isEngineCall(lines, i)) return;
    if (!step) { fail(`${wf}:${i + 1} passes OPENROUTER_API_KEY at job/workflow level; scope it to the free-router step`); return; }
    if (engineCheckout && engineConsumers.some((c) => invokes(step, c.script) || step.includes(c.script))) return;
    if (!consumerTokens.some((t) => invokes(step, t) || step.includes(t))) fail(`${wf}:${i + 1} passes OPENROUTER_API_KEY to a step that runs no registered free-router consumer`);
  });
}

// ------------------------------------------------- F. router behaviour
// The real router and the real shared reader, on a stub plan and a stubbed provider, so
// these cases never depend on the network.
async function routerCases() {
  const router = await import(require('url').pathToFileURL(path.join(ROOT, 'scripts/llm/free_router.mjs')).href);
  const { resetFreeReader } = await import('search-loop/free-reader');
  const { freeChat, PaidCostError, checkPlan, testSeam, policyErrors } = router;
  const FREE = 'test/free-model:free';
  const plan = {
    version: 1, cooldownMinutes: 1, geminiKeyPool: ['ZP_TEST_GEMINI_KEY'],
    models: { gemini_free: ['gemini-test'], openrouter_free: [FREE], workers_ai: '@cf/test' },
    lanes: { gemini_free: { pay: 'free' }, openrouter_free: { pay: 'free' }, claude_api: { pay: 'capped' } },
    kinds: { 4: { name: 'public_bulk', order: [{ lane: 'gemini_free' }, { lane: 'openrouter_free' }, { lane: 'claude_api' }] } },
  };
  const env = { OPENROUTER_API_KEY: 'k' };
  const messages = [{ role: 'user', content: 'x' }];
  const resp = (status, body) => async () => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
  const quiet = async (fn) => { const { log, error } = console; console.log = () => {}; console.error = () => {}; try { return await fn(); } finally { console.log = log; console.error = error; } };
  const run = (o) => quiet(() => { resetFreeReader(); return freeChat({ messages, root: ROOT, plan, env, log: () => {}, ...o }); });
  const calls = [];
  const down = async (url) => { calls.push(String(url)); return { ok: false, status: 503, headers: new Headers(), json: async () => ({ error: { message: 'down' } }), text: async () => '{}' }; };
  const r1 = await run({ fetchImpl: down });
  if (r1.ok !== false || r1.stop !== 'NO_FREE_MODEL') fail(`router: every free model down did not end in NAMED_STOP NO_FREE_MODEL (got ${r1.ok} ${r1.stop})`);
  if (!calls.length || calls.some((u) => new URL(u).hostname !== 'openrouter.ai')) fail(`router: called something other than the plan's $0 OpenRouter lane: ${calls.join(', ') || 'nothing'}`);
  let threw = false;
  try { await run({ fetchImpl: resp(200, { model: FREE, choices: [{ message: { content: 'hi' } }], usage: { cost: 0.0003 } }) }); } catch (e) { threw = e instanceof PaidCostError; }
  if (!threw) fail('router: a non-zero reported cost did not throw PaidCostError');
  threw = false;
  try { await run({ fetchImpl: resp(200, { model: 'openai/gpt-4o-mini', choices: [{ message: { content: 'hi' } }], usage: { cost: 0 } }) }); } catch (e) { threw = e instanceof PaidCostError; }
  if (!threw) fail('router: an answer from a model off the plan did not throw PaidCostError');
  const ok = await run({ fetchImpl: resp(200, { model: FREE, choices: [{ message: { content: 'hi' } }], usage: { cost: 0 } }) });
  if (ok.ok !== true || ok.model !== FREE || ok.lane !== 'openrouter_free' || ok.content !== 'hi') fail('router: a $0 answer from the plan was not returned as ok');
  let fetched = false;
  const nokey = await run({ env: {}, fetchImpl: async () => { fetched = true; return {}; } });
  if (nokey.ok !== false || nokey.stop !== 'FREE_MODEL_KEY_MISSING' || fetched) fail(`router: no key did not end in NAMED_STOP FREE_MODEL_KEY_MISSING without a network call (got ${nokey.stop}, fetched=${fetched})`);
  const noplan = await quiet(() => { resetFreeReader({ plan: true }); return freeChat({ messages, root: ROOT, env, log: () => {}, fetchImpl: async () => { throw new Error('offline'); } }); });
  if (noplan.ok !== false || noplan.stop !== 'MODEL_PLAN_UNREADABLE') fail(`router: an unreadable model plan did not end in NAMED_STOP MODEL_PLAN_UNREADABLE (got ${noplan.ok} ${noplan.stop})`);
  const priced = await checkPlan({ check: async () => { throw new Error('offline'); } });
  if (priced.state !== 'FAIL') fail('router: an unreadable plan check counted as free');
  for (const bad of [{ policy: { max_cost_usd: 0.01, paid_fallback: false } }, { policy: { max_cost_usd: 0, paid_fallback: true } }, { policy: { max_cost_usd: 0, paid_fallback: false }, models: ['openai/gpt-4o-mini'] }]) {
    if (!policyErrors(bad).length) fail(`router: policy ${JSON.stringify(bad)} was accepted`);
  }
  threw = false;
  try { testSeam({ FREE_ROUTER_TEST_ENDPOINT: 'https://openrouter.ai/api/v1/chat/completions' }); } catch { threw = true; }
  if (!threw) fail('router: a non-loopback FREE_ROUTER_TEST_ENDPOINT was accepted');
  return 9;
}

routerCases().catch((e) => { fail(`router behaviour cases crashed: ${e.message}`); return 0; }).then((cases) => {
  if (problems.length) {
    const { fail: emit } = require('../validation/protocol');
    emit([`ZERO PAID LLM: ${problems.length} problem(s).`, ...problems.map((p) => `- ${p}`)].join('\n'));
  }
  console.log(`zero-paid-llm OK: models from the model plan (kind 4) via search-loop/free-reader, ${cases} router cases, ${lanes.length} probe lane(s) dispatch-only behind confirm_paid, ${consumers.length} free-router consumer(s), ${engineConsumers.length} engine consumer(s), ${files.length} scripts and ${wfs.length} workflows scanned.`);
});
