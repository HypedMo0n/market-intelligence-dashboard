/**
 * Pipeline integration tests.
 *
 * These exercise the real modules wired together, in the order production uses
 * them: OCR → redaction plan → text scrub → parse → confidence → focus queue →
 * duplicate detection → session matching → timeline → completion.
 *
 * No mocks of the domain layer. The only substitution is the OCR engine, which
 * replays a fixture instead of calling native code.
 */

import {
  duplicateOfMtLight,
  localizedDecimals,
  mtDarkPositions,
  mtHistory,
  mtLightChart,
  tvDarkPosition,
  tvLightChart,
  unsupportedPlatform,
  withNotification,
  type Fixture,
} from '../../fixtures/screenshots';
import { contextFrom, ocrFromSpecs } from '../helpers/ocr';

import { processScreenshot } from '@core/adapters/registry';
import { summariseConfidence } from '@core/confidence';
import { assessDuplicate, groupDuplicates, type DuplicateCandidate } from '@core/duplicates';
import { buildBacklog, buildBurst } from '@core/focus/queue';
import { applyRules, ruleFromCorrection, type UserRule } from '@core/focus/rules';
import { assessMatch, summariseSession, type MatchCandidate } from '@core/matching';
import { planRedactions, redactOcrResult } from '@core/redaction';
import { evaluateCompletion } from '@core/sessions/completion';
import { buildTimeline, type TimelineScreenshot } from '@core/sessions/timeline';
import { initialLifecycle, transition } from '@core/lifecycle';
import { buildExportBundle, verifyExportCompleteness } from '@core/export';
import type { FieldKey, FieldMap, OcrResult } from '@core/types';

const NOW = '2026-05-17T13:00:00.000Z';

/** The production order, condensed. Deliberately not abstracted away. */
function runLocalPipeline(fixture: Fixture, rules: UserRule[] = []) {
  const ocr: OcrResult = ocrFromSpecs(fixture.blocks, {
    width: fixture.imageWidth,
    height: fixture.imageHeight,
  });

  // 1. Plan redactions from what OCR actually read.
  const plan = planRedactions(ocr);

  // 2. Scrub the TEXT before anything downstream sees it.
  const redacted = redactOcrResult(ocr, plan);

  // 3. Parse only the scrubbed text.
  const parsed = processScreenshot(
    contextFrom(redacted, { locale: fixture.locale, timezone: fixture.timezone ?? 'UTC' }),
  );

  // 4. Apply learned corrections.
  const autoAppliedKeys: FieldKey[] = [];
  for (const key of Object.keys(parsed.fields) as FieldKey[]) {
    const field = parsed.fields[key];
    if (!field) continue;
    const { field: updated, appliedRuleId } = applyRules(field, parsed.platform.platform, rules);
    if (appliedRuleId) {
      parsed.fields[key] = updated;
      autoAppliedKeys.push(key);
    }
  }

  return { ocr, plan, redacted, parsed, autoAppliedKeys };
}

describe('screenshot to extraction', () => {
  it('produces confident fields for a supported screen', () => {
    const { parsed } = runLocalPipeline(mtLightChart);

    expect(parsed.platform.platform).toBe('metatrader5');
    expect(parsed.screenshotType.type).toBe('chart_with_open_position');
    expect(parsed.fields.instrument?.normalizedValue).toBe('EURUSD');
    expect(parsed.fields.entry_value?.normalizedValue).toBe(1.08451);

    const summary = summariseConfidence(parsed.fields);
    expect(summary.verifiedCount).toBeGreaterThan(0);
  });

  it('never lets redacted text reach the parser', () => {
    const { redacted, parsed } = runLocalPipeline(withNotification);

    // The scrubbed text is what everything downstream sees.
    expect(redacted.fullText).not.toMatch(/50123456/);
    expect(redacted.fullText).not.toMatch(/alex\.doe@example\.com/);
    expect(redacted.fullText).not.toMatch(/are you free later/i);

    // And nothing sensitive ended up in a field.
    const serialised = JSON.stringify(parsed.fields);
    expect(serialised).not.toMatch(/50123456/);
    expect(serialised).not.toMatch(/example\.com/);
    expect(serialised).not.toMatch(/WhatsApp/i);
  });

  it('still extracts the trading content from a screenshot that needed redaction', () => {
    const { parsed } = runLocalPipeline(withNotification);
    expect(parsed.fields.instrument?.normalizedValue).toBe('EURUSD');
    expect(parsed.fields.entry_value?.normalizedValue).toBe(1.08451);
  });

  it('extracts nothing from an unsupported layout', () => {
    const { parsed } = runLocalPipeline(unsupportedPlatform);
    expect(parsed.screenshotType.type).toBe('unknown');
    expect(parsed.fields).toEqual({});
  });

  it('handles a comma-decimal locale identically', () => {
    const dotted = runLocalPipeline(mtDarkPositions);
    const comma = runLocalPipeline(localizedDecimals);
    expect(comma.parsed.fields.entry_value?.normalizedValue)
      .toBe(dotted.parsed.fields.entry_value?.normalizedValue);
  });
});

describe('extraction to confirmation', () => {
  it('queues only fields that genuinely need a decision', () => {
    const { parsed } = runLocalPipeline(mtLightChart);

    const backlog = buildBacklog({
      screenshots: [{ id: 'shot1', fields: parsed.fields, state: 'needs_confirmation', autoAppliedKeys: [] }],
      proposedMatches: [],
      duplicateGroups: [],
      failedScreenshotIds: [],
      redactionPendingIds: [],
    });

    // Missing fields are a valid resting state and are never queued.
    const queuedKeys = backlog.map((item) => item.fieldKey);
    for (const key of queuedKeys) {
      if (!key) continue;
      expect(parsed.fields[key]?.verificationState).not.toBe('missing');
      expect(parsed.fields[key]?.verificationState).not.toBe('user_confirmed');
    }
  });

  it('bounds the burst so the user is never shown an unbounded list', () => {
    const screenshots = Array.from({ length: 12 }, (_, i) => ({
      id: `shot${i}`,
      fields: runLocalPipeline(mtDarkPositions).parsed.fields,
      state: 'needs_confirmation',
      autoAppliedKeys: [] as FieldKey[],
    }));

    const backlog = buildBacklog({
      screenshots,
      proposedMatches: [],
      duplicateGroups: [],
      failedScreenshotIds: [],
      redactionPendingIds: [],
    });
    const burst = buildBurst(backlog);

    expect(backlog.length).toBeGreaterThan(burst.items.length);
    expect(burst.items.length).toBeLessThanOrEqual(7);
    expect(burst.estimatedSeconds).toBeLessThanOrEqual(120);
    expect(burst.remainingAfter).toBe(backlog.length - burst.items.length);
  });

  it('never asks twice for a pattern the user already corrected', () => {
    const first = runLocalPipeline(mtLightChart);
    const instrument = first.parsed.fields.instrument!;

    const rule = ruleFromCorrection({
      id: 'rule-1',
      fieldKey: 'instrument',
      platform: 'metatrader5',
      parserVersion: instrument.parserVersion,
      originalRaw: instrument.rawValue,
      correctedRaw: 'EURUSD.pro',
      correctedNormalized: 'EURUSD',
      now: NOW,
    })!;

    const second = runLocalPipeline(mtLightChart, [rule]);

    expect(second.autoAppliedKeys).toContain('instrument');
    expect(second.parsed.fields.instrument?.verificationState).toBe('user_confirmed');

    const backlog = buildBacklog({
      screenshots: [{
        id: 'shot2',
        fields: second.parsed.fields,
        state: 'needs_confirmation',
        autoAppliedKeys: second.autoAppliedKeys,
      }],
      proposedMatches: [],
      duplicateGroups: [],
      failedScreenshotIds: [],
      redactionPendingIds: [],
    });

    expect(backlog.map((item) => item.fieldKey)).not.toContain('instrument');
  });
});

describe('duplicate detection', () => {
  it('groups a re-saved copy without deleting anything', () => {
    const original = runLocalPipeline(mtLightChart);
    const copy = runLocalPipeline(duplicateOfMtLight);

    const candidates: DuplicateCandidate[] = [
      {
        id: 'a',
        sha256: mtLightChart.sha256,
        perceptualHash: mtLightChart.perceptualHash,
        capturedAt: mtLightChart.capturedAt,
        fields: original.parsed.fields,
      },
      {
        id: 'b',
        sha256: duplicateOfMtLight.sha256,
        perceptualHash: duplicateOfMtLight.perceptualHash,
        capturedAt: duplicateOfMtLight.capturedAt,
        fields: copy.parsed.fields,
      },
    ];

    expect(assessDuplicate(candidates[0], candidates[1]).verdict).toBe('probable_duplicate');

    const groups = groupDuplicates(candidates);
    expect(groups).toHaveLength(1);
    // Both survive — the group is a question, not a deletion.
    expect(groups[0].memberIds.sort()).toEqual(['a', 'b']);
  });

  it('does not group two genuinely different screens', () => {
    const mt = runLocalPipeline(mtLightChart);
    const tv = runLocalPipeline(tvLightChart);

    const verdict = assessDuplicate(
      { id: 'a', sha256: mtLightChart.sha256, perceptualHash: mtLightChart.perceptualHash, capturedAt: mtLightChart.capturedAt, fields: mt.parsed.fields },
      { id: 'b', sha256: tvLightChart.sha256, perceptualHash: tvLightChart.perceptualHash, capturedAt: tvLightChart.capturedAt, fields: tv.parsed.fields },
    ).verdict;

    expect(verdict).toBe('distinct');
  });
});

describe('confirmation to session', () => {
  function candidateFrom(fixture: Fixture, id: string): MatchCandidate {
    const { parsed } = runLocalPipeline(fixture);
    return {
      id,
      platform: parsed.platform.platform,
      fields: parsed.fields,
      capturedAt: fixture.capturedAt,
      perceptualHash: fixture.perceptualHash,
      userConfirmedKeys: [],
    };
  }

  it('auto-groups a follow-up capture of the same position', () => {
    const first = candidateFrom(mtLightChart, 'shot1');
    const second = candidateFrom(mtDarkPositions, 'shot2');
    const session = summariseSession('sess1', [first]);

    const assessment = assessMatch(second, session);
    expect(assessment.decision).toBe('auto_group');
    expect(assessment.reasonsFor.map((r) => r.code)).toContain('same_instrument');
  });

  it('refuses to group a different instrument, no matter how close in time', () => {
    const first = candidateFrom(mtLightChart, 'shot1');       // EURUSD
    const other = candidateFrom(tvDarkPosition, 'shot2');     // XAUUSD
    const session = summariseSession('sess1', [first]);

    // Same platform and adjacent in time, so the instrument is the only thing
    // separating them — and it is enough on its own.
    const assessment = assessMatch(
      { ...other, platform: 'metatrader5', capturedAt: mtLightChart.capturedAt },
      session,
    );
    expect(assessment.decision).toBe('no_match');
    expect(assessment.reasonsAgainst[0].code).toBe('instrument_mismatch');
  });

  it('always reports reasons on both sides so the user can judge', () => {
    const first = candidateFrom(mtLightChart, 'shot1');
    const second = candidateFrom(mtHistory, 'shot2');
    const assessment = assessMatch(second, summariseSession('sess1', [first]));

    expect(assessment.reasonsFor.length + assessment.reasonsAgainst.length).toBeGreaterThan(0);
    for (const reason of [...assessment.reasonsFor, ...assessment.reasonsAgainst]) {
      expect(reason.detail.length).toBeGreaterThan(5);
    }
  });
});

describe('multiple screenshots to timeline', () => {
  function timelineScreenshot(fixture: Fixture, id: string): TimelineScreenshot {
    const { parsed } = runLocalPipeline(fixture);
    return {
      id,
      screenshotType: parsed.screenshotType.type,
      capturedAt: fixture.capturedAt,
      addedAt: fixture.capturedAt,
      originalFields: parsed.fields,
      corrections: [],
    };
  }

  it('builds an ordered timeline with extractions and changes', () => {
    const timeline = buildTimeline({
      screenshots: [
        timelineScreenshot(mtLightChart, 'shot1'),
        // The history screen shows the same entry at a different current price,
        // which is exactly the kind of movement a change entry should surface.
        timelineScreenshot(mtHistory, 'shot2'),
      ],
      voiceNotes: [],
      events: [],
      scheduledContext: [],
      reviews: [],
    });

    const kinds = timeline.map((entry) => entry.kind);
    expect(kinds[0]).toBe('screenshot');
    expect(kinds[1]).toBe('extraction');
    expect(kinds).toContain('change');

    // Chronological, always.
    const times = timeline.map((entry) => entry.occurredAt);
    expect([...times].sort()).toEqual(times);
  });

  it('keeps the original reading alongside a correction', () => {
    const shot = timelineScreenshot(mtLightChart, 'shot1');
    shot.corrections = [{
      id: 'c1',
      fieldKey: 'entry_value',
      previousRaw: '1.08451',
      correctedRaw: '1.08450',
      correctedNormalized: 1.0845,
      correctedAt: '2026-05-17T13:40:00.000Z',
    }];

    const timeline = buildTimeline({
      screenshots: [shot], voiceNotes: [], events: [], scheduledContext: [], reviews: [],
    });

    const extraction = timeline.find((e) => e.kind === 'extraction')!;
    const correction = timeline.find((e) => e.kind === 'correction')!;

    expect(extraction.fields!.find((f) => f.key === 'entry_value')!.display).toBe('1.08451');
    expect(correction.changes![0].before).toBe('1.08451');
    expect(correction.changes![0].after).toBe('1.08450');
    expect(timeline.indexOf(correction)).toBeGreaterThan(timeline.indexOf(extraction));
  });

  it('does not complete a session on silence alone', () => {
    const shots = [
      timelineScreenshot(mtLightChart, 'shot1'),
      timelineScreenshot(mtDarkPositions, 'shot2'),
    ];

    const status = evaluateCompletion({
      screenshots: shots.map((shot) => ({
        id: shot.id,
        screenshotType: shot.screenshotType,
        fields: shot.originalFields,
        capturedAt: shot.capturedAt,
        userConfirmedKeys: [],
      })),
      userConfirmedFinalState: false,
    });

    expect(status.complete).toBe(false);
    expect(status.requirements.find((r) => r.key === 'final_status_confirmed')!.met).toBe(false);
  });

  it('completes when a history screen supplies verified final state', () => {
    const shots = [
      timelineScreenshot(mtLightChart, 'shot1'),
      timelineScreenshot(mtHistory, 'shot2'),
    ];

    const status = evaluateCompletion({
      screenshots: shots.map((shot) => ({
        id: shot.id,
        screenshotType: shot.screenshotType,
        fields: shot.originalFields,
        capturedAt: shot.capturedAt,
        userConfirmedKeys: [],
      })),
      userConfirmedFinalState: false,
    });

    expect(status.complete).toBe(true);
  });
});

describe('lifecycle across a failure', () => {
  it('preserves work and resumes without duplicating a job', () => {
    let lifecycle = initialLifecycle(NOW);
    lifecycle = transition(lifecycle, 'processing_local', { now: NOW });
    lifecycle = transition(lifecycle, 'redaction_review', { now: NOW });
    lifecycle = transition(lifecycle, 'ready_for_upload', { now: NOW });
    lifecycle = transition(lifecycle, 'processing_cloud', { now: NOW, idempotencyKey: 'job-1' });

    lifecycle = transition(lifecycle, 'failed', {
      now: NOW, error: { code: 'timeout', message: 'The server took too long.', recoverable: true },
    });

    // The retry carries the same key, so it cannot create a second job.
    const retried = transition(lifecycle, 'processing_cloud', { now: NOW, idempotencyKey: 'job-1' });
    expect(retried).toBe(lifecycle);
    expect(retried.history.filter((h) => h.idempotencyKey === 'job-1')).toHaveLength(1);

    // The full history survives the failure.
    expect(retried.history.map((h) => h.to)).toContain('redaction_review');
  });
});

describe('export completeness', () => {
  it('produces a bundle containing every required section', () => {
    const { parsed } = runLocalPipeline(mtLightChart);

    const bundle = buildExportBundle({
      exportedAt: NOW,
      profile: { id: 'u1' },
      consentRecords: [],
      devices: [],
      screenshots: [{
        id: 'shot1',
        state: 'matched',
        screenshotType: parsed.screenshotType.type,
        capturedAt: mtLightChart.capturedAt,
        createdAt: NOW,
        platform: parsed.platform.platform,
        parserVersion: parsed.parserVersion,
        originalFields: parsed.fields,
        corrections: [],
        originalStoragePath: null,
        redactedStoragePath: 'u1/shot1/redacted.jpg',
      }],
      sessions: [],
      sessionEvents: [],
      voiceNotes: [],
      transcripts: [],
      userRules: [],
      weeklyReviews: [],
      scheduledContext: [],
      auditEvents: [],
    });

    expect(verifyExportCompleteness(bundle)).toEqual({ complete: true, missingKeys: [] });

    // The export preserves BOTH the raw text and the normalized value, which is
    // what makes the record auditable after the fact.
    const exported = bundle.screenshots[0].originalFields as FieldMap;
    expect(exported.entry_value?.rawValue).toBe('1.08451');
    expect(exported.entry_value?.normalizedValue).toBe(1.08451);
    expect(exported.entry_value?.verificationState).toBeDefined();
  });
});
