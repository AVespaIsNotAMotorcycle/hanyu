// Evaluates the lesson report's analyst (offline; ANTHROPIC_API_KEY in .env).
//
//   npm run conversations:eval-report [-- --model ID] [--max-cost 0.5]
//
// Runs `analyzeConversation` over the cases in reportEval.ts and writes
// results for this model and prompt version. Run it whenever ANALYST_MODEL
// or ANALYST_PROMPT_VERSION changes (data/test/conversations.test.ts fails
// until results exist for them).

import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import {
  ANALYST_MODEL,
  ANALYST_PROMPT_VERSION,
  analyzeConversation,
  AnalystError,
  type JsonLlm,
} from '@hanyu/shared';
import {
  REPORT_SET,
  reportMetrics,
  scoreReport,
  writeReportResults,
  type ReportOutcome,
} from './reportEval.js';

const { values } = parseArgs({
  options: {
    model: { type: 'string', default: ANALYST_MODEL },
    'max-cost': { type: 'string', default: '0.5' },
  },
});
const maxCost = Number(values['max-cost']);
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is not set (see .env.example).');
  process.exit(1);
}
const client = new Anthropic();
const llm: JsonLlm = { create: (params) => client.messages.create(params) };
const model = values.model!;
const outcomes: ReportOutcome[] = [];
let spent = 0;

console.log(
  `Analyst ${model}, prompt v${ANALYST_PROMPT_VERSION}: ${REPORT_SET.length} transcripts`,
);
for (const item of REPORT_SET) {
  if (spent > maxCost) throw new Error(`Over the --max-cost of $${maxCost}`);
  const started = Date.now();
  const base = { id: item.id, latencyMs: 0 };
  try {
    const out = await analyzeConversation(item.input, llm, model);
    spent += out.costUsd;
    outcomes.push({
      ...base,
      ...scoreReport(item, out.analysis),
      dropped: out.dropped,
      failed: null,
      costUsd: out.costUsd,
      latencyMs: Date.now() - started,
    });
  } catch (error) {
    const cost = error instanceof AnalystError ? error.costUsd : 0;
    spent += cost;
    outcomes.push({
      ...base,
      grammar: [],
      patternsCovered: [],
      patternCount: 0,
      recommended: null,
      dropped: null,
      failed: error instanceof Error ? error.message : String(error),
      costUsd: cost,
      latencyMs: Date.now() - started,
    });
  }
  const o = outcomes.at(-1)!;
  const wrong = o.grammar.filter((g) => g.expected !== g.got);
  const missed = o.patternsCovered.filter((c) => !c).length;
  console.log(
    `  ${item.id.padEnd(24)} ${o.failed ? `FAILED: ${o.failed}` : `grammar ${o.grammar.length - wrong.length}/${o.grammar.length}${wrong.map((g) => ` [${g.id}: wanted ${g.expected}, got ${g.got}]`).join('')}, patterns ${o.patternCount}${missed ? `, ${missed} span(s) uncovered` : ''}${o.recommended === false ? ', word NOT recommended' : ''}`}`,
  );
}

const metrics = reportMetrics(REPORT_SET, outcomes);
const file = writeReportResults({
  model,
  promptVersion: ANALYST_PROMPT_VERSION,
  ranAt: new Date().toISOString(),
  costUsd: Math.round(spent * 10000) / 10000,
  metrics,
  outcomes,
});
console.log('\n', JSON.stringify(metrics, null, 2));
console.log(`Wrote ${file} (cost $${spent.toFixed(4)})`);
