# Deployment checklist

Work through this before the first release, and re-run the verification section
before every subsequent one.

## 1. Identifiers

- [ ] `APP_BUNDLE_IDENTIFIER` set to your reverse-DNS id
- [ ] `ANDROID_PACKAGE` set (usually the same string)
- [ ] `APP_GROUP_IDENTIFIER` set to `group.<bundle id>`
- [ ] App Group created in the Apple Developer portal and enabled for **both**
      the app id and the `.ShareExtension` id
- [ ] `npx expo prebuild --clean` re-run after any identifier change

## 2. Supabase

- [ ] Production project created, separate from development
- [ ] `supabase link --project-ref <ref>` then `supabase db push`
- [ ] `npm run db:test` passes against a copy of the production schema
- [ ] Email auth enabled, *Confirm email* on
- [ ] Apple provider configured (Services ID, Team ID, Key ID, `.p8`)
- [ ] Redirect URL `trace://auth-callback` added
- [ ] All five storage buckets exist and **none is public** —
      verify in *Storage → Configuration*
- [ ] `get_advisors` reports no unaddressed security findings
- [ ] Point-in-time recovery enabled
- [ ] Service-role key set via `supabase secrets set`, never in the app bundle

## 3. Secrets

- [ ] `git ls-files | xargs grep -l 'eyJ'` returns nothing
- [ ] `npm test` passes, including `no-real-data.test.ts`
- [ ] `.env.local` is not tracked
- [ ] EAS secrets set for every build-time value
- [ ] Rotation procedure understood — see the README

## 4. Legal and store

- [ ] Privacy policy published and linked in the app
- [ ] Terms published
- [ ] Educational disclaimer visible in *Settings → About Trace* and on the
      Review tab
- [ ] Permission strings match `docs/store-permissions.md` exactly
- [ ] App Store privacy nutrition labels filled in from `docs/privacy.md`
- [ ] Play Store Data Safety form completed
- [ ] Support contact configured
- [ ] Confirmed with review guidelines that the app is not classified as a
      financial-services app — it executes nothing and advises nothing

## 5. Verification

Everything below must pass. Do not claim a release is ready on a partial run.

```bash
npm run typecheck      # TypeScript strict
npm run lint           # zero warnings
npm test               # 588 unit + integration tests
npm run db:test        # 47 RLS assertions
```

Then, on hardware:

- [ ] iOS development build installs and launches
- [ ] Android development build installs and launches
- [ ] Share a screenshot from Photos → Trace opens on redaction review
- [ ] Share from Google Photos on Android → same
- [ ] *Settings → On this device* shows a real OCR engine, not "Unavailable"
- [ ] Import a MetaTrader screenshot → instrument and entry extracted
- [ ] Import a TradingView screenshot → size and P/L correctly **missing**
- [ ] Import an unsupported screenshot → classified unknown, nothing extracted
- [ ] Airplane mode: select, OCR, redact, draft — all work
- [ ] Reconnect → queue drains, nothing duplicated
- [ ] Sign in on two accounts; confirm neither sees the other's sessions
- [ ] Export → file contains your data and only your data
- [ ] Delete account → data gone, sign-in no longer works
- [ ] Small screen (iPhone SE) and large (Pro Max) both usable
- [ ] Light and dark themes both legible
- [ ] Largest Dynamic Type setting: no clipped or overlapping text
- [ ] VoiceOver: every control announces a label and a hint
- [ ] TalkBack: same
- [ ] Reduce Motion on: no animation, no broken transitions

## 6. Release builds

```bash
eas build --profile production --platform ios
eas build --profile production --platform android
```

- [ ] Both succeed
- [ ] Install the release artifact on a device and repeat the smoke test above
- [ ] Sentry source maps uploaded
- [ ] Crash-free session rate baselined before wide rollout

## 7. Monitoring

- [ ] Sentry project created; alerts on a crash-rate spike
- [ ] AI usage monitoring in place if the fallback is enabled — the per-user
      daily limit is a safety net, not a budget
- [ ] Supabase database size and storage growth alerts
- [ ] A plan for what happens when someone reports an extraction error

## 8. Rollback

- [ ] Previous build kept in EAS for immediate re-release
- [ ] Migrations are additive; confirm the previous app version still works
      against the new schema before pushing it
- [ ] Database backup taken immediately before any migration

## Post-release

Watch, in order of how much they matter:

1. **Median capture time.** Target under 10 seconds. If it climbs, the redaction
   review is probably asking too much.
2. **Corrections per screenshot.** Target under 0.5. A rise means a parser
   regressed — check `parser_version` on recent fields.
3. **Match confirmation rate.** If users reject most proposed matches, the
   matching thresholds are too loose. Raising them is always the right direction.
4. **Session completion rate.** Target over 60%.
5. **Week-two return rate.** Target over 35%.

Never optimise these by adding pressure. If completion is low, the answer is
making capture cheaper — not sending a reminder.
