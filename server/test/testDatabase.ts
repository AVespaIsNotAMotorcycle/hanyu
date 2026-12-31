import mongoose from 'mongoose';

/**
 * Drops the test's database and disconnects; call it in `afterAll`. Mongoose
 * creates every model's collection and indexes in the background once
 * connected, so dropping before that's done would leave an empty database.
 */
export async function dropTestDatabase() {
  await Promise.allSettled(
    Object.values(mongoose.connection.models).map((model) => model.init()),
  );
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
