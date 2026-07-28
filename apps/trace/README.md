# Trace

**Share your screenshots. Trace organises them into a private, trustworthy session journal automatically.**

Trace is a mobile-first educational market-analysis journal. It turns screenshots
from supported charting platforms into organised session timelines with minimal
manual entry.

Trace does **not** execute transactions, connect to funds, provide buy or sell
signals, recommend entries, exits, stops or position sizes, promise
profitability, predict price movement, present itself as financial advice, or
assess users psychologically.

> Trace is an educational journaling and record-organization tool. It does not
> execute transactions or provide financial, investment, legal or tax advice.
> Extracted information may be incomplete or inaccurate and must be reviewed by
> the user.

---

## Contents

- [Requirements](#requirements)
- [Install dependencies](#install-dependencies)
- [Configure Supabase](#configure-supabase)
- [Run migrations](#run-migrations)
- [Start local development](#start-local-development)
- [Create development builds](#create-development-builds)
- [Run tests](#run-tests)
- [Run Maestro flows](#run-maestro-flows)
- [Configure OCR](#configure-ocr)
- [Configure the optional AI fallback](#configure-the-optional-ai-fallback)
- [Configure Sentry](#configure-sentry)
- [Build iOS and Android releases](#build-ios-and-android-releases)
- [Test share extensions](#test-share-extensions)
- [Rotate secrets](#rotate-secrets)
- [Delete test data](#delete-test-data)
- [Project layout](#project-layout)
- [Further documentation](#further-documentation)

---

## Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 20.19+ or 22.12+ | `node -v` |
| npm | 10+ | ships with Node |
| Expo SDK | 57 | pinned in `package.json` |
| Xcode | 16+ | iOS builds only, macOS only |
| Android Studio | Ladybug+ | Android SDK 35 |
| Supabase CLI | 2.x | `brew install supabase/tap/supabase` |
| PostgreSQL client | 14+ | `psql`, for `npm run db:test` |
| Maestro | 1.39+ | optional, for E2E flows |
| Docker | any recent | only for `supabase start` |

**Trace requires a development build.** It will not run in Expo Go: the Share
Extension, the Android share target and on-device OCR are all native code that
Expo Go does not contain. See [Create development builds](#create-development-builds).

---

## Install dependencies

```bash
cd apps/trace
npm install
```

Then copy the environment template:

```bash
cp .env.example .env.local
```

`.env.local` is git-ignored. Nothing in it is committed, and a CI test fails the
build if a secret-shaped string appears in any tracked file.

---

## Configure Supabase

### Option A — local stack (recommended for development)

```bash
supabase start
```

This prints an API URL and an anon key. Put them in `.env.local`:

```bash
EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon key from supabase start>
```

> On a physical device, `127.0.0.1` points at the phone. Use your machine's LAN
> address instead, e.g. `http://192.168.1.20:54321`.

### Option B — hosted project

1. Create a project at <https://supabase.com/dashboard>.
2. Copy **Project URL** and the **publishable (anon) key** from
   *Project Settings → API* into `.env.local`.
3. Under *Authentication → Providers*, enable **Email** and turn on
   *Confirm email*. Trace uses magic links only; there is no password flow.
4. For Sign in with Apple, enable the **Apple** provider and supply your Services
   ID, Team ID, Key ID and `.p8` key.
5. Under *Authentication → URL Configuration*, add the redirect URL
   `trace://auth-callback`.

The anon key is safe to ship in a mobile binary: every table has row-level
security, so the key alone grants access to nothing. See
[docs/privacy.md](docs/privacy.md).

---

## Run migrations

### Local

```bash
supabase db reset          # applies every migration from scratch
# or, without dropping data:
supabase migration up
```

### Hosted

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

Migrations live in `supabase/migrations/` and are applied in filename order:

| File | Contents |
| --- | --- |
| `20260701000000_initial_schema.sql` | tables, enums, indexes, append-only triggers |
| `20260701000100_row_level_security.sql` | RLS policies, cross-table ownership triggers, grants |
| `20260701000200_storage.sql` | five private buckets and their policies |
| `20260701000300_account_functions.sql` | export, deletion, rate limiting, idempotent job claim |

### Verify row-level security

```bash
npm run db:test
```

This creates a throwaway database, applies every migration, and runs
`supabase/tests/rls.test.sql` — 47 assertions covering cross-user isolation,
append-only enforcement, storage-prefix isolation, and complete account deletion.
It exits non-zero if any assertion fails.

Against the local Supabase stack it needs no arguments. Against any other
PostgreSQL 14+ instance (this is what CI uses, since it needs no Docker):

```bash
TRACE_TEST_DATABASE_URL=postgresql://user@127.0.0.1:5432/postgres npm run db:test
```

The shim in `supabase/tests/00_supabase_shim.sql` recreates only the Supabase
objects the migrations depend on (`auth.users`, `auth.uid()`, the `anon` and
`authenticated` roles, `storage.objects`). It is a no-op on a real project.

---

## Start local development

```bash
npm start          # Metro, for a development build
```

Then open the app on a device or simulator that already has a development build
installed. `npm start` will not work with Expo Go.

---

## Create development builds

### Locally

```bash
npx expo prebuild --clean       # generates ios/ and android/
npm run ios                     # macOS only
npm run android
```

`ios/` and `android/` are git-ignored: they are generated from `app.config.ts`
and the config plugins, and editing them directly means the next prebuild
silently discards your change.

### With EAS

```bash
npm install -g eas-cli
eas login
eas init                        # writes EAS_PROJECT_ID
eas build --profile development --platform ios
eas build --profile development --platform android
```

Set the identifiers before building, either in `.env.local` or as EAS secrets:

```bash
APP_BUNDLE_IDENTIFIER=com.yourorg.trace
ANDROID_PACKAGE=com.yourorg.trace
APP_GROUP_IDENTIFIER=group.com.yourorg.trace
```

The App Group identifier must match exactly between the app and the Share
Extension; both read it from this one variable.

---

## Run tests

```bash
npm test                  # every Jest project
npm run test:unit         # domain layer only, fast
npm run test:integration  # pipeline wired end-to-end
npm run db:test           # migrations + RLS isolation
npm run typecheck
npm run lint
npm run verify            # all of the above
```

Three Jest projects:

- **unit** — `src/core/**` and `tests/unit/**` under plain Node. The whole domain
  layer (parsing, redaction, confidence, matching, duplicates, queue, review) has
  no React Native imports, so it runs without a bundler. A lint rule enforces
  that boundary.
- **integration** — `tests/integration/**`. Real modules wired together in
  production order; only the OCR engine is substituted with a fixture replayer.
- **component** — `tests/component/**` under `jest-expo`.

---

## Run Maestro flows

```bash
brew install maestro                    # or see maestro.mobile.dev
export MAESTRO_APP_ID=com.yourorg.trace
export MAESTRO_TEST_EMAIL=you+trace@example.com

maestro test .maestro                   # all flows in order
maestro test .maestro/02-import-and-redact.yaml
```

| Flow | Covers |
| --- | --- |
| `01-sign-in` | email magic-link sign-in |
| `02-import-and-redact` | import a screenshot, review redactions |
| `03-confirm-fields` | bounded confirmation burst, skip, undo |
| `04-session-timeline` | session detail and timeline |
| `05-export-and-delete` | export, then account deletion (**destructive**) |
| `06-accessibility` | tab labels, status text, disclaimer |

`05-export-and-delete` deletes the account it runs against. Use a disposable one.

---

## Configure OCR

Text recognition is on-device and needs no configuration or API key:

| Platform | Engine | Source |
| --- | --- | --- |
| iOS 13+ | Apple Vision | system framework |
| Android 7+ | ML Kit Text Recognition v2 | bundled model, ~4 MB |

Both ship inside the local Expo module at `modules/trace-ocr`. The ML Kit model
is bundled rather than downloaded on demand, because Trace's privacy model
requires OCR to complete *before* anything can be uploaded — an undownloaded
model would block capture entirely.

If the native module is not linked (Expo Go, or a simulator built before the
module existed), Trace falls back to a stub that returns no text and reports
itself as unavailable in *Settings → On this device*. That distinction matters:
"text recognition is unavailable" and "nothing was visible in this screenshot"
are different statements, and Trace never conflates them.

---

## Configure the optional AI fallback

Trace works fully without any AI provider. The fallback only runs when
deterministic parsing is uncertain, and its output can never be auto-accepted.

```bash
EXPO_PUBLIC_AI_FALLBACK_ENABLED=true
```

The API key belongs on the server, never in the app bundle:

```bash
supabase secrets set TRACE_AI_PROVIDER=anthropic
supabase secrets set TRACE_AI_MODEL=claude-sonnet-5
supabase secrets set TRACE_AI_API_KEY=<your key>
```

Constraints enforced in code (`src/core/ai/`):

- Output must satisfy a Zod schema exactly; malformed responses are rejected
  rather than repaired.
- Responses containing recommendation, prediction, causation or psychological
  language are discarded wholesale.
- AI values enter as `inferred` and are capped below the auto-accept threshold,
  so the user always confirms them.
- The model may not "find" a field its platform structurally cannot display.
- Only the redacted, downscaled derivative is sent — never the original.

Cost controls (`GuardedModelClient`): per-user daily limit, response caching by
idempotency key, 1024px image cap, timeout, bounded retries with a stable key.

To switch providers, implement `ModelProvider` and register it. Nothing above
that interface knows which model is in use.

---

## Configure Sentry

```bash
EXPO_PUBLIC_SENTRY_DSN=<your dsn>
SENTRY_ORG=<org>      # build-time, for source maps
SENTRY_PROJECT=<project>
```

Sentry is **not initialised** until the user grants consent in
*Settings → Privacy*. Starting it at boot and disabling it afterwards would leave
a window in which the first events escape.

Every outbound event passes through `src/services/crash/scrub.ts`, which removes
emails, tokens, file paths, prices, instrument symbols, account numbers,
transcripts and notes, and reduces the user object to an opaque id. See
`tests/unit/privacy.test.ts` for the adversarial tests.

---

## Build iOS and Android releases

```bash
eas build --profile production --platform ios
eas build --profile production --platform android

eas submit --platform ios
eas submit --platform android
```

Before the first release, work through
[docs/deployment-checklist.md](docs/deployment-checklist.md).

Store listing copy for the permission prompts is in
[docs/store-permissions.md](docs/store-permissions.md). The strings there are the
same ones in `app.config.ts`, so the listing and the binary cannot drift apart.

---

## Test share extensions

Share targets are native and **cannot be tested in Expo Go or with `expo start`
alone**. You need a development build on a real device or simulator.

### iOS

1. `npx expo prebuild --clean`
2. `npm run ios` (or install an EAS development build)
3. Open **Photos**, pick a screenshot, tap **Share**
4. Scroll the app row, tap **More**, enable **Trace**, and pin it near the front
5. Tap **Trace**. The app opens on the redaction review screen.

If Trace does not appear in the share sheet:

- Confirm `APP_GROUP_IDENTIFIER` matches between the app and the extension —
  both read `app.config.ts`, so a mismatch means the variable changed after the
  last prebuild. Re-run `npx expo prebuild --clean`.
- Confirm the App Group exists on your Apple Developer account and is enabled for
  both the app id and the extension id.
- Delete the app from the device and reinstall; iOS caches the share-sheet list
  aggressively.

### Android

1. `npx expo prebuild --clean`
2. `npm run android`
3. Open **Google Photos**, pick a screenshot, tap **Share**, choose **Trace**

The Android share target is an intent filter on the main activity, declared in
`app.config.ts` under `android.intentFilters`. Both `SEND` and `SEND_MULTIPLE`
for `image/*` are handled.

### Verifying on a physical device

Native behaviour that cannot be verified in CI is listed with its exact
device-verification procedure in
[docs/known-limitations.md](docs/known-limitations.md).

---

## Rotate secrets

Nothing secret is committed, so rotation is a matter of replacing values in
Supabase and your build environment.

**Supabase anon / publishable key**

1. *Project Settings → API → Rotate*.
2. Update `EXPO_PUBLIC_SUPABASE_ANON_KEY` in `.env.local` and in EAS secrets.
3. Ship a new build. Old builds stop working, so treat this as a breaking change.

**Supabase service-role key**

1. *Project Settings → API → Rotate*.
2. `supabase secrets set SUPABASE_SERVICE_ROLE_KEY=<new key>`
3. Redeploy Edge Functions: `supabase functions deploy`.
4. This key must never appear in the app bundle or in `EXPO_PUBLIC_*`.

**AI provider key**

```bash
supabase secrets set TRACE_AI_API_KEY=<new key>
supabase functions deploy
```

Then revoke the old key at the provider.

**Sentry DSN** — create a new key in Sentry, update `EXPO_PUBLIC_SENTRY_DSN`,
ship a build, then delete the old key.

**Apple Sign-in `.p8`** — generate a new key in the Apple Developer portal,
update the Supabase Apple provider, then revoke the old key.

After any rotation, run `npm test` — `tests/unit/no-real-data.test.ts` scans every
tracked file for secret-shaped strings and fails the build if one appears.

---

## Delete test data

**A single test account**, through the app: *Settings → Your data → Delete
account and data*. This calls `public.delete_my_account()`, which removes every
row across 22 tables and returns the counts.

**Everything, locally:**

```bash
supabase db reset      # drops and re-applies every migration
```

**Storage objects on a hosted project** — deleting an account removes the
database rows; storage is emptied by the deletion Edge Function. To clear
manually:

```bash
supabase storage rm --recursive ss:///screenshots-redacted
supabase storage rm --recursive ss:///screenshots-originals
supabase storage rm --recursive ss:///screenshots-thumbnails
supabase storage rm --recursive ss:///voice-notes
supabase storage rm --recursive ss:///exports
```

**On-device data** — delete and reinstall the app, or use
*Settings → Privacy → Delete the original after reading it* to clear as you go.

---

## Project layout

```text
apps/trace/
  app/                    Expo Router routes
    (auth)/               sign-in
    (tabs)/               Inbox, Sessions, Capture, Review, Settings
    capture/              capture → redaction review → confirmation
    session/[id].tsx      immutable timeline
    settings/             privacy, data, notifications, platforms, legal
  src/
    core/                 PURE TypeScript domain layer — no RN/Expo imports
      adapters/           platform parsers (MetaTrader, TradingView, generic)
      ai/                 provider abstraction, schemas, merge rules
      confidence/         scoring and thresholds
      duplicates/         hashing and grouping
      export/             export bundle and deletion plan
      focus/              bounded review bursts and learned rules
      lifecycle/          screenshot state machine
      matching/           conservative session matching
      normalize/          numbers, instruments, timeframes, time, fields
      queue/              offline work queue
      redaction/          sensitive-region detection and planning
      review/             process observations and weekly review
      scheduled/          scheduled-event context
      sessions/           completion rules and timeline construction
      types/              domain types
    data/                 Supabase client, repositories, TanStack queries
    services/             OCR, redaction rendering, capture pipeline,
                          analytics, crash scrubbing
    stores/               Zustand — ephemeral client state only
    ui/                   design tokens and primitives
  modules/trace-ocr/      local Expo module (Swift Vision, Kotlin ML Kit)
  supabase/
    migrations/           committed, applied in filename order
    tests/                RLS isolation suite + PostgreSQL shim
  fixtures/               sanitized OCR fixtures
  tests/                  unit, integration, component
  .maestro/               end-to-end flows
  docs/                   architecture, privacy, parsers, deployment
```

---

## Further documentation

| Document | Contents |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | layering, data flow, why the domain layer is pure |
| [docs/privacy.md](docs/privacy.md) | data-flow diagram, what leaves the device and when |
| [docs/parser-adapters.md](docs/parser-adapters.md) | how to add a platform parser |
| [docs/deployment-checklist.md](docs/deployment-checklist.md) | pre-release checklist |
| [docs/store-permissions.md](docs/store-permissions.md) | App Store and Play Store permission copy |
| [docs/known-limitations.md](docs/known-limitations.md) | what is unverified, and how to verify it |
