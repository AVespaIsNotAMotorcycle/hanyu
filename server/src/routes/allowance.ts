import { Router } from 'express';
import type { AiAllowance } from '@hanyu/shared';
import { aiAllowance } from '../allowance.js';

// How much AI the signed-in user has left (see allowance.ts).
export const allowanceRouter = Router();

allowanceRouter.get('/', async (req, res) => {
  const body: AiAllowance = await aiAllowance(req.user!);
  res.json(body);
});
