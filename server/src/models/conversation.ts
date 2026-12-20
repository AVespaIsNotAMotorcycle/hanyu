import { model, Schema, type InferSchemaType } from 'mongoose';

// A user's conversation with the AI partner about one scenario. The turns
// live in `conversationturns`; `turns` here counts the learner's messages.
// Finishing one ends the chat; its report is written separately (and can be
// retried if the analyst fails).
const conversationSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    scenarioId: { type: String, required: true, immutable: true },
    status: {
      type: String,
      enum: ['active', 'finished'],
      default: 'active',
    },
    turns: { type: Number, default: 0, min: 0 },
    /** The lesson written once it's finished: a ConversationReport. */
    report: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true, versionKey: false },
);

conversationSchema.index({ userId: 1, updatedAt: -1 });

export type ConversationDoc = InferSchemaType<typeof conversationSchema>;
export const ConversationModel = model('Conversation', conversationSchema);
