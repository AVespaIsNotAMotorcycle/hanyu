// Conversation evals (offline; ANTHROPIC_API_KEY in .env).
//
//   npm run conversations:eval-corrector [-- --model claude-sonnet-5-5] [--max-cost 1]
//       run the corrector over data/conversation-evals/corrector-set.json and
//       write results for this model and prompt version
//
// Run it whenever CORRECTOR_MODEL or CORRECTOR_PROMPT_VERSION changes
// (data/test/conversations.test.ts fails until results exist for them).

import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import {
  correctMessage,
  CORRECTOR_MODEL,
  CORRECTOR_PROMPT_VERSION,
  CorrectorError,
  type JsonLlm,
} from '@hanyu/shared';
import {
  correctorMetrics,
  readCorrectorSet,
  scoreItem,
  writeCorrectorResults,
  type CorrectorOutcome,
} from './correctorEval.js';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: 'string', default: CORRECTOR_MODEL },
    'max-cost': { type: 'string', default: '1' },
  },
});
const command = positionals[0];
const maxCost = Number(values['max-cost']);

if (command !== 'eval-corrector') {
  console.error('Usage: cli.ts eval-corrector [--model ID] [--max-cost USD]');
  process.exit(1);
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is not set (see .env.example).');
  process.exit(1);
}

const client = new Anthropic();
const llm: JsonLlm = { create: (params) => client.messages.create(params) };
const model = values.model!;
const items = readCorrectorSet();
const outcomes: CorrectorOutcome[] = [];
let spent = 0;

console.log(
  `Corrector ${model}, prompt v${CORRECTOR_PROMPT_VERSION}: ${items.length} messages`,
);
for (const item of items) {
  if (spent > maxCost) throw new Error(`Over the --max-cost of $${maxCost}`);
  const started = Date.now();
  const base = { id: item.id, latencyMs: 0, inputTokens: 0, outputTokens: 0 };
  try {
    const out = await correctMessage(
      {
        message: item.message,
        partnerMessage: item.partner,
        level: item.level,
        grammarPoints: item.grammarPoints,
      },
      llm,
      model,
    );
    spent += out.costUsd;
    outcomes.push({
      ...base,
      corrections: out.corrections.map(
        ({ category, severity, span, suggestion }) => ({
          category,
          severity,
          span,
          suggestion,
        }),
      ),
      ...scoreItem(item, out.corrections),
      dropped: out.dropped,
      failed: null,
      costUsd: out.costUsd,
      latencyMs: Date.now() - started,
      inputTokens: out.usage.input_tokens,
      outputTokens: out.usage.output_tokens,
    });
  } catch (error) {
    const cost = error instanceof CorrectorError ? error.costUsd : 0;
    spent += cost;
    outcomes.push({
      ...base,
      corrections: [],
      caught: item.injected.map(() => false),
      categoryRight: item.injected.map(() => false),
      spurious: 0,
      dropped: 0,
      failed: error instanceof Error ? error.message : String(error),
      costUsd: cost,
      latencyMs: Date.now() - started,
    });
  }
  const o = outcomes.at(-1)!;
  const marks = item.injected.length
    ? o.caught.map((c) => (c ? 'caught' : 'MISSED')).join(',')
    : o.corrections.length
      ? 'FALSE POSITIVE'
      : 'clean';
  console.log(
    `  ${item.id.padEnd(24)} ${marks}${o.spurious ? ` (+${o.spurious} spurious)` : ''}${o.failed ? ` FAILED: ${o.failed}` : ''}`,
  );
}

const metrics = correctorMetrics(items, outcomes);
const file = writeCorrectorResults({
  model,
  promptVersion: CORRECTOR_PROMPT_VERSION,
  ranAt: new Date().toISOString(),
  costUsd: Math.round(spent * 10000) / 10000,
  metrics,
  outcomes,
});
console.log('\n', JSON.stringify(metrics, null, 2));
console.log(`Wrote ${file} (cost $${spent.toFixed(4)})`);
