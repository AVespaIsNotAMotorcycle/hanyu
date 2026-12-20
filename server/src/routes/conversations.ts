import { Router, type Response } from 'express';
import {
  encodeStreamEvent,
  MAX_CONVERSATION_TURNS,
  MAX_LEARNER_MESSAGE_LENGTH,
  PLUS_REQUIRED,
  type ConversationListResponse,
  type ConversationResponse,
  type ConversationScenario,
  type ConversationScenariosResponse,
  type ConversationScenarioSummary,
  type ConversationStreamEvent,
  type ConversationSummary,
  type ConversationTurn,
  type ConversationLimits,
  type ConversationReport,
  type ConversationUsage,
} from '@hanyu/shared';
import { Types } from 'mongoose';
import { createContentCache } from '../conversation/content.js';
import { lookupFor } from '../conversation/lookup.js';
import { runCorrector } from '../conversation/corrector.js';
import { loadLearnerState } from '../conversation/learner.js';
import {
  conversationLimits,
  DAY_WINDOW_MS,
  monthlyUsage,
  REPORT_ESTIMATE_USD,
  spentThisMonth,
  type ConversationOptions,
} from '../conversation/limits.js';
import {
  PARTNER_MODEL,
  PARTNER_PROMPT_VERSION,
  PartnerError,
  runPartner,
  type PartnerReply,
} from '../conversation/partner.js';
import { runAnalyst } from '../conversation/report.js';
import {
  ConversationModel,
  ConversationScenarioModel,
  ConversationTurnModel,
  LlmCallModel,
} from '../models/index.js';
import type { ConversationDoc } from '../models/conversation.js';
import type { ConversationTurnDoc } from '../models/conversationTurn.js';

export type { ConversationOptions } from '../conversation/limits.js';

/** Keeps idle connections open through Heroku's 55-second timeout. */
const HEARTBEAT_MS = 15_000;
/** A report call this old with no result is taken to have died with its server. */
const REPORT_STALE_MS = 2 * 60 * 1000;

const fail = (status: number, error: string) =>
  Object.assign(new Error(error), { status, expose: true });

type Stored<T> = T & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

function toTurn(
  doc: ConversationTurnDoc & { _id: Types.ObjectId; createdAt: Date },
): ConversationTurn {
  return {
    _id: String(doc._id),
    conversationId: String(doc.conversationId),
    index: doc.index,
    role: doc.role,
    text: doc.text,
    corrections: doc.corrections as ConversationTurn['corrections'],
    correctionStatus: doc.correctionStatus ?? null,
    toolCalls: doc.toolCalls as ConversationTurn['toolCalls'],
    usage: (doc.usage ?? null) as ConversationTurn['usage'],
    createdAt: doc.createdAt.toISOString(),
  };
}

function toSummary(
  doc: Stored<ConversationDoc>,
  title: string,
): ConversationSummary {
  return {
    _id: String(doc._id),
    scenarioId: doc.scenarioId,
    title,
    status: doc.status,
    turns: doc.turns,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function toScenarioSummary(
  scenario: Pick<
    ConversationScenario,
    '_id' | 'level' | 'title' | 'theme' | 'grammarTargets'
  >,
): ConversationScenarioSummary {
  return {
    _id: scenario._id,
    level: scenario.level,
    title: scenario.title,
    theme: scenario.theme,
    grammarTargets: scenario.grammarTargets,
  };
}

const SUMMARY_FIELDS = { title: 1, level: 1, theme: 1, grammarTargets: 1 };
const NAMES_FIELD = { ...SUMMARY_FIELDS, names: 1 };

function parseId(id: string | string[] | undefined): Types.ObjectId {
  if (typeof id !== 'string' || !/^[0-9a-f]{24}$/i.test(id)) {
    throw fail(404, 'No such conversation');
  }
  return new Types.ObjectId(id);
}

/** Conversations with the AI partner. Every message is logged and limited. */
export function createConversationsRouter(options: ConversationOptions) {
  const router = Router();
  const content = createContentCache();

  async function findConversation(
    id: string | string[] | undefined,
    userId: Types.ObjectId,
  ) {
    const doc = await ConversationModel.findOne({
      _id: parseId(id),
      userId,
    }).lean<Stored<ConversationDoc>>();
    if (!doc) throw fail(404, 'No such conversation');
    return doc;
  }

  async function responseFor(
    conversation: Stored<ConversationDoc>,
    user: Express.Request['user'] & object,
  ): Promise<ConversationResponse> {
    const [scenario, turns, limits, index] = await Promise.all([
      ConversationScenarioModel.findById(
        conversation.scenarioId,
        NAMES_FIELD,
      ).lean<ConversationScenarioSummary & { names: string[] }>(),
      ConversationTurnModel.find({ conversationId: conversation._id })
        .sort({ index: 1 })
        .lean<
          (ConversationTurnDoc & { _id: Types.ObjectId; createdAt: Date })[]
        >(),
      conversationLimits(options, user),
      content.get(),
    ]);
    if (!scenario) throw fail(404, 'That conversation’s scenario is gone');
    return {
      conversation: toSummary(conversation, scenario.title),
      scenario: toScenarioSummary(scenario),
      turns: turns.map((turn) => ({
        ...toTurn(turn),
        ...(turn.role === 'partner' && {
          lookup: lookupFor(turn.text, scenario, index),
        }),
      })),
      limits,
      report: (conversation.report ?? null) as ConversationReport | null,
    };
  }

  router.get('/scenarios', async (_req, res) => {
    const scenarios = await ConversationScenarioModel.find({}, SUMMARY_FIELDS)
      .sort({ level: 1, _id: 1 })
      .lean<ConversationScenarioSummary[]>();
    const body: ConversationScenariosResponse = {
      scenarios: scenarios.map(toScenarioSummary),
    };
    res.json(body);
  });

  router.get('/limits', async (req, res) => {
    const body: ConversationLimits = await conversationLimits(
      options,
      req.user!,
    );
    res.json(body);
  });

  // The user's own usage, and the month's spending against the budget.
  router.get('/usage', async (req, res) => {
    const user = req.user!;
    const [limits, month, spent, reports] = await Promise.all([
      conversationLimits(options, user),
      monthlyUsage(user),
      spentThisMonth(),
      LlmCallModel.countDocuments({
        userId: user._id,
        role: 'analyst',
        status: 'ok',
        createdAt: { $gte: new Date(Date.now() - DAY_WINDOW_MS) },
      }),
    ]);
    const body: ConversationUsage = {
      limits,
      reportsLast24h: reports,
      month,
      spend: {
        monthUsd: Math.round(spent * 1e6) / 1e6,
        budgetUsd: options.monthlyBudgetUsd,
      },
    };
    res.json(body);
  });

  router.get('/', async (req, res) => {
    const docs = await ConversationModel.find({ userId: req.user!._id })
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean<Stored<ConversationDoc>[]>();
    const scenarios = await ConversationScenarioModel.find(
      { _id: { $in: docs.map((d) => d.scenarioId) } },
      { title: 1 },
    ).lean<{ _id: string; title: string }[]>();
    const titles = new Map(scenarios.map((s) => [s._id, s.title]));
    const body: ConversationListResponse = {
      conversations: docs.map((d) =>
        toSummary(d, titles.get(d.scenarioId) ?? d.scenarioId),
      ),
    };
    res.json(body);
  });

  // Body: { scenarioId }. Starts a conversation with the partner's opening.
  router.post('/', async (req, res) => {
    const { scenarioId } = req.body ?? {};
    if (typeof scenarioId !== 'string' || !scenarioId) {
      throw fail(400, 'scenarioId is required');
    }
    const scenario =
      await ConversationScenarioModel.findById(
        scenarioId,
      ).lean<ConversationScenario>();
    if (!scenario) throw fail(404, 'No such scenario');
    const user = req.user!;
    const conversation = await ConversationModel.create({
      userId: user._id,
      scenarioId,
    });
    await ConversationTurnModel.create({
      conversationId: conversation._id,
      userId: user._id,
      index: 0,
      role: 'partner',
      text: scenario.opening,
    });
    const body = await responseFor(
      conversation.toObject() as Stored<ConversationDoc>,
      user,
    );
    res.status(201).json(body);
  });

  router.get('/:id', async (req, res) => {
    const conversation = await findConversation(req.params.id, req.user!._id);
    res.json(await responseFor(conversation, req.user!));
  });

  router.delete('/:id', async (req, res) => {
    const conversation = await findConversation(req.params.id, req.user!._id);
    await ConversationTurnModel.deleteMany({
      conversationId: conversation._id,
    });
    await ConversationModel.deleteOne({ _id: conversation._id });
    res.status(204).end();
  });

  // Ends the conversation (no more messages). Cheap and repeatable; the
  // report is written by POST /:id/report.
  router.post('/:id/finish', async (req, res) => {
    const conversation = await findConversation(req.params.id, req.user!._id);
    if (conversation.status === 'active') {
      if (conversation.turns < 1) {
        throw fail(409, 'Send a message before finishing the conversation');
      }
      await ConversationModel.updateOne(
        { _id: conversation._id },
        { status: 'finished' },
      );
      conversation.status = 'finished';
    }
    res.json(await responseFor(conversation, req.user!));
  });

  // Writes the lesson for a finished conversation, once: asking again returns
  // the report already written, and only a failed attempt can be retried.
  router.post('/:id/report', async (req, res) => {
    const user = req.user!;
    const conversation = await findConversation(req.params.id, user._id);
    if (conversation.status !== 'finished') {
      throw fail(409, 'Finish the conversation first');
    }
    if (conversation.report) {
      res.json(await responseFor(conversation, user));
      return;
    }
    // As with replies, the error handler only passes client errors through.
    if (!options.analyst) {
      res
        .status(503)
        .json({ error: 'Lesson reports aren’t set up on this server.' });
      return;
    }
    if (
      (await spentThisMonth()) + REPORT_ESTIMATE_USD >
      options.monthlyBudgetUsd
    ) {
      res.status(503).json({
        error:
          'This month’s conversation budget is used up. Reports resume next month.',
      });
      return;
    }
    // One report at a time; a stale call (its server died) doesn't block.
    if (
      await LlmCallModel.exists({
        conversationId: conversation._id,
        role: 'analyst',
        status: 'pending',
        createdAt: { $gte: new Date(Date.now() - REPORT_STALE_MS) },
      })
    ) {
      throw fail(409, 'The report is being written. Check back in a moment.');
    }

    const scenario = await ConversationScenarioModel.findById(
      conversation.scenarioId,
    ).lean<ConversationScenario>();
    if (!scenario) throw fail(404, 'That conversation’s scenario is gone');
    const [index, learner, turns] = await Promise.all([
      content.get(),
      loadLearnerState(user),
      ConversationTurnModel.find({ conversationId: conversation._id })
        .sort({ index: 1 })
        .lean<ConversationTurnDoc[]>(),
    ]);
    try {
      const report = await runAnalyst({
        llm: options.analyst,
        userId: user._id,
        conversationId: conversation._id,
        scenario,
        turns: turns.map((t) => ({
          role: t.role,
          text: t.text,
          corrections: t.corrections as ConversationTurn['corrections'],
          correctionStatus: t.correctionStatus ?? null,
        })),
        content: index,
        learner,
      });
      // Saved even if the learner has left, so asking again finds it.
      await ConversationModel.updateOne({ _id: conversation._id }, { report });
      conversation.report = report;
    } catch (error) {
      console.error('Conversation report failed:', error);
      res
        .status(502)
        .json({ error: 'The report couldn’t be written. Please try again.' });
      return;
    }
    res.json(await responseFor(conversation, user));
  });

  // Body: { text }. Replies as a stream of ConversationStreamEvents.
  router.post('/:id/turns', async (req, res) => {
    const user = req.user!;
    const conversation = await findConversation(req.params.id, user._id);
    const text = req.body?.text;
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > MAX_LEARNER_MESSAGE_LENGTH
    ) {
      throw fail(
        400,
        `text must be 1 to ${MAX_LEARNER_MESSAGE_LENGTH} characters`,
      );
    }
    if (conversation.status !== 'active') {
      throw fail(409, 'This conversation is finished');
    }
    if (conversation.turns >= MAX_CONVERSATION_TURNS) {
      throw fail(
        409,
        `A conversation lasts ${MAX_CONVERSATION_TURNS} messages. Start a new one.`,
      );
    }
    const limits = await conversationLimits(options, user);
    if (limits.unavailable) {
      // The error handler only passes client errors through, and 503 isn't one.
      res
        .status(
          limits.allowanceBlocked
            ? 402
            : !options.llm
              ? 503
              : limits.used >= limits.dailyLimit
                ? 429
                : 503,
        )
        .json({
          error: limits.unavailable,
          ...(limits.allowanceBlocked && { code: PLUS_REQUIRED }),
        });
      return;
    }

    const scenario = await ConversationScenarioModel.findById(
      conversation.scenarioId,
    ).lean<ConversationScenario>();
    if (!scenario) throw fail(404, 'That conversation’s scenario is gone');
    const [index, learner] = await Promise.all([
      content.get(),
      loadLearnerState(user),
    ]);

    // A learner message whose reply never arrived (the server stopped
    // mid-reply) is dropped, like one whose reply failed.
    await ConversationTurnModel.deleteMany({
      conversationId: conversation._id,
      index: { $gte: conversation.turns * 2 + 1 },
    });
    const previous = await ConversationTurnModel.find({
      conversationId: conversation._id,
    })
      .sort({ index: 1 })
      .lean<
        (ConversationTurnDoc & { _id: Types.ObjectId; createdAt: Date })[]
      >();

    // Logged before the call, so it counts against the limit right away.
    const call = await LlmCallModel.create({
      userId: user._id,
      conversationId: conversation._id,
      role: 'partner',
      model: PARTNER_MODEL,
      promptVersion: PARTNER_PROMPT_VERSION,
      status: 'pending',
    });
    let learnerTurn;
    try {
      learnerTurn = await ConversationTurnModel.create({
        conversationId: conversation._id,
        userId: user._id,
        index: previous.length,
        role: 'learner',
        text: text.trim(),
      });
    } catch (error) {
      await call.deleteOne();
      // The unique index: another message for this position is in flight.
      if ((error as { code?: number }).code === 11000) {
        throw fail(
          409,
          'Wait for the partner’s reply before sending another message',
        );
      }
      throw error;
    }

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    startStream(res);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    const send = (event: ConversationStreamEvent) => {
      if (!res.writableEnded) res.write(encodeStreamEvent(event));
    };
    send({ type: 'turn', turn: toTurn(learnerTurn.toObject()) });

    // Corrected alongside the partner's reply; never fails the exchange.
    const corrected = options.corrector
      ? runCorrector({
          llm: options.corrector,
          userId: user._id,
          conversationId: conversation._id,
          scenario,
          content: index,
          message: learnerTurn.text,
          partnerMessage: previous.at(-1)?.text ?? null,
        }).then(async (found) => {
          const status = found ? 'checked' : 'failed';
          const corrections = found ?? [];
          // A no-op if the exchange was dropped meanwhile.
          await ConversationTurnModel.updateOne(
            { _id: learnerTurn._id },
            { corrections, correctionStatus: status },
          );
          send({
            type: 'correction',
            turnId: String(learnerTurn._id),
            status,
            corrections,
          });
        })
      : null;

    let reply: PartnerReply | null = null;
    try {
      reply = await runPartner({
        llm: options.llm!,
        ctx: { content: index, learner, scenario },
        scenario,
        history: [...previous, learnerTurn],
        signal: controller.signal,
        onText: (piece) => send({ type: 'delta', text: piece }),
        onTool: (tool) => send({ type: 'tool', tool }),
      });
      const partnerTurn = await ConversationTurnModel.create({
        conversationId: conversation._id,
        userId: user._id,
        index: previous.length + 1,
        role: 'partner',
        text: reply.text,
        toolCalls: reply.toolCalls,
        usage: reply.usage,
      });
      await ConversationModel.updateOne(
        { _id: conversation._id },
        { $inc: { turns: 1 } },
      );
      call.set({
        status: 'ok',
        usage: reply.usage,
        costUsd: reply.usage.costUsd,
      });
      await call.save();
      send({
        type: 'done',
        turn: {
          ...toTurn(partnerTurn.toObject()),
          lookup: lookupFor(reply.text, scenario, index),
        },
        limits: await conversationLimits(options, user),
      });
    } catch (error) {
      // The exchange is dropped, so the learner can send the message again.
      const aborted = controller.signal.aborted;
      const usage =
        error instanceof PartnerError ? error.usage : (reply?.usage ?? null);
      call.set({
        status: aborted ? 'aborted' : 'failed',
        error: error instanceof Error ? error.message : String(error),
        usage,
        costUsd: usage?.costUsd ?? 0,
      });
      await Promise.all([
        call.save(),
        ConversationTurnModel.deleteMany({
          conversationId: conversation._id,
          index: { $gte: previous.length },
        }),
      ]);
      if (!aborted) {
        console.error('Conversation reply failed:', error);
        send({
          type: 'error',
          error:
            error instanceof PartnerError && error.kind === 'refusal'
              ? 'The partner couldn’t reply to that. Try saying it another way.'
              : 'The partner couldn’t reply. Please try again.',
        });
      }
    } finally {
      clearInterval(heartbeat);
      // The correction may still be on its way; a client that left doesn't wait.
      if (!controller.signal.aborted) await corrected?.catch(() => {});
      res.end();
    }
  });

  return router;
}

/** Switches the response to a server-sent event stream. */
function startStream(res: Response) {
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    // no-transform keeps compression from buffering the events.
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // Tells nginx-style proxies not to buffer.
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
}
