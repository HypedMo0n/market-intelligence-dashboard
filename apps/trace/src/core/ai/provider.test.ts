import {
  buildPrompt,
  DEFAULT_COST_POLICY,
  GuardedModelClient,
  ModelTimeoutError,
  RateLimitError,
  SYSTEM_CONSTRAINTS,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
  type ResponseCache,
  type UsageStore,
} from './provider';

class MemoryUsage implements UsageStore {
  calls: { userId: string; provider: string }[] = [];
  async countToday(userId: string) {
    return this.calls.filter((c) => c.userId === userId).length;
  }
  async record(userId: string, usage: { provider: string; model: string; inputTokens: number; outputTokens: number }) {
    this.calls.push({ userId, provider: usage.provider });
  }
}

class MemoryCache implements ResponseCache {
  store = new Map<string, { json: unknown; storedAt: number }>();
  async get(key: string) {
    return this.store.get(key) ?? null;
  }
  async set(key: string, json: unknown, storedAt: number) {
    this.store.set(key, { json, storedAt });
  }
}

function makeProvider(
  respond: (req: ModelRequest) => Promise<ModelResponse> | ModelResponse,
): ModelProvider & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    id: 'test-provider',
    displayName: 'Test Provider',
    requests,
    async complete(req) {
      requests.push(req);
      return respond(req);
    },
  };
}

const okResponse = (json: unknown): ModelResponse => ({
  json,
  inputTokens: 100,
  outputTokens: 20,
  provider: 'test-provider',
  model: 'test-model',
  durationMs: 50,
});

const CLASSIFICATION = { screenshotType: 'position_list', confidence: 0.7, reasons: ['rows'] };
const IMAGE = { base64: 'AAAA', mimeType: 'image/jpeg' as const };

describe('buildPrompt', () => {
  it('repeats the constraints on every task', () => {
    for (const task of ['classify', 'extract', 'summarise'] as const) {
      expect(buildPrompt(task, {})).toContain(SYSTEM_CONSTRAINTS);
    }
  });

  it('tells the model that "unknown" is a correct answer', () => {
    expect(buildPrompt('classify', {})).toMatch(/unknown.*correct and useful/i);
  });

  it('forbids advice, prediction, causation and diagnosis', () => {
    expect(SYSTEM_CONSTRAINTS).toMatch(/never give financial/i);
    expect(SYSTEM_CONSTRAINTS).toMatch(/never predict/i);
    expect(SYSTEM_CONSTRAINTS).toMatch(/never state that an event caused/i);
    expect(SYSTEM_CONSTRAINTS).toMatch(/never describe the user psychologically/i);
  });

  it('tells the extraction task not to infer missing values', () => {
    expect(buildPrompt('extract', { screenshotType: 'position_list' })).toMatch(/do not infer it/i);
  });

  it('lists fields already read so they are not re-requested', () => {
    const prompt = buildPrompt('extract', {
      deterministicFields: {
        instrument: {
          key: 'instrument', rawValue: 'EURUSD', normalizedValue: 'EURUSD', confidence: 0.9,
          evidence: [], verificationState: 'verified_visible', extractionMethod: 'ocr_pattern', parserVersion: 'v',
        },
      },
    });
    expect(prompt).toMatch(/already read reliably.*instrument/i);
  });
});

describe('GuardedModelClient', () => {
  const build = (provider: ModelProvider, over: Partial<ConstructorParameters<typeof GuardedModelClient>[0]> = {}) =>
    new GuardedModelClient({ provider, usage: new MemoryUsage(), cache: new MemoryCache(), ...over });

  it('validates a good response', async () => {
    const client = build(makeProvider(() => okResponse(CLASSIFICATION)));
    const result = await client.classify('user1', IMAGE, 'key1');
    expect(result.ok).toBe(true);
  });

  it('rejects a malformed response and does not throw', async () => {
    const client = build(makeProvider(() => okResponse({ nonsense: true })));
    const result = await client.classify('user1', IMAGE, 'key1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('schema');
  });

  it('caches by idempotency key so a retry does not bill twice', async () => {
    const provider = makeProvider(() => okResponse(CLASSIFICATION));
    const usage = new MemoryUsage();
    const client = build(provider, { usage });

    await client.classify('user1', IMAGE, 'same-key');
    await client.classify('user1', IMAGE, 'same-key');

    expect(provider.requests).toHaveLength(1);
    expect(await usage.countToday('user1')).toBe(1);
  });

  it('passes the same idempotency key on every retry', async () => {
    let attempts = 0;
    const provider = makeProvider(() => {
      attempts++;
      if (attempts < 3) throw new Error('transient');
      return okResponse(CLASSIFICATION);
    });
    const client = build(provider);
    await client.classify('user1', IMAGE, 'retry-key');
    expect(provider.requests.map((r) => r.idempotencyKey)).toEqual(['retry-key', 'retry-key', 'retry-key']);
  });

  it('gives up after the retry budget and returns a failure', async () => {
    const provider = makeProvider(() => {
      throw new Error('always fails');
    });
    const client = build(provider);
    const result = await client.classify('user1', IMAGE, 'k');
    expect(result.ok).toBe(false);
    expect(provider.requests).toHaveLength(DEFAULT_COST_POLICY.maxRetries + 1);
  });

  it('enforces the per-user daily limit', async () => {
    const usage = new MemoryUsage();
    const client = build(makeProvider(() => okResponse(CLASSIFICATION)), {
      usage,
      policy: { ...DEFAULT_COST_POLICY, dailyCallLimit: 2 },
    });

    await client.classify('user1', IMAGE, 'k1');
    await client.classify('user1', IMAGE, 'k2');
    await expect(client.classify('user1', IMAGE, 'k3')).rejects.toBeInstanceOf(RateLimitError);
  });

  it('counts limits per user, not globally', async () => {
    const usage = new MemoryUsage();
    const client = build(makeProvider(() => okResponse(CLASSIFICATION)), {
      usage,
      policy: { ...DEFAULT_COST_POLICY, dailyCallLimit: 1 },
    });
    await client.classify('user1', IMAGE, 'k1');
    await expect(client.classify('user2', IMAGE, 'k2')).resolves.toMatchObject({ ok: true });
  });

  it('times out a slow provider', async () => {
    const provider = makeProvider(() => new Promise<ModelResponse>(() => {}));
    const client = build(provider, { policy: { ...DEFAULT_COST_POLICY, timeoutMs: 20, maxRetries: 0 } });
    const result = await client.classify('user1', IMAGE, 'k');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.detail).toMatch(/did not respond within/i);
  });

  it('expires the cache after the TTL', async () => {
    const provider = makeProvider(() => okResponse(CLASSIFICATION));
    let now = 0;
    const client = build(provider, {
      policy: { ...DEFAULT_COST_POLICY, cacheTtlMs: 1000 },
      now: () => now,
    });
    await client.classify('user1', IMAGE, 'k');
    now = 5000;
    await client.classify('user1', IMAGE, 'k');
    expect(provider.requests).toHaveLength(2);
  });

  it('sends only the image it was given, never an original path', async () => {
    const provider = makeProvider(() => okResponse(CLASSIFICATION));
    const client = build(provider);
    await client.classify('user1', { base64: 'REDACTED_IMAGE', mimeType: 'image/jpeg' }, 'k');
    expect(provider.requests[0].imageBase64).toBe('REDACTED_IMAGE');
  });

  it('caps the image size in the default policy', () => {
    expect(DEFAULT_COST_POLICY.maxImageEdge).toBeLessThanOrEqual(1600);
    expect(DEFAULT_COST_POLICY.imageQuality).toBeLessThan(1);
  });

  it('sends no image at all for the summary task', async () => {
    const provider = makeProvider(() => okResponse({ observations: [], question: null }));
    const client = build(provider);
    await client.summarise('user1', 'k', { sessions: 4 });
    expect(provider.requests[0].imageBase64).toBe('');
  });

  it('surfaces a timeout as a typed error class', () => {
    expect(new ModelTimeoutError(100).name).toBe('ModelTimeoutError');
  });
});
