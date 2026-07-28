# Privacy and data flow

## What a trading screenshot actually contains

A MetaTrader screenshot often carries, in a single image: an account number, a
balance, equity, free margin, a broker name, a server name, sometimes the account
holder's name — and, if a message arrived while the screenshot was taken, a
notification banner with a sender and a message body.

None of that is needed to journal a market decision. All of it is a liability.

Trace's design starts from that observation: the sensitive content is removed
*before* anything leaves the device, and the removal is something the user sees
and approves.

## Data flow

```text
┌─────────────────────────────── DEVICE ────────────────────────────────┐
│                                                                       │
│  screenshot                                                           │
│      │                                                                │
│      ├─► SHA-256 of the original bytes ──► duplicate detection        │
│      │                                                                │
│      ├─► on-device OCR (Apple Vision / ML Kit)                        │
│      │        │                                                       │
│      │        └─► text + bounding boxes  ── NEVER TRANSMITTED         │
│      │                    │                                           │
│      │                    ├─► redaction plan                          │
│      │                    │        │                                  │
│      │                    │        └─► USER REVIEWS AND APPROVES ◄────┼── blocking
│      │                    │                    │                      │
│      │                    └─► scrubbed text ◄──┘                      │
│      │                             │                                  │
│      │                             └─► platform parser ──► fields     │
│      │                                                                │
│      └─► redacted, downscaled image                                   │
│                    │                                                  │
│                    │  ┌─────────────────────────────────────────┐     │
│                    │  │ assertSafeForUpload — last check        │     │
│                    │  └─────────────────────────────────────────┘     │
└────────────────────┼──────────────────────────────────────────────────┘
                     │
                     ▼  HTTPS, authenticated, RLS-scoped
┌─────────────────────────────── SERVER ────────────────────────────────┐
│  screenshots-redacted   private bucket, signed URLs only              │
│  extracted_fields       append-only                                   │
│  user_corrections       append-only                                   │
│  sessions, timelines    row-level security on every table             │
└───────────────────────────────────────────────────────────────────────┘
```

## What leaves the device, and when

| Data | Leaves? | Condition |
| --- | --- | --- |
| Original screenshot | No | Unless the user opts into encrypted backup |
| Redacted derivative | Yes | Only in `redacted_upload` mode or above |
| Raw OCR text | **Never** | Not in any mode |
| Scrubbed OCR text | No | Parsing happens on device |
| Extracted field values | Yes | With their verification state and evidence |
| Voice recording | Yes | Only if the user records one |
| Transcript | Yes | Marked draft until the user confirms it |
| Analytics events | Yes | Only after opt-in, only the fixed allowlist |
| Crash reports | Yes | Only after opt-in, scrubbed first |
| Account number, balance, equity | **Never** | Redacted before extraction runs |

## Privacy modes

Every mode states its cost. A privacy choice presented without its trade-off is
not really a choice.

**Stay on this device** — nothing is uploaded. Cost: no cloud assist for unclear
screens, so more fields end up `missing`; no sync to another device.

**Upload the covered copy only** *(default)* — the redacted derivative is
uploaded; the original never leaves. Cost: the covered copy exists on the server.

**Also back up originals, encrypted** — the covered copy is used for processing
and the original is stored encrypted. Cost: more storage, and the original exists
on the server in encrypted form.

## Redaction

Detection runs against on-device OCR output before any image can be uploaded, in
`src/core/redaction/`.

Categories detected, with the high-risk ones on by default:

| Category | Default | Rule |
| --- | --- | --- |
| Account number | on | labelled account/login, or a long digit run with account context |
| Balance, equity, margin | on | labelled monetary account state |
| Email address | on | pattern match anywhere |
| Notification banner | on | messaging-app names, notification verbs — expanded to cover the message body below |
| Person name | on | two capitalised tokens near account context |
| Broker server | on | `Name-Demo` / `Name-Live` pattern |
| Phone number | on | pattern plus contact context |
| Broker name | **off** | useful journal metadata; the user opts in to hiding it |

The status-bar strip is always covered — it carries the carrier, the exact time,
and any banner, none of which extraction needs.

The bias is toward over-redaction. A redacted price costs one confirmation tap; a
leaked account number cannot be un-leaked.

### Two separate operations

- **Pixels** — `applyRedactions` slices the image into the horizontal bands
  *between* redacted regions and recomposes. The redacted pixels are never
  present in the output at all: there is no layer to remove and no alpha to
  recover.
- **Text** — `redactOcrResult` removes the corresponding blocks from the OCR
  result before the parser sees it. This is the step that is easy to forget and
  expensive to miss.

### The upload guard

`assertSafeForUpload` blocks upload when a region with confidence ≥ 0.9 is left
uncovered, or when no derivative was produced. It runs regardless of which UI
path led there.

## Analytics

Disabled until the user opts in. The client is not initialised before consent, so
there is no window in which a queued event could escape.

Only these thirteen events exist, and each has its own allowlist of properties:

`onboarding_completed`, `screenshot_selected`, `local_processing_completed`,
`redaction_reviewed`, `extraction_completed`, `confirmation_requested`,
`confirmation_completed`, `probable_match_created`, `match_confirmed`,
`session_completed`, `weekly_review_opened`, `export_requested`,
`deletion_completed`.

Every allowed property is a count, a duration, a boolean, or a value from a
closed set. A free-text string is never accepted for a non-enum property, because
free text is how content leaks. Counts are bucketed (`1-3`, `4-7`, `8-15`, `15+`)
rather than exact, since exact counts can be identifying in aggregate.

An unknown event name is dropped. A typo becomes silence, not an unreviewed data
flow.

**Never tracked:** extracted values, instruments, prices, screenshot contents,
notes, transcripts, file paths, account numbers, emails.

## Crash reporting

Disabled until the user opts in. Every event passes through
`src/services/crash/scrub.ts`, which:

- removes values matching email, JWT, API-key, file-path, price and long-digit
  patterns from every string, at any depth;
- replaces the value of any forbidden key (`rawValue`, `instrument`, `note`,
  `transcript`, `accountNumber`, `token`, `uri`, …) with `[redacted]`;
- drops request bodies and headers entirely;
- reduces the user object to an opaque id — no email, no username, no IP;
- is depth-limited and cycle-safe, because a crash handler that hangs is worse
  than no crash reporting.

Instrument symbols are scrubbed too. `EURUSD` looks generic but is user content.

## Model training

Trace does not use screenshots, voice recordings, OCR output or journal content
to train models. If that ever changes it requires a separate, explicit,
revocable opt-in — a distinct `model_training` consent kind that exists in the
schema and is granted by nothing today.

## Storage

Five buckets, **none public**:

`screenshots-redacted`, `screenshots-originals`, `screenshots-thumbnails`,
`voice-notes`, `exports`.

Every object key is `<user_id>/<screenshot_id>/<filename>`. The storage policies
check `(storage.foldername(name))[1] = auth.uid()::text`, so a user can neither
read nor write outside their own prefix. All reads go through short-lived signed
URLs.

## Row-level security

Every table has RLS enabled *and* forced, so a mistake in a definer function
cannot read across accounts. `anon` is granted nothing at all.

RLS keyed on `user_id` stops a user reading another account's rows, but on its
own it would still let them attach *their* row to *someone else's* parent — for
example inserting an `extracted_field` with their own `user_id` but another
user's `screenshot_id`. Cross-table ownership triggers close that gap.

`npm run db:test` runs 47 assertions covering all of this, including symmetric
checks from both users' perspectives and a full account deletion.

## Export

*Settings → Your data → Export everything* produces a single JSON document
containing every record Trace holds, plus a plain-text README explaining what
each field means, so the data is readable without Trace.

`REQUIRED_EXPORT_KEYS` is asserted against `DELETION_TARGETS` in the test suite:
anything Trace can delete, the user must be able to take with them first.

## Deletion

*Settings → Your data → Delete account and data* calls
`public.delete_my_account()`, which removes rows from 22 tables in dependency
order and returns the counts. Storage prefixes are emptied by the Edge Function
afterwards, because object storage is not transactional with the database.

One thing survives: an **anonymised** record that a deletion happened, with
`user_id` set to null and no user content. A deletion with no evidence it
occurred is not much of a guarantee.

The RLS suite verifies that after deletion, no row in any table still references
the deleted user, the auth row is gone, the anonymised proof exists, and the
other user's data is untouched.

## Audit trail

Recorded and included in the export: export requested/completed, deletion
requested/completed, consent granted/revoked, privacy-mode changes, device
registration and revocation, original downloads.

Audit rows never contain user content — only counts, ids and setting names.
