// One OpenAI request for a whole group of plain strings. The browser app (no server) and the server both
// use it; each passes its own way to send the HTTP request, everything else is shared.
import { OPENAI_MODEL, SYSTEM_INSTRUCTION, providerHttpError } from '../../shared/translateCore';
import { BatchFormatError, acceptBatchText, buildBatchPrompt, parseBatchReply } from './batchCore';

export const OPENAI_BATCH_TIMEOUT_MS = 25000;

const OPENAI_BATCH_SCHEMA = {
  name: 'translations',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      translations: {
        type: 'array',
        items: {
          type: 'object',
          properties: { id: { type: 'integer' }, text: { type: 'string' } },
          required: ['id', 'text'],
          additionalProperties: false,
        },
      },
    },
    required: ['translations'],
    additionalProperties: false,
  },
};

export interface OpenAiPostResult {
  ok: boolean;
  status: number;
  data: unknown;
}

export interface OpenAiBatchResult {
  /** One slot per input text: the accepted translation, or null (the caller handles that string). */
  translations: Array<string | null>;
  usage?: { inputTokens?: number; outputTokens?: number };
}

/**
 * Translates plain strings with ONE OpenAI request. A text the reply has no clean entry for comes back
 * null; a reply that is not the expected list gives nulls for the whole group. An HTTP error (bad key,
 * rate limit, outage) throws. `providerName` is the label in that error message.
 */
export async function openAiTranslateBatch(
  post: (body: unknown) => Promise<OpenAiPostResult>,
  texts: readonly string[],
  targetLang: string,
  sourceLang: string,
  providerName: string
): Promise<OpenAiBatchResult> {
  const res = await post({
    model: OPENAI_MODEL,
    temperature: 0.1,
    response_format: { type: 'json_schema', json_schema: OPENAI_BATCH_SCHEMA },
    messages: [
      { role: 'system', content: SYSTEM_INSTRUCTION },
      { role: 'user', content: buildBatchPrompt(texts, targetLang, undefined, sourceLang, 'translations') },
    ],
  });
  if (!res.ok) throw providerHttpError(providerName, res.status);
  const data = (res.data || {}) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  // Tokens are billed for every reply that arrives, even one rejected below.
  const usage = data.usage ? { inputTokens: data.usage.prompt_tokens, outputTokens: data.usage.completion_tokens } : undefined;
  const content = data.choices?.[0]?.message?.content;
  if (!content || !content.trim()) return { translations: texts.map(() => null), usage };
  try {
    const raw = parseBatchReply(content, texts.length);
    return { translations: texts.map((src, i) => acceptBatchText(src, raw[i], targetLang)), usage };
  } catch (err) {
    if (err instanceof BatchFormatError) return { translations: texts.map(() => null), usage };
    throw err;
  }
}
