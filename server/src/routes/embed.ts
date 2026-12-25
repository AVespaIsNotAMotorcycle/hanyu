import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  CORRECTOR_MODEL,
  CORRECTOR_PROMPT_VERSION,
  correctMessage,
  CorrectorError,
  EMBED_CHARACTERS,
  exerciseLevel,
  FREE_CONTENT_MAX_LEVEL,
  GRADER_MODEL,
  GRADER_PROMPT_VERSIONS,
  GraderError,
  gradeTranslation,
  isHskLevel,
  MAX_CONVERSATION_TURNS,
  MAX_LEARNER_MESSAGE_LENGTH,
  type CharacterContent,
  type ConversationScenario,
  type ConversationTurn,
  type EmbedCharacterResponse,
  type EmbedConversationResponse,
  type EmbedGradingResponse,
  type EmbedTranslateResponse,
  type GradingLimits,
  type TranslateExercise,
  type TranslatePrompt,
  type TurnRole,
  type WordNote,
  type WordsResponse,
} from '@hanyu/shared';
import { createContentCache } from '../conversation/content.js';
import { correctorInput } from '../conversation/corrector.js';
import { syntheticLearner } from '../conversation/learner.js';
import { lookupFor } from '../conversation/lookup.js';
import {
  PARTNER_MODEL,
  PARTNER_PROMPT_VERSION,
  PartnerError,
  runPartner,
} from '../conversation/partner.js';
import { openStream } from '../conversation/stream.js';
import {
  createVisitorCounter,
  embedBudgetLeft,
  visitorKey,
  type EmbedOptions,
} from '../embed/limits.js';
import {
  CharacterModel,
  ConversationScenarioModel,
  EmbedCallModel,
  EmbedConversationModel,
  TranslateExerciseModel,
  WordModel,
} from '../models/index.js';
import type { EmbedConversationDoc } from '../models/embedConversation.js';
import { translationText } from './translations.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PROMPT_FIELDS = { level: 1, english: 1, topic: 1 } as const;
const CHARACTER_FIELDS = {
  traditional: 1,
  readings: 1,
  introLevel: 1,
  definition: 1,
  strokes: 1,
  medians: 1,
} as const;

const fail = (status: number, error: string) =>
  Object.assign(new Error(error), { status, expose: true });

/** The ID after `id` in the list, wrapping around. */
function nextAfter(id: string, ids: unknown[]): string {
  const sorted = ids.map(String).sort();
  return sorted[(sorted.indexOf(id) + 1) % sorted.length] ?? id;
}

/**
 * The API behind the /embed pages: public, unlike every other content route,
 * because the visitors have no accounts. It keeps no record of who they are.
 * Exercises stop at the free levels, and the model calls have their own limits.
 */
export function createEmbedRouter(options: EmbedOptions) {
  const router = Router();
  const content = createContentCache();
  const gradings = createVisitorCounter();
  const messages = createVisitorCounter();

  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: 120,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many requests. Try again in a minute.' },
    }),
  );

  /** A visitor's use of one of the AI embeds, and why it's closed if it is. */
  async function limitsFor(
    ip: string | undefined,
    kind: 'gradings' | 'messages',
  ): Promise<GradingLimits> {
    const [counter, dailyLimit, llm] =
      kind === 'gradings'
        ? [gradings, options.gradingDailyLimit, options.grader]
        : [messages, options.messageDailyLimit, options.partner];
    const budgetLeft = await embedBudgetLeft(options.monthlyBudgetUsd);
    const used = counter.used(visitorKey(ip));
    let unavailable: string | null = null;
    if (!llm) unavailable = 'This isn’t set up on this server.';
    else if (used >= dailyLimit) {
      unavailable = `You’ve used all ${dailyLimit} ${kind} for the last 24 hours. Try again later.`;
    } else if (!budgetLeft) {
      unavailable =
        'This month’s budget for visitors is used up. It resets next month.';
    }
    return { used, dailyLimit, unavailable };
  }

  /** Counts one use, or answers with why there are none left. */
  async function claim(
    ip: string | undefined,
    kind: 'gradings' | 'messages',
    res: Response,
  ): Promise<boolean> {
    let limits = await limitsFor(ip, kind);
    if (!limits.unavailable) {
      const [counter, limit] =
        kind === 'gradings'
          ? [gradings, options.gradingDailyLimit]
          : [messages, options.messageDailyLimit];
      if (counter.take(visitorKey(ip), limit)) return true;
      // Another request took the last one while this one checked.
      limits = await limitsFor(ip, kind);
    }
    // The error handler only passes client errors through, and 503 isn't one.
    res
      .status(limits.used >= limits.dailyLimit ? 429 : 503)
      .json({ error: limits.unavailable ?? 'Try again later.' });
    return false;
  }

  // --- Handwriting ---------------------------------------------------------------

  router.get('/characters{/:character}', async (req, res) => {
    const id = req.params.character ?? EMBED_CHARACTERS[0]!;
    const [character, word] = await Promise.all([
      CharacterModel.findById(id, CHARACTER_FIELDS).lean<CharacterContent>(),
      WordModel.findOne(
        { characters: id },
        { simplified: 1, citationPinyin: 1, definitions: 1 },
      )
        .sort({ level: 1, levelOrder: 1 })
        .lean<EmbedCharacterResponse['word']>(),
    ]);
    if (!character) throw fail(404, 'No such character');
    const body: EmbedCharacterResponse = {
      character,
      word,
      next: EMBED_CHARACTERS[
        (EMBED_CHARACTERS.indexOf(id) + 1) % EMBED_CHARACTERS.length
      ]!,
    };
    res.json(body);
  });

  // --- Translation ---------------------------------------------------------------

  /** Paid levels aren't given away here, whether or not plans are enforced. */
  function assertFreeExercise(id: string) {
    const level = exerciseLevel(id);
    if (level === null || level > FREE_CONTENT_MAX_LEVEL) {
      throw fail(404, 'No such exercise');
    }
  }

  router.get('/translate{/:id}', async (req, res) => {
    const { id } = req.params;
    if (id !== undefined) assertFreeExercise(id);
    const exercise = await TranslateExerciseModel.findOne(
      id === undefined ? { level: 1 } : { _id: id },
      PROMPT_FIELDS,
    )
      .sort({ _id: 1 })
      .lean<TranslatePrompt>();
    if (!exercise) throw fail(404, 'No such exercise');
    const body: EmbedTranslateResponse = {
      exercise,
      limits: await limitsFor(req.ip, 'gradings'),
      next: nextAfter(
        exercise._id,
        await TranslateExerciseModel.distinct('_id', { level: exercise.level }),
      ),
    };
    res.json(body);
  });

  // Body: { translation }. The grading is returned and not kept.
  router.post('/translate/:id/gradings', async (req, res) => {
    const { id } = req.params;
    assertFreeExercise(id);
    const translation = translationText(req.body?.translation).trim();
    const exercise = await TranslateExerciseModel.findById(id, {
      english: 1,
      reference: 1,
    }).lean<Pick<TranslateExercise, '_id' | 'english' | 'reference'>>();
    if (!exercise) throw fail(404, 'No such exercise');
    if (!(await claim(req.ip, 'gradings', res))) return;

    const call = await EmbedCallModel.create({
      role: 'grader',
      model: GRADER_MODEL,
      promptVersion: GRADER_PROMPT_VERSIONS['en-zh'],
    });
    let output;
    try {
      output = await gradeTranslation(
        {
          source: exercise.english,
          reference: exercise.reference,
          translation,
        },
        options.grader!,
        'en-zh',
      );
    } catch (error) {
      call.set({
        status: 'failed',
        costUsd: error instanceof GraderError ? error.costUsd : 0,
      });
      await call.save();
      console.error('Embed grading failed:', error);
      res.status(502).json({ error: 'Grading failed. Please try again.' });
      return;
    }
    call.set({ status: 'ok', costUsd: output.costUsd });
    await call.save();
    const body: EmbedGradingResponse = {
      grading: {
        _id: randomUUID(),
        passageId: exercise._id,
        paragraph: 0,
        direction: 'en-zh',
        translation,
        reference: exercise.reference,
        result: output.result,
        addedWords: [],
        createdAt: new Date().toISOString(),
      },
      limits: await limitsFor(req.ip, 'gradings'),
    };
    res.json(body);
  });

  // --- Conversation --------------------------------------------------------------

  // The words the message boxes offer for typed pinyin. ?level=N
  router.get('/words', async (req, res) => {
    const level = Number(req.query.level);
    if (!isHskLevel(level)) throw fail(400, 'level must be 1 to 7');
    const words = await WordModel.find({ level }, { __v: 0 })
      .sort({ levelOrder: 1 })
      .lean<WordNote[]>();
    const body: WordsResponse = { words };
    res.json(body);
  });

  router.get('/conversations{/:scenarioId}', async (req, res) => {
    const { scenarioId } = req.params;
    const scenario = await ConversationScenarioModel.findOne(
      scenarioId === undefined ? { level: 1 } : { _id: scenarioId },
    )
      .sort({ _id: 1 })
      .lean<ConversationScenario>();
    if (!scenario) throw fail(404, 'No such scenario');
    const [index, limits, siblings] = await Promise.all([
      content.get(),
      limitsFor(req.ip, 'messages'),
      ConversationScenarioModel.distinct('_id', { level: scenario.level }),
    ]);
    const body: EmbedConversationResponse = {
      // Never the setup, which is written for the model.
      scenario: {
        _id: scenario._id,
        level: scenario.level,
        title: scenario.title,
        theme: scenario.theme,
        grammarTargets: scenario.grammarTargets,
      },
      opening: scenario.opening,
      lookup: lookupFor(scenario.opening, scenario, index),
      limits,
      next: nextAfter(scenario._id, siblings),
    };
    res.json(body);
  });

  // Body: EmbedTurnRequest. Replies as a stream of ConversationStreamEvents.
  router.post('/conversations/:scenarioId/turns', async (req, res) => {
    const text = req.body?.text;
    const givenId = req.body?.conversationId;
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
    if (givenId !== undefined && typeof givenId !== 'string') {
      throw fail(400, 'conversationId must be a string');
    }
    const scenario = await ConversationScenarioModel.findById(
      req.params.scenarioId,
    ).lean<ConversationScenario>();
    if (!scenario) throw fail(404, 'No such scenario');
    const stored = givenId
      ? await EmbedConversationModel.findOne({
          _id: givenId,
          scenarioId: scenario._id,
        }).lean<EmbedConversationDoc>()
      : null;
    if (givenId && !stored) {
      throw fail(404, 'This conversation has expired. Start it again.');
    }
    const previous = stored?.turns ?? [
      { role: 'partner' as const, text: scenario.opening },
    ];
    if (previous.length > MAX_CONVERSATION_TURNS * 2) {
      throw fail(
        409,
        `A conversation lasts ${MAX_CONVERSATION_TURNS} messages. Start a new one.`,
      );
    }
    const index = await content.get();
    if (!(await claim(req.ip, 'messages', res))) return;

    const conversationId = givenId ?? randomUUID();
    const turn = (
      role: TurnRole,
      text: string,
      at: number,
    ): ConversationTurn => ({
      _id: randomUUID(),
      conversationId,
      index: at,
      role,
      text,
      corrections: [],
      correctionStatus: null,
      toolCalls: [],
      usage: null,
      createdAt: new Date().toISOString(),
    });
    const learnerTurn = turn('learner', text.trim(), previous.length);

    const call = await EmbedCallModel.create({
      role: 'partner',
      model: PARTNER_MODEL,
      promptVersion: PARTNER_PROMPT_VERSION,
    });
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    const { send, end } = openStream(res);
    send({ type: 'turn', turn: learnerTurn });

    // Corrected alongside the partner's reply; never fails the exchange.
    const corrected = options.corrector
      ? correct(scenario, learnerTurn.text, previous.at(-1)!.text).then(
          (found) =>
            send({
              type: 'correction',
              turnId: learnerTurn._id,
              status: found ? 'checked' : 'failed',
              corrections: found ?? [],
            }),
        )
      : null;

    try {
      const reply = await runPartner({
        llm: options.partner!,
        ctx: {
          content: index,
          // Nothing is known about a visitor but the level they're trying.
          learner: syntheticLearner(index, scenario.level),
          scenario,
        },
        scenario,
        history: [...previous, learnerTurn],
        signal: controller.signal,
        onText: (piece) => send({ type: 'delta', text: piece }),
      });
      call.set({ status: 'ok', costUsd: reply.usage.costUsd });
      await call.save();
      const partnerTurn = turn('partner', reply.text, previous.length + 1);
      const turns = [...previous, learnerTurn, partnerTurn].map((t) => ({
        role: t.role,
        text: t.text,
      }));
      await EmbedConversationModel.updateOne(
        { _id: conversationId },
        {
          $set: { turns, expiresAt: new Date(Date.now() + DAY_MS) },
          $setOnInsert: { scenarioId: scenario._id },
        },
        { upsert: true },
      );
      send({
        type: 'done',
        turn: {
          ...partnerTurn,
          lookup: lookupFor(reply.text, scenario, index),
        },
        limits: await limitsFor(req.ip, 'messages'),
      });
    } catch (error) {
      // Nothing was saved, so the visitor can send the message again.
      const aborted = controller.signal.aborted;
      if (call.status === 'pending') {
        call.set({
          status: aborted ? 'aborted' : 'failed',
          costUsd:
            error instanceof PartnerError ? (error.usage?.costUsd ?? 0) : 0,
        });
        await call.save();
      }
      if (!aborted) {
        console.error('Embed reply failed:', error);
        send({
          type: 'error',
          error:
            error instanceof PartnerError && error.kind === 'refusal'
              ? 'The partner couldn’t reply to that. Try saying it another way.'
              : 'The partner couldn’t reply. Please try again.',
        });
      }
    } finally {
      if (!controller.signal.aborted) await corrected?.catch(() => {});
      end();
    }
  });

  /** The mistakes in a message, or null if the call failed. */
  async function correct(
    scenario: ConversationScenario,
    message: string,
    partnerMessage: string,
  ) {
    const call = await EmbedCallModel.create({
      role: 'corrector',
      model: CORRECTOR_MODEL,
      promptVersion: CORRECTOR_PROMPT_VERSION,
    });
    try {
      const out = await correctMessage(
        correctorInput(scenario, await content.get(), message, partnerMessage),
        options.corrector!,
      );
      call.set({ status: 'ok', costUsd: out.costUsd });
      await call.save();
      return out.corrections;
    } catch (error) {
      console.error('Embed correction failed:', error);
      call.set({
        status: 'failed',
        costUsd: error instanceof CorrectorError ? error.costUsd : 0,
      });
      await call.save().catch(() => {});
      return null;
    }
  }

  return router;
}
