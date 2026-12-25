import { model, Schema, type InferSchemaType } from 'mongoose';

// Every model call the embeds make for anonymous visitors, logged before the
// call and completed after, for the embeds' own monthly budget. It holds
// nothing about the visitor or what they wrote. Signed-in calls are in
// `llmcalls` and `translationgradings`.
const embedCallSchema = new Schema(
  {
    role: {
      type: String,
      enum: ['partner', 'corrector', 'grader'],
      required: true,
      immutable: true,
    },
    model: { type: String, required: true, immutable: true },
    promptVersion: { type: String, required: true, immutable: true },
    status: {
      type: String,
      enum: ['pending', 'ok', 'failed', 'aborted'],
      default: 'pending',
    },
    costUsd: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

// The monthly budget sums cost over the month.
embedCallSchema.index({ createdAt: 1 });

export type EmbedCallDoc = InferSchemaType<typeof embedCallSchema>;
export const EmbedCallModel = model('EmbedCall', embedCallSchema);
