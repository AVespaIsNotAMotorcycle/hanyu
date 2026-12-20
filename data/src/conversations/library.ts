// The conversation scenarios on disk: data/conversations/hsk<level>/<id>.json,
// one file per scenario so each can be reviewed (and rejected) in git.

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type {
  ConversationScenario,
  GrammarPoint,
  HskLevel,
} from '@hanyu/shared';
import { dataDir } from '../paths.js';

export const conversationsDir = path.join(dataDir, 'conversations');

const levelDir = (root: string, level: HskLevel) =>
  path.join(root, `hsk${level}`);

export function readScenarios(
  level: HskLevel,
  root: string = conversationsDir,
): ConversationScenario[] {
  let files: string[];
  try {
    files = readdirSync(levelDir(root, level));
  } catch {
    return [];
  }
  return files
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map(
      (f) =>
        JSON.parse(
          readFileSync(path.join(levelDir(root, level), f), 'utf8'),
        ) as ConversationScenario,
    );
}

export const scenarioFile = (
  scenario: Pick<ConversationScenario, '_id' | 'level'>,
  root: string = conversationsDir,
) => path.join(levelDir(root, scenario.level), `${scenario._id}.json`);

/** Fields in a fixed order, so files written by different commands diff cleanly. */
function canonical(scenario: ConversationScenario): ConversationScenario {
  return {
    _id: scenario._id,
    level: scenario.level,
    title: scenario.title,
    theme: scenario.theme,
    setup: scenario.setup,
    grammarTargets: scenario.grammarTargets,
    targetWords: scenario.targetWords,
    names: scenario.names,
    opening: scenario.opening,
    verification: scenario.verification,
    ...(scenario.generation ? { generation: scenario.generation } : {}),
  };
}

export function writeScenario(
  scenario: ConversationScenario,
  root: string = conversationsDir,
) {
  const file = scenarioFile(scenario, root);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(canonical(scenario), null, 2)}\n`);
  return file;
}

export function deleteScenario(
  scenario: ConversationScenario,
  root: string = conversationsDir,
) {
  const file = scenarioFile(scenario, root);
  rmSync(file);
  return file;
}

/**
 * Grammar categories a conversation can't draw out: morphemes (prefixes,
 * suffixes), sentence-component and phrase labels are descriptions of
 * sentences, not structures a learner chooses to use in answering.
 */
export const NOT_CONVERSATIONAL = new Set(['语素', '句子成分', '短语']);

export interface ScenarioCoverage {
  point: GrammarPoint;
  /** Scenarios that target it. */
  scenarios: number;
}

/**
 * How many scenarios target each of a level's conversational grammar points,
 * least covered first.
 */
export function scenarioCoverage(
  grammar: readonly GrammarPoint[],
  scenarios: readonly Pick<ConversationScenario, 'grammarTargets'>[],
  level: HskLevel,
): ScenarioCoverage[] {
  const counts = new Map<string, number>();
  for (const scenario of scenarios) {
    for (const id of new Set(scenario.grammarTargets)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return grammar
    .filter((g) => g.level === level && !NOT_CONVERSATIONAL.has(g.category))
    .map((point) => ({ point, scenarios: counts.get(point._id) ?? 0 }))
    .sort((a, b) => a.scenarios - b.scenarios || a.point.order - b.point.order);
}
