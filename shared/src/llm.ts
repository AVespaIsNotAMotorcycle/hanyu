// The slice of the Anthropic Messages API that grading uses, typed
// structurally so this package needs no SDK (the server and data pipeline
// pass the real client; tests pass fakes), and what calls cost.

export const SONNET = 'claude-sonnet-5-5';
export const HAIKU = 'claude-haiku-5-5';

export interface Pricing {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

/**
 * USD per million tokens for claude-sonnet-5-5 (October 2026,
 * https://platform.claude.com/docs/en/about-claude/pricing).
 */
export const PRICING: Pricing = {
  input: 2,
  output: 10,
  cacheWrite: 2.5,
  cacheRead: 0.1,
};

/**
 * claude-haiku-5-5, for prompts up to 100K tokens (cache writes at 1.25× and
 * reads at 0.1× the input price, as for every model).
 */
export const HAIKU_PRICING: Pricing = {
  input: 0.1,
  output: 0.5,
  cacheWrite: 0.125,
  cacheRead: 0.01,
};

const PRICING_BY_MODEL: Record<string, Pricing> = {
  [SONNET]: PRICING,
  [HAIKU]: HAIKU_PRICING,
};

/** The prices for a model. Throws for one without prices, so costs are never silently wrong. */
export function pricingFor(model: string): Pricing {
  const pricing = PRICING_BY_MODEL[model];
  if (!pricing) throw new Error(`No prices are known for ${model}`);
  return pricing;
}

export interface LlmUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export function costOf(usage: LlmUsage, model: string = SONNET): number {
  const price = pricingFor(model);
  return (
    (usage.input_tokens * price.input +
      usage.output_tokens * price.output +
      (usage.cache_creation_input_tokens ?? 0) * price.cacheWrite +
      (usage.cache_read_input_tokens ?? 0) * price.cacheRead) /
    1_000_000
  );
}

export type JsonSchema = { [key: string]: unknown };

/** Structured outputs requires additionalProperties: false on every object. */
export function closeObjects(schema: JsonSchema): JsonSchema {
  const out: JsonSchema = { ...schema };
  if (out.type === 'object') out.additionalProperties = false;
  if (out.properties) {
    out.properties = Object.fromEntries(
      Object.entries(out.properties as Record<string, JsonSchema>).map(
        ([key, value]) => [key, closeObjects(value)],
      ),
    );
  }
  if (out.items) out.items = closeObjects(out.items as JsonSchema);
  return out;
}

/** A single-turn call that replies with JSON matching a schema. */
export interface JsonCall {
  model: string;
  max_tokens: number;
  system: string;
  output_config: {
    format: { type: 'json_schema'; schema: JsonSchema };
    /** How hard the model thinks; omitted, the model's default. */
    effort?: 'low' | 'medium' | 'high';
  };
  messages: { role: 'user'; content: string }[];
}

export interface JsonReply {
  content: readonly { type: string; text?: string }[];
  usage: LlmUsage;
  stop_reason: string | null;
}

export interface JsonLlm {
  create(params: JsonCall): Promise<JsonReply>;
}

/** The reply's text, parsed as JSON. Throws if it was cut off or isn't JSON. */
export function replyJson<T>(reply: JsonReply): T {
  const text = reply.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      `The reply was not complete JSON (stop reason: ${reply.stop_reason ?? 'unknown'})`,
    );
  }
}
