import type { Types } from 'mongoose';
import {
  AuthTokenModel,
  CardModel,
  ConversationModel,
  ConversationTurnModel,
  PushSubscriptionModel,
  QuestionAnswerModel,
  ReviewLogModel,
  SessionModel,
  TranslationGradingModel,
  UserModel,
} from './models/index.js';

/**
 * Erases an account and everything the learner wrote or did: cards, review
 * logs, answers, conversations, devices, sessions, and the account itself.
 *
 * The cost ledgers survive, because the daily limits and the monthly budgets
 * sum over them and deleting an account must not hand back spend that already
 * happened. `llmcalls` holds no text (a role, model, token counts, and cost).
 * `translationgradings` does, so its text is blanked in place; what remains
 * is a timestamp, a cost, and an ID that no longer belongs to anyone.
 */
export async function deleteAccount(userId: Types.ObjectId) {
  // Sessions first: from here on, the account can't be used.
  await SessionModel.deleteMany({ userId });
  await AuthTokenModel.deleteMany({ userId });
  await Promise.all([
    CardModel.deleteMany({ userId }),
    ReviewLogModel.deleteMany({ userId }),
    QuestionAnswerModel.deleteMany({ userId }),
    PushSubscriptionModel.deleteMany({ userId }),
    ConversationTurnModel.deleteMany({ userId }),
    ConversationModel.deleteMany({ userId }),
    // The driver directly: the schema marks these fields immutable, which
    // Mongoose enforces by dropping updates.
    TranslationGradingModel.collection.updateMany(
      { userId },
      {
        $set: {
          source: '',
          reference: '',
          translation: '',
          result: null,
          error: null,
          addedWords: [],
        },
      },
    ),
  ]);
  // Last, so an interrupted deletion can be repeated by signing in again.
  await UserModel.deleteOne({ _id: userId });
}
