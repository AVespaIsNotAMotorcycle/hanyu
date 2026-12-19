// Replaces the local database's user data (accounts, review logs, question
// answers, gradings) with a copy of production's, so local development has
// real progress. Content is not copied: run `npm run db:seed` for that.
// The production database is only read, and the target must be local.
//
// Usage: PROD_MONGODB_URI=<Atlas connection string> npm run db:pull-prod
// (or set PROD_MONGODB_URI in .env). Sign in locally with your prod password.

import mongoose from 'mongoose';
import { config } from '../config.js';
import { isLocalMongoUri, pullUserData } from '../pullProd.js';

const sourceUri = process.env.PROD_MONGODB_URI;
if (!sourceUri) {
  console.error('Set PROD_MONGODB_URI to the production connection string.');
  process.exit(1);
}
if (!isLocalMongoUri(config.mongodbUri)) {
  console.error(
    'Refusing to run: MONGODB_URI is not a local database, and this script overwrites its user data.',
  );
  process.exit(1);
}
if (sourceUri === config.mongodbUri) {
  console.error('PROD_MONGODB_URI and MONGODB_URI are the same database.');
  process.exit(1);
}

const source = await mongoose.createConnection(sourceUri).asPromise();
const target = await mongoose.createConnection(config.mongodbUri).asPromise();
try {
  console.log(
    `Copying user data from ${source.name} into local ${target.name}…`,
  );
  await pullUserData(source, target, console.log);
} finally {
  await Promise.all([source.close(), target.close()]);
}
