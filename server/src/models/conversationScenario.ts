import { model, Schema } from 'mongoose';

// Loaded from data/conversations (reviewed in git). _id is the scenario ID
// (c1-0001). The setup is for the model only; the API never sends it.
const conversationScenarioSchema = new Schema(
  {
    _id: { type: String, required: true },
    level: { type: Number, required: true, min: 1, max: 7, index: true },
    title: { type: String, required: true },
    theme: { type: String, required: true },
    setup: { type: String, required: true },
    grammarTargets: { type: [String], default: () => [] },
    targetWords: { type: [String], default: () => [] },
    names: { type: [String], default: () => [] },
    opening: { type: String, required: true },
    verification: {
      tokens: Number,
      atOrBelowLevel: Number,
      share: Number,
      offLevel: [String],
    },
    generation: {
      model: String,
      promptVersion: String,
      generatedAt: String,
      attempts: Number,
      costUsd: Number,
    },
  },
  { versionKey: false },
);

export const ConversationScenarioModel = model(
  'ConversationScenario',
  conversationScenarioSchema,
);
