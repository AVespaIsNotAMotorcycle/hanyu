// Conversation scenario generation CLI (offline; ANTHROPIC_API_KEY in .env).
//
//   npm run conversations:generate -- --level 1 [--count 5] [--max-cost 1]
//                                    [--grammar g1-008,g1-009] [--dry-run]
//   npm run conversations:coverage [-- --level 1]
//
// Scenarios are written to data/conversations/hsk<level>/ for review; load
// them with `npm run db:seed`.

import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { HSK_LEVELS, isHskLevel, type HskLevel } from '@hanyu/shared';
import { createSegmenter } from '@hanyu/shared/segmenter';
import { loadSeedContent } from '../passages/content.js';
import { nextPassageId } from '../passages/library.js';
import { MODEL, type Llm } from '../passages/llm.js';
import { generateScenario, systemPrompt, userPrompt } from './generate.js';
import { readScenarios, scenarioCoverage, writeScenario } from './library.js';

/** Grammar points offered for one scenario; the model keeps the 2–3 it can draw out. */
const OFFERED = 4;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    level: { type: 'string' },
    count: { type: 'string', default: '1' },
    'max-cost': { type: 'string' },
    grammar: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
});
const command = positionals[0];
const content = loadSeedContent();

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function levelArg(required: boolean): HskLevel | undefined {
  if (values.level === undefined && !required) return undefined;
  const level = Number(values.level);
  if (!isHskLevel(level)) fail('--level must be 1 to 7 (7 = levels 7–9)');
  return level;
}

if (command === 'coverage') {
  const only = levelArg(false);
  for (const level of only ? [only] : HSK_LEVELS) {
    const scenarios = readScenarios(level);
    if (!scenarios.length && !only) continue;
    const coverage = scenarioCoverage(content.grammar, scenarios, level);
    const covered = coverage.filter((c) => c.scenarios > 0).length;
    console.log(
      `HSK ${level}: ${scenarios.length} scenarios, ${covered}/${coverage.length} conversational grammar points targeted`,
    );
    if (only) {
      for (const { point, scenarios: n } of coverage) {
        console.log(
          `  ${String(n).padStart(3)}  ${point._id}  ${[point.name, point.item].filter(Boolean).join(' / ')}  ${point.content ?? ''}`,
        );
      }
    }
  }
} else if (command === 'generate') {
  const level = levelArg(true)!;
  const count = Number(values.count);
  const cap = Number(values['max-cost'] ?? 1);
  if (!(count >= 1)) fail('--count must be at least 1');
  if (!(cap > 0)) fail('--max-cost must be above 0');
  const chosen = values.grammar?.split(',').map((id) => id.trim());
  for (const id of chosen ?? []) {
    if (!content.grammar.some((g) => g._id === id && g.level === level)) {
      fail(`${id} is not a level-${level} grammar point`);
    }
  }

  const scenarios = readScenarios(level);
  // Points the model was offered and left out, so the next scenario tries
  // others before coming back to them.
  const passedOver = new Map<string, number>();
  const pickCandidates = () =>
    chosen
      ? content.grammar.filter((g) => chosen.includes(g._id))
      : scenarioCoverage(content.grammar, scenarios, level)
          .map((c) => ({
            point: c.point,
            rank: c.scenarios + 0.5 * (passedOver.get(c.point._id) ?? 0),
          }))
          .sort((a, b) => a.rank - b.rank || a.point.order - b.point.order)
          .slice(0, OFFERED)
          .map((c) => c.point);

  if (values['dry-run']) {
    console.log(systemPrompt(level, content)[0]!.text);
    console.log('\n---\n');
    console.log(userPrompt(level, pickCandidates(), scenarios));
    process.exit(0);
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    fail('Set ANTHROPIC_API_KEY (in .env) to call the API.');
  }
  const client = new Anthropic();
  const llm: Llm = { create: (params) => client.messages.create(params) };
  const segmenter = createSegmenter(content.wordLevels.keys());
  let spent = 0;
  let written = 0;
  for (let i = 0; i < count; i++) {
    const candidates = pickCandidates();
    const id = nextPassageId(scenarios, level, 'c');
    console.log(`${id}: offering ${candidates.map((g) => g._id).join(', ')}`);
    const result = await generateScenario({
      id,
      level,
      candidates,
      existing: scenarios,
      content,
      segmenter,
      llm,
      budgetUsd: cap - spent,
    });
    spent += result.costUsd;
    if (result.scenario) {
      const s = result.scenario;
      scenarios.push(s);
      written++;
      for (const g of candidates) {
        if (!s.grammarTargets.includes(g._id)) {
          passedOver.set(g._id, (passedOver.get(g._id) ?? 0) + 1);
        }
      }
      console.log(
        `  ✓ ${writeScenario(s)} "${s.title}" targets ${s.grammarTargets.join(', ')} (${result.attempts} attempt(s), $${result.costUsd.toFixed(3)})`,
      );
    } else if (result.outOfBudget) {
      console.log(`  Stopped: the next call could pass the $${cap} cap.`);
      break;
    } else {
      console.log(`  ✗ Gave up after ${result.attempts} attempts:`);
      for (const p of result.problems) console.log(`    - ${p}`);
    }
  }
  console.log(
    `${written} scenario(s) written with ${MODEL}; spent about $${spent.toFixed(3)} of $${cap}.`,
  );
} else {
  fail('Usage: scenarios.ts generate --level N [...] | coverage [--level N]');
}
