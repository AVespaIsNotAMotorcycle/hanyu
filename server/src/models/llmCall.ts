import { model, Schema, type InferSchemaType } from 'mongoose';

// Every model call a conversation makes, logged before the call (so it
// counts against the limits at once) and completed after, with what it cost
// and how long it took. Grading has its own log (`translationgradings`).
const llmCallSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
      default: null,
      immutable: true,
    },
    /** What the call was for. A partner call is one learner message's reply. */
    role: {
      type: String,
      enum: ['partner', 'corrector', 'analyst'],
      required: true,
      immutable: true,
    },
    model: { type: String, required: true, immutable: true },
    promptVersion: { type: String, required: true, immutable: true },
    status: {
      type: String,
      enum: ['pending', 'ok', 'failed', 'aborted'],
      required: true,
    },
    /** Why it failed. */
    error: { type: String, default: null },
    /** TurnUsage, once finished. */
    usage: { type: Schema.Types.Mixed, default: null },
    costUsd: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

llmCallSchema.index({ userId: 1, role: 1, createdAt: 1 });
// The monthly budget sums cost across users.
llmCallSchema.index({ createdAt: 1 });

export type LlmCallDoc = InferSchemaType<typeof llmCallSchema>;
export const LlmCallModel = model('LlmCall', llmCallSchema);
