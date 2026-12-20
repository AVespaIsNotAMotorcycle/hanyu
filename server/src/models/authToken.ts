import { model, Schema, type InferSchemaType } from 'mongoose';

// The single-use links in verification and password-reset emails. As with
// sessions, only the token's SHA-256 is stored (as _id), so a leaked database
// doesn't hand out working links.
const authTokenSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    purpose: {
      type: String,
      enum: ['verify-email', 'reset-password'],
      required: true,
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

authTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type AuthToken = InferSchemaType<typeof authTokenSchema>;
export type TokenPurpose = AuthToken['purpose'];
export const AuthTokenModel = model('AuthToken', authTokenSchema);
