import { model, Schema, type InferSchemaType } from 'mongoose';

// One message in a conversation. Turns are written once and never edited,
// except that a learner turn's `corrections` and `correctionStatus` are set when the corrector
// finishes (it runs alongside the partner's reply). Deleting a conversation
// deletes its turns.
const conversationTurnSchema = new Schema(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      immutable: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    /** 0-based position; unique per conversation, so a double submit fails. */
    index: { type: Number, required: true, min: 0, immutable: true },
    role: {
      type: String,
      enum: ['learner', 'partner'],
      required: true,
      immutable: true,
    },
    text: { type: String, required: true, immutable: true },
    /** Correction[]; learner turns. */
    corrections: { type: [Schema.Types.Mixed], default: () => [] },
    /** Whether the corrector ran: absent until it has. */
    correctionStatus: {
      type: String,
      enum: ['checked', 'failed'],
      default: null,
    },
    /** ToolCallRecord[]; partner turns. */
    toolCalls: {
      type: [Schema.Types.Mixed],
      default: () => [],
      immutable: true,
    },
    /** TurnUsage; partner turns. */
    usage: { type: Schema.Types.Mixed, default: null, immutable: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

conversationTurnSchema.index({ conversationId: 1, index: 1 }, { unique: true });
conversationTurnSchema.index({ userId: 1, createdAt: -1 });

export type ConversationTurnDoc = InferSchemaType<
  typeof conversationTurnSchema
>;
export const ConversationTurnModel = model(
  'ConversationTurn',
  conversationTurnSchema,
);
