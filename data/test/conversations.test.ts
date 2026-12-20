import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { checkLevel, MIN_LEVEL_SHARE } from '@hanyu/shared';
import type { ConversationScenario } from '@hanyu/shared';
import { createSegmenter } from '@hanyu/shared/segmenter';
import { describe, expect, it } from 'vitest';
import { loadSeedContent } from '../src/passages/content.js';
import { dataDir } from '../src/paths.js';

const dir = path.join(dataDir, 'conversations');
const content = loadSeedContent();
const segmenter = createSegmenter(content.wordLevels.keys());
const wordIds = new Set(content.words.map((w) => w._id));
const grammarById = new Map(content.grammar.map((g) => [g._id, g]));

const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.json'))
  .sort();
const scenarios = files.map((file) => ({
  file,
  scenario: JSON.parse(
    readFileSync(path.join(dir, file), 'utf8'),
  ) as ConversationScenario,
}));

describe('conversation scenarios', () => {
  it('has some', () => {
    expect(scenarios.length).toBeGreaterThan(0);
  });

  describe.each(scenarios)('$file', ({ file, scenario }) => {
    it('is filed under its ID and level', () => {
      expect(path.basename(file)).toBe(`${scenario._id}.json`);
      expect(path.dirname(file)).toBe(`hsk${scenario.level}`);
      expect(scenario._id).toMatch(new RegExp(`^c${scenario.level}-\\d{4}$`));
    });

    it('has the fields the partner and the list need', () => {
      for (const key of ['title', 'theme', 'setup', 'opening'] as const) {
        expect(scenario[key].trim(), key).not.toBe('');
      }
      expect(scenario.grammarTargets.length).toBeGreaterThan(0);
    });

    it('targets real grammar points and words', () => {
      for (const id of scenario.grammarTargets) {
        // Grammar points at or below the scenario's level.
        expect(grammarById.get(id)?.level, id).toBeLessThanOrEqual(
          scenario.level,
        );
      }
      for (const id of scenario.targetWords)
        expect(wordIds.has(id), id).toBe(true);
    });

    it('opens at the level, and its recorded check is current', () => {
      const check = checkLevel(scenario.opening, scenario.level, {
        segmenter,
        wordLevels: content.wordLevels,
        names: scenario.names,
      });
      expect(check.share).toBeGreaterThanOrEqual(MIN_LEVEL_SHARE);
      expect(scenario.verification).toEqual(check);
    });
  });
});
