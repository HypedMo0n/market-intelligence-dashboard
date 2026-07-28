# Known limitations

Written honestly. Everything below is either a deliberate product boundary, a
V1 scope decision, or something that could not be verified in the environment
this was built in — with the exact procedure to verify it.

## Not verified in this environment

The container this was developed in has no macOS, no Xcode, no Android SDK, and
no physical device. The following are **implemented in full with automated
coverage where possible, but have not been executed on real hardware.**

### iOS Share Extension

**Status:** implemented via the `expo-share-intent` config plugin, wired to an
App Group read from `APP_GROUP_IDENTIFIER`. Not built or run.

**Verify on a device:**

1. Set `APP_BUNDLE_IDENTIFIER` and `APP_GROUP_IDENTIFIER` in `.env.local`.
2. Create the App Group in the Apple Developer portal and enable it for both the
   app id and the `.ShareExtension` id.
3. `npx expo prebuild --clean && npm run ios`
4. Open Photos → pick a screenshot → Share → More → enable **Trace** → pin it.
5. Tap Trace. **Expected:** the app opens directly on the redaction review
   screen with the shared image loaded, in under two seconds.
6. Share two images at once. **Expected:** both queue; the first opens for review.
7. Share a non-image (a URL). **Expected:** Trace does not appear in the sheet —
   the activation rules accept images only.

**Most likely failure:** App Group mismatch after changing the identifier without
re-running `prebuild --clean`.

### Android share target

**Status:** implemented as `SEND` and `SEND_MULTIPLE` intent filters for
`image/*` in `app.config.ts`. Not built or run.

**Verify on a device:**

1. `npx expo prebuild --clean && npm run android`
2. Google Photos → pick a screenshot → Share → **Trace**.
3. **Expected:** redaction review opens with the image loaded.
4. Select 3 images → Share → Trace. **Expected:** all three queue.
5. Share a PDF. **Expected:** Trace is not offered.

### On-device OCR

**Status:** the local Expo module `modules/trace-ocr` is written in full — Swift
against Apple Vision, Kotlin against ML Kit Text Recognition v2. Neither has been
compiled. The TypeScript bridge, coordinate normalisation, timeout handling and
the unavailable-engine fallback are all covered by tests.

**Verify on a device:**

1. Build a development build (OCR does not work in Expo Go).
2. *Settings → On this device* should read **Apple Vision** or **Google ML Kit**,
   not "Unavailable".
3. Import a MetaTrader chart screenshot. **Expected:** symbol, timeframe and
   entry are extracted; total local processing under 2 seconds on a modern phone.
4. Rotate a photo 90° before importing. **Expected on Android:** bounding boxes
   still align — the EXIF rotation handling is the thing being tested.
5. Import a deliberately blurry photo of a screen. **Expected:** values appear as
   "Check this" rather than "Read from screen", and nothing is fabricated.

**Specific risk:** Apple Vision reports bounding boxes with a **bottom-left**
origin, and the Swift module flips the Y axis. If redaction boxes appear
vertically mirrored on iOS, that flip is the cause.

### Release builds

**Status:** never executed. `npm run typecheck`, `npm run lint` and `npm test`
all pass, but a green typecheck is not a green Xcode build.

**Verify:**

```bash
eas build --profile production --platform ios
eas build --profile production --platform android
```

Known risk: `useFrameworks: 'static'` (required by some Expo modules) has
historically conflicted with certain Firebase/ML Kit pod combinations. If the iOS
build fails at the pod install step, that is the first thing to look at.

### Notifications and background processing

**Status:** permissions and preferences are implemented; no delivery has been
exercised. `UIBackgroundModes: ['processing']` is declared but background
scheduling is not wired to a task yet.

## Verified

These were executed in this environment and pass:

| Area | Evidence |
| --- | --- |
| Domain logic — parsing, normalization, confidence, duplicates, matching, redaction planning, state machine, queue, review, AI validation | 588 Jest tests |
| Pipeline end-to-end (OCR → redaction → scrub → parse → confirm → match → timeline → completion → export) | 19 integration tests |
| Row-level security, cross-user isolation, append-only enforcement, storage-prefix isolation, full account deletion | 47 SQL assertions against real PostgreSQL 16 |
| Migrations apply cleanly from scratch | `npm run db:test` |
| WCAG AA contrast, both themes, every status colour | `tests/unit/theme.test.ts` |
| Analytics allowlist and crash scrubbing against hostile payloads | `tests/unit/privacy.test.ts` |
| No secrets or real personal data in any tracked file | `tests/unit/no-real-data.test.ts` |
| TypeScript strict, ESLint zero warnings | `npm run verify` |

## Product boundaries (deliberate, permanent)

Trace does not and will not: execute transactions, connect to funds, produce buy
or sell signals, recommend entries, exits, stops or position sizes, promise
profitability, predict price movement, present itself as financial advice, assess
users psychologically, or claim an economic event caused a price movement.

There are no streaks, no leaderboards, no profit scores, and no re-engagement
notifications. These are not features awaiting implementation.

## V1 scope

**Platforms.** MetaTrader 4/5 and TradingView only. Everything else is a
low-confidence generic capture with nothing extracted. Trace does not claim
universal broker support.

**Orientation.** Portrait mobile screenshots are tuned. Landscape and tablet
layouts fall back to loose matching with lower confidence.

**Language.** Label patterns are English, with partial coverage for common
Spanish, French and German MetaTrader builds. Right-to-left and non-Latin builds
are not covered.

**Multiple positions.** A screen showing several open positions produces one set
of fields — the first row wins. The other rows are surfaced for confirmation
rather than parsed.

**Voice notes.** Capped at 15 seconds. Transcription is a device capability;
transcripts are drafts until the user confirms them.

**Scheduled context.** Hidden entirely unless a verified event source is
configured. Trace generates no placeholder events.

**Web.** `src/core` runs anywhere, but the app targets iOS and Android. There is
no secure storage or on-device OCR in a browser.

## Known parser gaps

**MetaTrader**
- Custom broker white-label skins can rename the tab bar, lowering detection
  confidence.
- The chart price axis is read positionally; a hidden axis leaves current price
  missing.
- Account currency usually sits inside the redacted header, so it is normally
  missing by design.

**TradingView**
- Charts carry no broker data, so size, P/L and open/closed state are *always*
  missing. This is correct, not a bug.
- Entry, target and stop are only read when the Long/Short Position drawing tool
  is on the chart.
- The paper-trading panel is classified `unknown` rather than parsed, to avoid
  presenting simulated fills as broker records.

**Generic**
- Only an instrument symbol and a timeframe token are attempted. Nothing is ever
  auto-accepted.

## Implementation gaps

Honest list of what is scaffolded but not fully wired:

1. **Redaction recomposition for multi-band images.** When redactions split an
   image into several strips, `applyRedactions` currently keeps the largest strip
   (which is where the chart lives) rather than recomposing all of them. The
   discarded strips are typically the account header and tab bar, neither of
   which contributes to extraction — but a multi-band case in the middle of a
   chart would lose chart area. Single-band, the overwhelmingly common case, is
   handled correctly.
2. **Perceptual hashing** has its algorithm (`averageHash`) implemented and
   tested, but the 8×8 greyscale reduction that feeds it needs a native or
   canvas-backed downsample that is not yet wired.
3. **Voice notes** have schema, storage bucket, duration constraint and timeline
   rendering; the recording UI is not built.
4. **Scheduled context** has full attachment logic, provenance requirements and
   anti-causal-language tests; no event source is configured, so the feature is
   hidden.
5. **Weekly review** is computed and rendered; the notification that offers it is
   not scheduled.
6. **Offline queue** logic is complete and tested; the encrypted on-device
   persistence layer uses the in-memory shape and needs `expo-file-system` wiring.
7. **Edge Functions** for cloud extraction and export archive generation are
   specified by the database functions they call, but the function bodies are not
   written — the app currently calls the SQL functions directly, which works and
   is RLS-protected, but a large export would be better streamed from a function.

## Performance

Targets are stated but unmeasured on hardware. The two-second app-usable and
one-second OCR-start targets need a physical device with a release build.

Long lists are virtualised (`FlatList` with bounded render windows) and the
domain layer is allocation-light, but neither has been profiled.
