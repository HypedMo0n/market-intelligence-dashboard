/**
 * Model-provider abstraction and cost controls.
 *
 * Nothing above this layer knows which model is in use. Swapping providers means
 * implementing `ModelProvider` and changing one registration.
 *
 * Cost controls live here rather than at the call site so they cannot be
 * bypassed by a new feature: per-user limits, caching, timeouts, retries and
 * idempotency are all enforced by `GuardedModelClient`.
 */

import type { z } from 'zod';
import type { FieldMap, Platform, ScreenshotType } from '../types';
import {
  aiClassificationSchema,
  aiSummarySchema,
  validateAiResponse,
  validateFieldExtraction,
  type AiClassification,
  type AiFieldExtraction,
  type AiSummary,
  type ValidationFailure,
  type ValidationResult,
} from './schema';

// ---------------------------------------------------------------------------
// Provider interface
// ---------------------------------------------------------------------------

export interface ModelRequest {
  /** Base64 image, already redacted and downscaled. Never the original. */
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  /** Task-specific instruction. Built by `buildPrompt`. */
  instruction: string;
  /** JSON schema name for providers that support structured output. */
  schemaName: string;
  /** Hard timeout in ms. */
  timeoutMs: number;
  /** Deduplication key. Same key + same provider must never bill twice. */
  idempotencyKey: string;
}

export interface ModelResponse {
  /** Parsed JSON. Providers are responsible for extracting it from the reply. */
  json: unknown;
  /** For usage monitoring. Zero when the provider does not report it. */
  inputTokens: number;
  outputTokens: number;
  provider: string;
  model: string;
  durationMs: number;
}

export interface ModelProvider {
  id: string;
  /** Human-readable, shown in Settings so the user knows what processes their data. */
  displayName: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
}

// ---------------------------------------------------------------------------
// Cost controls
// ---------------------------------------------------------------------------

export interface CostPolicy {
  /** Maximum fallback calls per user per rolling day. */
  dailyCallLimit: number;
  /** Maximum image edge length sent to the model, in pixels. */
  maxImageEdge: number;
  /** JPEG quality for the downscaled derivative, 0..1. */
  imageQuality: number;
  timeoutMs: number;
  maxRetries: number;
  /** How long a cached result stays valid, in ms. */
  cacheTtlMs: number;
}

export const DEFAULT_COST_POLICY: CostPolicy = {
  dailyCallLimit: 40,
  // 1024px is enough for OCR-grade text in a mobile screenshot and roughly
  // quarters the token cost versus sending a full-resolution image.
  maxImageEdge: 1024,
  imageQuality: 0.7,
  timeoutMs: 20_000,
  maxRetries: 2,
  cacheTtlMs: 7 * 24 * 60 * 60 * 1000,
};

export interface UsageStore {
  /** Calls made by this user in the current rolling day. */
  countToday(userId: string): Promise<number>;
  record(userId: string, usage: { provider: string; model: string; inputTokens: number; outputTokens: number }): Promise<void>;
}

export interface ResponseCache {
  get(key: string): Promise<{ json: unknown; storedAt: number } | null>;
  /**
   * `storedAt` is supplied by the caller rather than read from the store's own
   * clock, so freshness is always judged against a single time source.
   */
  set(key: string, json: unknown, storedAt: number): Promise<void>;
}

export class RateLimitError extends Error {
  constructor(public readonly limit: number) {
    super(`Daily AI assist limit of ${limit} reached.`);
    this.name = 'RateLimitError';
  }
}

export class ModelTimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`The model did not respond within ${timeoutMs}ms.`);
    this.name = 'ModelTimeoutError';
  }
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

/**
 * Shared preamble. Repeated on every call because a model that drifts on one
 * request is a model that writes advice into someone's journal.
 */
export const SYSTEM_CONSTRAINTS = [
  'You read mobile trading-platform screenshots and report only what is literally visible.',
  'You never give financial, investment, legal or tax advice.',
  'You never recommend an action, a level, a size, or a direction.',
  'You never predict future prices or describe an outcome as likely.',
  'You never state that an event caused a price movement.',
  'You never describe the user psychologically.',
  'If a value is not visible, report it as not visible. Do not infer it from other values.',
  'Respond only with JSON matching the requested schema. No prose, no markdown fences.',
].join(' ');

export type AiTask = 'classify' | 'extract' | 'summarise';

export function buildPrompt(
  task: AiTask,
  context: { platformHint?: Platform; screenshotType?: ScreenshotType; deterministicFields?: FieldMap },
): string {
  switch (task) {
    case 'classify':
      return [
        SYSTEM_CONSTRAINTS,
        'Task: identify which kind of trading-platform screen this image shows.',
        'Choose "unknown" whenever you are not sure. "unknown" is a correct and useful answer.',
        context.platformHint && context.platformHint !== 'unknown'
          ? `A deterministic parser suspected this is ${context.platformHint}, but it was not confident. Judge independently.`
          : '',
        'Return: {"screenshotType": <type>, "confidence": <0-1>, "reasons": [<short strings>]}',
      ]
        .filter(Boolean)
        .join('\n');

    case 'extract': {
      const alreadyRead = context.deterministicFields
        ? Object.entries(context.deterministicFields)
            .filter(([, f]) => f && f.normalizedValue !== null)
            .map(([k]) => k)
        : [];
      return [
        SYSTEM_CONSTRAINTS,
        `Task: read the visible values from this ${context.screenshotType?.replace(/_/g, ' ') ?? 'trading'} screen.`,
        alreadyRead.length > 0
          ? `These were already read reliably and do not need re-reading: ${alreadyRead.join(', ')}.`
          : '',
        'For every field you report, quote the exact on-screen text in rawValue and say where you read it in evidence.',
        'List every field you could not see in notVisible. Do not report a field in both places.',
        'Return: {"fields": [{"key","rawValue","confidence","evidence"}], "notVisible": [<keys>]}',
      ]
        .filter(Boolean)
        .join('\n');
    }

    case 'summarise':
      return [
        SYSTEM_CONSTRAINTS,
        'Task: describe patterns in records the user has already confirmed.',
        'Every observation must be a count or a comparison of counts, with the basis stated.',
        'Do not comment on profit, loss, skill, discipline or emotion.',
        'Optionally end with one open reflective question about their own process.',
        'Return: {"observations": [{"text","basis"}], "question": <string|null>}',
      ].join('\n');
  }
}

// ---------------------------------------------------------------------------
// Guarded client
// ---------------------------------------------------------------------------

export interface GuardedClientOptions {
  provider: ModelProvider;
  policy?: CostPolicy;
  usage: UsageStore;
  cache: ResponseCache;
  now?: () => number;
}

/**
 * Wraps a provider with the controls every call must obey. All AI access in the
 * app goes through this class.
 */
export class GuardedModelClient {
  private readonly policy: CostPolicy;
  private readonly now: () => number;

  constructor(private readonly options: GuardedClientOptions) {
    this.policy = options.policy ?? DEFAULT_COST_POLICY;
    this.now = options.now ?? (() => Date.now());
  }

  get provider(): ModelProvider {
    return this.options.provider;
  }

  async classify(
    userId: string,
    image: { base64: string; mimeType: ModelRequest['mimeType'] },
    idempotencyKey: string,
    context: { platformHint?: Platform } = {},
  ): Promise<ValidationResult<AiClassification>> {
    return this.run(userId, image, idempotencyKey, 'classify', aiClassificationSchema, buildPrompt('classify', context));
  }

  async extract(
    userId: string,
    image: { base64: string; mimeType: ModelRequest['mimeType'] },
    idempotencyKey: string,
    context: { screenshotType?: ScreenshotType; deterministicFields?: FieldMap } = {},
  ): Promise<ValidationResult<AiFieldExtraction>> {
    const raw = await this.rawCall(userId, image, idempotencyKey, 'extract', buildPrompt('extract', context));
    if (!raw.ok) return raw;
    return validateFieldExtraction(raw.json);
  }

  async summarise(
    userId: string,
    idempotencyKey: string,
    payload: unknown,
  ): Promise<ValidationResult<AiSummary>> {
    // The summary task sends structured counts, never an image and never raw
    // journal text — so nothing identifying leaves the device for this call.
    const cacheKey = `${this.options.provider.id}:summarise:${idempotencyKey}`;
    const cached = await this.options.cache.get(cacheKey);
    if (cached && this.now() - cached.storedAt < this.policy.cacheTtlMs) {
      return validateAiResponse(aiSummarySchema, cached.json);
    }

    const count = await this.options.usage.countToday(userId);
    if (count >= this.policy.dailyCallLimit) throw new RateLimitError(this.policy.dailyCallLimit);

    const response = await this.withTimeout(
      this.options.provider.complete({
        imageBase64: '',
        mimeType: 'image/jpeg',
        instruction: `${buildPrompt('summarise', {})}\n\nData:\n${JSON.stringify(payload)}`,
        schemaName: 'trace_summary_v1',
        timeoutMs: this.policy.timeoutMs,
        idempotencyKey,
      }),
    );

    await this.options.usage.record(userId, {
      provider: response.provider,
      model: response.model,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
    });
    await this.options.cache.set(cacheKey, response.json, this.now());
    return validateAiResponse(aiSummarySchema, response.json);
  }

  private async run<T>(
    userId: string,
    image: { base64: string; mimeType: ModelRequest['mimeType'] },
    idempotencyKey: string,
    task: AiTask,
    schema: z.ZodType<T>,
    instruction: string,
  ): Promise<ValidationResult<T>> {
    const raw = await this.rawCall(userId, image, idempotencyKey, task, instruction);
    if (!raw.ok) return raw;
    return validateAiResponse(schema, raw.json);
  }

  private async rawCall(
    userId: string,
    image: { base64: string; mimeType: ModelRequest['mimeType'] },
    idempotencyKey: string,
    task: AiTask,
    instruction: string,
  ): Promise<{ ok: true; json: unknown } | ValidationFailure> {
    const cacheKey = `${this.options.provider.id}:${task}:${idempotencyKey}`;

    const cached = await this.options.cache.get(cacheKey);
    if (cached && this.now() - cached.storedAt < this.policy.cacheTtlMs) {
      return { ok: true, json: cached.json };
    }

    const count = await this.options.usage.countToday(userId);
    if (count >= this.policy.dailyCallLimit) throw new RateLimitError(this.policy.dailyCallLimit);

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.policy.maxRetries; attempt++) {
      try {
        const response = await this.withTimeout(
          this.options.provider.complete({
            imageBase64: image.base64,
            mimeType: image.mimeType,
            instruction,
            schemaName: `trace_${task}_v1`,
            timeoutMs: this.policy.timeoutMs,
            // Same key on every retry: a provider that already charged us must
            // return the same answer rather than bill again.
            idempotencyKey,
          }),
        );

        await this.options.usage.record(userId, {
          provider: response.provider,
          model: response.model,
          inputTokens: response.inputTokens,
          outputTokens: response.outputTokens,
        });
        await this.options.cache.set(cacheKey, response.json, this.now());
        return { ok: true, json: response.json };
      } catch (error) {
        lastError = error;
        if (error instanceof RateLimitError) throw error;
      }
    }

    return {
      ok: false,
      reason: 'empty',
      detail: lastError instanceof Error ? lastError.message : 'The model could not be reached.',
    };
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new ModelTimeoutError(this.policy.timeoutMs)), this.policy.timeoutMs);
      promise.then(
        (v) => { clearTimeout(timer); resolve(v); },
        (e) => { clearTimeout(timer); reject(e); },
      );
    });
  }
}
