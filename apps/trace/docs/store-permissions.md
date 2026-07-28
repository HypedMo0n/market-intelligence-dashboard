# Store permission copy

These strings are the ones in `app.config.ts`. Keeping both in this document and
in the config means a reviewer can compare them, and a change in one is visible
against the other.

Principle throughout: say what is accessed, why, and what is **not** done with it.
A permission prompt is often the only privacy notice a user reads.

## iOS — `Info.plist`

### `NSPhotoLibraryUsageDescription`

> Trace reads the screenshots you choose so it can organise them into your
> private journal. It only opens the images you pick, and it never uploads
> anything without redacting it first.

*Why this wording:* "only the images you pick" pre-empts the assumption that the
app scans the whole library. iOS limited-library access is fully supported and is
in fact the access level Trace prefers.

### `NSPhotoLibraryAddUsageDescription`

> Trace saves a redacted copy of a screenshot back to your library only when you
> ask it to.

### `NSCameraUsageDescription`

> Use the camera to capture a chart when you cannot take a screenshot. The photo
> stays on your device unless you choose to process it.

### `NSMicrophoneUsageDescription`

> Record an optional 15-second voice note about what you were thinking. Recording
> only starts when you press and hold, and you can delete a note at any time.

*Why this wording:* "press and hold" and "15 seconds" make it concrete that the
app is not listening continuously — the single most common fear about microphone
access.

### `NSUserTrackingUsageDescription`

> Trace does not track you across apps or websites and does not use an
> advertising identifier.

Trace does not request tracking authorisation. The string exists so that if a
future dependency triggers the prompt, the answer shown is truthful.

## Android — permission rationale

Shown in-context before the system dialog.

### `READ_MEDIA_IMAGES` / `READ_MEDIA_VISUAL_USER_SELECTED`

> **Choose your screenshots**
> Trace needs to open the screenshots you select. On Android 14 and later you can
> grant access to selected photos only — Trace works exactly the same either way,
> and never reads images you have not picked.

### `CAMERA`

> **Photograph a chart**
> If you cannot take a screenshot, use the camera instead. The photo stays on
> your device unless you choose to process it.

### `RECORD_AUDIO`

> **Add a quick voice note**
> Record up to 15 seconds about what you were thinking. Recording only happens
> while you hold the button.

### `POST_NOTIFICATIONS`

> **Tell you when processing finishes**
> Only useful confirmations — never reminders to come back, and never anything
> about market movements.

## App Store listing

**Subtitle (30 chars max)**
> Your private session journal

**Promotional text (170 chars max)**
> Share a screenshot. Trace hides your account details, reads what is visible,
> and files it into a timeline. No signals, no advice, no pressure.

**Description**

> Trace turns the screenshots you already take into an organised, private journal
> of your market analysis sessions.
>
> **Share and forget**
> Share a screenshot from MetaTrader or TradingView. Trace reads it on your
> device, shows you exactly what it will hide before anything is uploaded, and
> files it into a session timeline. Under ten seconds, no form to fill in.
>
> **Your account details never leave your phone**
> Account numbers, balances, equity and notification banners are detected and
> covered before any image is uploaded — and you see and approve exactly what
> gets hidden. Your original screenshot stays on your device unless you
> explicitly turn on encrypted backup.
>
> **Honest about what it knows**
> Every value Trace extracts is labelled with where it came from: read from the
> screen, confirmed by you, or not visible. A field that was not on screen stays
> missing. Trace never fills in a blank with a guess.
>
> **Built for people who lose track**
> Confirmations arrive in short, finite bursts with an honest time estimate —
> never a list of forty things. Skipping costs nothing. Undo is always one tap.
> There are no streaks, no badges and no notifications nagging you to come back.
> When there is nothing to do, Trace says so.
>
> **What Trace does not do**
> Trace does not execute transactions, connect to funds, produce buy or sell
> signals, recommend entries, exits, stops or position sizes, predict prices, or
> promise profitability. It is a journal, not an advisor.
>
> Trace is an educational journaling and record-organization tool. It does not
> execute transactions or provide financial, investment, legal or tax advice.
> Extracted information may be incomplete or inaccurate and must be reviewed by
> you.

**Keywords**
> journal, screenshot, chart, notes, timeline, review, analysis, log, private,
> organise

## Play Store listing

**Short description (80 chars)**
> Turn chart screenshots into a private, organised session journal.

**Full description** — as above.

## App Store privacy labels

**Data linked to you**

| Type | Purpose | Notes |
| --- | --- | --- |
| Email address | App functionality | Sign-in only |
| Photos | App functionality | Only images you select; redacted before upload |
| Audio | App functionality | Only voice notes you record |
| User content | App functionality | Your journal records |

**Data not linked to you**

| Type | Purpose | Notes |
| --- | --- | --- |
| Crash data | App functionality | Opt-in, scrubbed of financial and personal data |
| Product interaction | Analytics | Opt-in, fixed event allowlist, no content |

**Data not collected**
Contacts, location, browsing history, search history, identifiers, purchases,
health, financial account information.

Trace is not used to track users across apps or websites.

## Play Data Safety

- **Encrypted in transit:** yes
- **Encrypted at rest:** yes
- **Deletion available:** yes, in-app, immediate and permanent
- **Data shared with third parties:** none
- **Committed to Play Families policy:** not applicable
- **Independent security review:** state honestly whether one has been done

## Age rating

**17+ / Mature.** The app concerns financial market activity. It contains no
gambling mechanics, no simulated gambling, and no in-app purchases.

## Review notes

Include with the submission:

> Trace is a journaling tool. It does not connect to any broker, execute any
> transaction, or provide financial advice or signals. It reads screenshots the
> user provides, redacts sensitive account information on-device before any
> upload, and organises the results into a personal timeline.
>
> To test: sign in with the demo account below, then use *Capture → Choose a
> screenshot*. Sample screenshots are attached. The share-extension flow requires
> sharing an image from Photos into Trace.
>
> On-device text recognition uses Apple Vision. No third-party analytics or crash
> reporting runs unless the user opts in under Settings → Privacy.
