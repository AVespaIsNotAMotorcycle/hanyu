// Evaluates the conversation partner (offline; ANTHROPIC_API_KEY in .env).
//
//   npm run conversations:eval-partner [-- --per-level 4] [--exchanges 4]
//                                      [--max-cost 1.5] [--scenario c1-0001,...]
//
// Plays simulated conversations (a Haiku learner with a synthetic vocabulary
// at each scenario's level) against the real partner and writes the metrics
// to data/conversation-evals/results/. Run it after changing the partner's
// prompt, tools, or model (PARTNER_PROMPT_VERSION).

import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import {
  ANALYST_MODEL,
  HSK_LEVELS,
  PARTNER_MODEL,
  PARTNER_PROMPT_VERSION,
  type JsonLlm,
} from '@hanyu/shared';
import { anthropicChat } from '../conversation/anthropicChat.js';
import {
  EXCHANGES,
  loadEvalContent,
  partnerMetrics,
  runScenario,
  SIMULATOR_MODEL,
  writePartnerResults,
  type ScenarioOutcome,
} from '../eval/partnerEval.js';

const { values } = parseArgs({
  options: {
    'per-level': { type: 'string', default: '4' },
    exchanges: { type: 'string', default: String(EXCHANGES) },
    'max-cost': { type: 'string', default: '1.5' },
    scenario: { type: 'string' },
  },
});
const perLevel = Number(values['per-level']);
const exchanges = Number(values.exchanges);
const maxCost = Number(values['max-cost']);
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is not set (see .env.example).');
  process.exit(1);
}

const client = new Anthropic();
const json: JsonLlm = { create: (params) => client.messages.create(params) };
const models = {
  partner: anthropicChat(client),
  simulator: json,
  analyst: json,
};
const evalContent = loadEvalContent();

const wanted = values.scenario?.split(',').map((id) => id.trim());
const chosen = wanted
  ? evalContent.scenarios.filter((s) => wanted.includes(s._id))
  : HSK_LEVELS.flatMap((level) =>
      evalContent.scenarios.filter((s) => s.level === level).slice(0, perLevel),
    );

console.log(
  `Partner ${PARTNER_MODEL}, prompt v${PARTNER_PROMPT_VERSION}: ${chosen.length} scenarios × ${exchanges} exchanges`,
);
const outcomes: ScenarioOutcome[] = [];
let spent = 0;
for (const scenario of chosen) {
  // A scenario costs about 5 cents; stop before passing the cap.
  if (spent + 0.08 > maxCost) {
    console.log(`Stopped: the next scenario could pass the $${maxCost} cap.`);
    break;
  }
  const outcome = await runScenario(scenario, evalContent, models, exchanges);
  outcomes.push(outcome);
  spent += outcome.costUsd;
  const used = outcome.grammar.filter(
    (g) => g.outcome !== 'not-attempted',
  ).length;
  const worst = Math.min(...outcome.turns.map((t) => t.score.learnedShare), 1);
  console.log(
    `  ${scenario._id.padEnd(8)} ${outcome.failed ? `FAILED: ${outcome.failed}` : `grammar ${used}/${outcome.grammar.length}, lowest learned share ${worst}, $${outcome.costUsd.toFixed(3)}`}`,
  );
}

const metrics = partnerMetrics(outcomes);
const file = writePartnerResults({
  model: PARTNER_MODEL,
  promptVersion: PARTNER_PROMPT_VERSION,
  simulator: SIMULATOR_MODEL,
  analyst: ANALYST_MODEL,
  ranAt: new Date().toISOString(),
  costUsd: Math.round(spent * 10000) / 10000,
  metrics,
  outcomes,
});
console.log('\n', JSON.stringify(metrics, null, 2));
console.log(`Wrote ${file} (cost $${spent.toFixed(4)})`);
