import type { CharacterStrokes } from '@hanyu/shared';
import { model, Schema } from 'mongoose';

// How to write each part that characters break down into (Make Me a Hanzi,
// Arphic PL, from data/seed/strokes.json). Glosses are on the characters.
const componentSchema = new Schema<CharacterStrokes>(
  {
    _id: { type: String, required: true },
    strokes: [String],
    medians: [[[Number]]],
  },
  { versionKey: false },
);

export const ComponentModel = model('Component', componentSchema);
