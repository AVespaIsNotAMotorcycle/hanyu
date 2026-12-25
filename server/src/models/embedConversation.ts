import { model, Schema, type InferSchemaType } from 'mongoose';

// An anonymous visitor's conversation in an embed, kept only so the partner
// can follow it (the browser can't be trusted to send the history back) and
// deleted by the TTL index a day after its last message. The ID is a random
// UUID known only to the visitor's page.
const embedConversationSchema = new Schema(
  {
    _id: { type: String, required: true },
    scenarioId: { type: String, required: true, immutable: true },
    /** In order, starting with the partner's opening. */
    turns: {
      type: [
        {
          _id: false,
          role: { type: String, enum: ['learner', 'partner'], required: true },
          text: { type: String, required: true },
        },
      ],
      required: true,
    },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

embedConversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type EmbedConversationDoc = InferSchemaType<
  typeof embedConversationSchema
>;
export const EmbedConversationModel = model(
  'EmbedConversation',
  embedConversationSchema,
);
