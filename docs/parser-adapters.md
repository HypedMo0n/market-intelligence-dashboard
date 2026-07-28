# Adding a platform parser

A platform adapter is a declarative file. The pipeline does not change when you
add one.

## The interface

```ts
interface PlatformAdapter {
  id: Platform;
  displayName: string;
  parserVersion: string;
  knownLimitations: string[];
  detectPlatform(ctx: ParseContext): PlatformDetection;
  detectScreenshotType(ctx: ParseContext): TypeDetection;
  extractFields(ctx: ParseContext, type: ScreenshotType): FieldMap;
}
```

`ParseContext` gives you the OCR result (already scrubbed of sensitive text), the
user's timezone, and a locale hint. You never see the image.

## Steps

### 1. Collect fixtures first

Before writing any regex, add OCR fixtures to `fixtures/screenshots.ts` for the
screens you intend to support. Cover at minimum: light theme, dark theme, a
screen with a field missing, and a comma-decimal locale.

Fixtures are block lists in normalized coordinates, not images:

```ts
export const myPlatformChart: Fixture = {
  id: 'myplatform-chart',
  description: 'MyPlatform mobile, light theme, EURUSD 15m chart.',
  purpose: 'Baseline extraction for MyPlatform.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: 'aa'.repeat(32),        // placeholder, not a real hash
  perceptualHash: 'f0f0e1e1c3c38787',
  capturedAt: '2026-05-17T13:32:00.000Z',
  blocks: [
    // [text, x, y, width, height, confidence]
    ['EURUSD', 0.06, 0.06, 0.18, 0.025, 0.97],
    ['15m',    0.28, 0.06, 0.07, 0.025, 0.96],
  ],
};
```

**Never use real account data.** `tests/unit/no-real-data.test.ts` enforces this:
account numbers must be the known-fake placeholder, emails must end in
`example.com`, balances must be round synthetic values, and every `sha256` must
be a repeated two-character pattern.

### 2. Define regions

```ts
export const MY_REGIONS: Record<string, Region> = {
  toolbar: { id: 'toolbar', top: 0.03, bottom: 0.13, description: 'Symbol and timeframe.' },
  header:  { id: 'header',  top: 0.03, bottom: 0.32, description: 'Toolbar, allowing for a shifted layout.' },
  chart:   { id: 'chart',   top: 0.13, bottom: 0.78, description: 'Chart canvas.' },
  tabBar:  { id: 'tabBar',  top: 0.88, bottom: 1,    description: 'Bottom navigation.' },
};
```

Define a **wide fallback region** alongside each strict one. A notification
banner, an open drawer or a taller status bar all shift the layout, and a parser
that only knows one offset fails on a perfectly ordinary screenshot. Values found
in the wide region score `positional` rather than `anchored`, so the looser search
costs confidence rather than correctness.

### 3. Detect the platform

Score independent signals and explain each one. Every reason string is shown to
the user in the debug view.

```ts
function detectPlatform(ctx: ParseContext): PlatformDetection {
  const reasons: string[] = [];
  let score = 0;

  if (countMatches(ctx.ocr, TAB_WORDS) >= 3) {
    score += 0.45;
    reasons.push('Bottom navigation shows MyPlatform tabs.');
  }

  // Subtract for signals that rule your platform OUT. This is what stops two
  // adapters both claiming the same screenshot.
  if (/\btradingview\b/i.test(ctx.ocr.fullText)) {
    score -= 0.5;
    reasons.push('TradingView branding present — not MyPlatform.');
  }

  return { platform: 'myplatform', confidence: clamp(score), reasons };
}
```

An adapter must reach **0.55** to be selected, and must beat the runner-up by
**0.15**. Two adapters scoring ~0.6 means the image is ambiguous, and parsing it
with either would be a coin flip presented as a fact — so the registry falls back
to the generic adapter instead.

### 4. Detect the screen type

Return `unknown` whenever you are not certain. `unknown` produces **no extracted
fields at all**, which is the correct outcome: extracting from a screen you could
not identify is how false records get created.

A trap worth knowing about: the bottom tab bar contains the words "Trade" and
"History" on every MetaTrader screen. Matching the full OCR text would classify
every screen as a history screen. Restrict screen-type detection to content above
the tab bar:

```ts
function contentText(ctx: ParseContext): string {
  return ctx.ocr.blocks
    .filter((b) => b.boundingBox.y + b.boundingBox.height / 2 < MY_REGIONS.tabBar.top)
    .map((b) => b.text)
    .join('\n');
}
```

### 5. Extract fields

Use the helpers in `src/core/adapters/shared.ts`: `findFirst`, `findAll`,
`valueForLabel`, `PRICE_TOKEN`, `SIZE_TOKEN`, `looksDegraded`.

```ts
const slHit = valueForLabel(ctx.ocr, /\bstop ?loss\b/i, PRICE_TOKEN);
const stop = normalizePrice(slHit?.raw, hint);

fields.stop_price = stop !== null
  ? buildField({
      key: 'stop_price',
      rawValue: slHit!.raw,          // exactly what was on screen
      normalizedValue: stop,
      confidence: scoreField({
        ocrConfidence: slHit!.block.confidence,
        patternStrength: 'labelled',
        inExpectedRegion: true,
        corroborations: 0,
        degradedImage: looksDegraded(ctx.ocr),
      }),
      evidence: [{ source: 'ocr_line', detail: 'Value beside the Stop Loss label.' }],
      extractionMethod: 'ocr_pattern',
      parserVersion: MY_PARSER_VERSION,
    })
  : missingField('stop_price', MY_PARSER_VERSION, 'No stop level displayed on this screen.');
```

Rules that are not negotiable:

- **A field that is not visible is `missing`.** Never `0`, never `''`, never
  inferred from a sibling field. Use `missingField()` with a reason the user can
  read.
- **Keep the raw text.** `rawValue` is exactly what was on screen; it is what
  makes a record auditable, and it is what learned rules match on.
- **Say why a field is missing.** "No stop level displayed on this screen" tells
  the user something. A blank does not.
- **Fields your platform structurally cannot show are always `missing`, with a
  structural reason.** Record it in `STRUCTURALLY_ABSENT` in
  `src/core/ai/merge.ts` too, so the AI fallback cannot hallucinate them.

### 6. Pattern strength

| Strength | Base | Use when |
| --- | --- | --- |
| `anchored` | 0.90 | platform-specific pattern, label + value + units |
| `labelled` | 0.78 | found next to a recognised label |
| `positional` | 0.60 | right screen region, no label |
| `loose` | 0.40 | generic shape, anywhere on screen |

Only `anchored` and `labelled` clear the 0.82 auto-accept threshold. Everything
else is confirmed by the user, which is the correct default.

### 7. Document the limitations honestly

`knownLimitations` is rendered in *Settings → Supported platforms*. Write what
your parser genuinely cannot do:

```ts
knownLimitations: [
  'Only portrait mobile screenshots are tuned; landscape falls back to loose matching.',
  'Account number, balance and broker name are redacted before extraction, so they are never captured.',
  'Multiple open positions on one screen produce a single set of fields.',
  'Right-to-left locale builds are not covered by the label patterns.',
],
```

A user who reads that the parser cannot see their broker's size column will stop
wondering why the field is always empty. This is the cheapest support you will
ever write.

### 8. Register it

```ts
// src/core/adapters/registry.ts
export const SPECIFIC_ADAPTERS: PlatformAdapter[] = [
  metaTraderAdapter,
  tradingViewAdapter,
  myPlatformAdapter,
];
```

The generic adapter is deliberately excluded from detection — it is only ever the
fallback.

### 9. Test it

Add cases to `src/core/adapters/adapters.test.ts`. At minimum:

- the platform is detected above threshold on your fixtures;
- your adapter does **not** claim other platforms' fixtures;
- other adapters do **not** claim yours;
- each screen type classifies correctly;
- an unsupported layout returns `unknown` with no fields;
- missing fields are `missing`, not zero;
- a comma-decimal fixture yields identical numbers to the dot-decimal one;
- degraded images lower confidence rather than fabricating values;
- pathological input (empty OCR, zero dimensions, 500-character tokens) does not
  throw.

## Versioning

`parserVersion` is `family@date`, e.g. `metatrader@2026.07.1`. Learned rules match
on the **family** only, so a version bump keeps working rules alive. Bump the
date whenever extraction behaviour changes; every field records the version that
produced it, so a regression is traceable to a specific parser.

## Checklist

- [ ] Fixtures added, with no real account data
- [ ] Strict and wide regions defined
- [ ] Platform detection scores positively AND negatively
- [ ] Screen-type detection ignores the tab bar
- [ ] `unknown` returns no fields
- [ ] Missing fields use `missingField()` with a readable reason
- [ ] Raw values preserved alongside normalized ones
- [ ] Structurally-absent fields listed in `STRUCTURALLY_ABSENT`
- [ ] `knownLimitations` written honestly
- [ ] Registered in `SPECIFIC_ADAPTERS`
- [ ] Tests cover detection, extraction, missing fields, locale, degradation
- [ ] `npm run verify` passes
