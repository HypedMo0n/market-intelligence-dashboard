/**
 * Learned correction rules — "never ask the same thing twice."
 *
 * When a user corrects a field, Trace records the *pattern* that produced the
 * wrong value, not just the value. Next time the same parser, on the same
 * platform, produces the same raw text for the same field, the correction is
 * applied silently.
 *
 * This is the single highest-leverage ADHD accommodation in the product: the
 * cost of using Trace falls every time you use it, instead of staying constant.
 *
 * Safety rules:
 *   - A rule only ever fires on an *exact* raw-text match, scoped to the same
 *     platform and parser family. No fuzzy matching.
 *   - A rule marks the field `user_confirmed` with evidence naming the rule, so
 *     the timeline shows why the value is what it is.
 *   - Rules are revocable, and a rule that gets contradicted is retired rather
 *     than silently kept.
 */

import type { ExtractedField, FieldKey, Platform } from '../types';

export interface UserRule {
  id: string;
  fieldKey: FieldKey;
  platform: Platform;
  /** Parser family without the version, so a parser bump keeps working rules. */
  parserFamily: string;
  /** Exact raw text this rule applies to, normalized for whitespace/case. */
  matchRawValue: string;
  correctedRaw: string;
  correctedNormalized: unknown;
  createdAt: string;
  /** Times the rule has fired. Surfaced in Settings so rules are inspectable. */
  timesApplied: number;
  /** Times the user overrode this rule's output. Three strikes and it retires. */
  timesContradicted: number;
  active: boolean;
}

export const CONTRADICTION_LIMIT = 3;

export function parserFamily(parserVersion: string): string {
  return parserVersion.split('@')[0];
}

export function normalizeMatchKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function ruleKey(rule: Pick<UserRule, 'fieldKey' | 'platform' | 'parserFamily' | 'matchRawValue'>): string {
  return [rule.platform, rule.parserFamily, rule.fieldKey, normalizeMatchKey(rule.matchRawValue)].join('|');
}

/** Build a rule from a correction the user just made. */
export function ruleFromCorrection(input: {
  id: string;
  fieldKey: FieldKey;
  platform: Platform;
  parserVersion: string;
  originalRaw: string | null;
  correctedRaw: string;
  correctedNormalized: unknown;
  now: string;
}): UserRule | null {
  // A correction on a field that had no raw text cannot become a pattern rule —
  // there is nothing to match on next time.
  if (!input.originalRaw || input.originalRaw.trim() === '') return null;

  return {
    id: input.id,
    fieldKey: input.fieldKey,
    platform: input.platform,
    parserFamily: parserFamily(input.parserVersion),
    matchRawValue: input.originalRaw,
    correctedRaw: input.correctedRaw,
    correctedNormalized: input.correctedNormalized,
    createdAt: input.now,
    timesApplied: 0,
    timesContradicted: 0,
    active: true,
  };
}

export interface RuleApplication {
  field: ExtractedField;
  appliedRuleId: string | null;
}

/**
 * Apply matching rules to a freshly extracted field.
 *
 * Returns the field unchanged (and `appliedRuleId: null`) when no rule matches,
 * so the caller can tell the difference between "a rule answered this" and
 * "nothing needed doing".
 */
export function applyRules(
  field: ExtractedField,
  platform: Platform,
  rules: UserRule[],
): RuleApplication {
  if (field.rawValue === null) return { field, appliedRuleId: null };
  // A value the user confirmed on THIS screenshot always wins over a rule.
  if (field.verificationState === 'user_confirmed') return { field, appliedRuleId: null };

  const family = parserFamily(field.parserVersion);
  const key = normalizeMatchKey(field.rawValue);

  const match = rules.find(
    (r) =>
      r.active &&
      r.fieldKey === field.key &&
      r.platform === platform &&
      r.parserFamily === family &&
      normalizeMatchKey(r.matchRawValue) === key,
  );

  if (!match) return { field, appliedRuleId: null };

  return {
    appliedRuleId: match.id,
    field: {
      ...field,
      rawValue: match.correctedRaw,
      normalizedValue: match.correctedNormalized,
      confidence: 1,
      verificationState: 'user_confirmed',
      extractionMethod: 'user_input',
      evidence: [
        ...field.evidence,
        {
          source: 'user',
          detail: `Applied automatically from a correction you made before ("${match.matchRawValue}" → "${match.correctedRaw}").`,
        },
      ],
    },
  };
}

/** Record that a rule fired. */
export function recordApplication(rule: UserRule): UserRule {
  return { ...rule, timesApplied: rule.timesApplied + 1 };
}

/**
 * Record that the user overrode a rule's output. After `CONTRADICTION_LIMIT`
 * the rule retires — the pattern was not as stable as it looked, and continuing
 * to apply it would keep producing work instead of removing it.
 */
export function recordContradiction(rule: UserRule): UserRule {
  const timesContradicted = rule.timesContradicted + 1;
  return { ...rule, timesContradicted, active: timesContradicted < CONTRADICTION_LIMIT };
}

/** Merge a new rule into a set, replacing any rule with the same match key. */
export function upsertRule(rules: UserRule[], rule: UserRule): UserRule[] {
  const key = ruleKey(rule);
  const without = rules.filter((r) => ruleKey(r) !== key);
  return [...without, rule];
}

export function deactivateRule(rules: UserRule[], ruleId: string): UserRule[] {
  return rules.map((r) => (r.id === ruleId ? { ...r, active: false } : r));
}

/**
 * Smart defaults: the value a user most often confirms for a field on a given
 * platform. Offered as a pre-filled suggestion, never applied silently — a
 * default is a guess about a *new* value, which is not the same as a rule about
 * a known-wrong reading.
 */
export function smartDefault(
  fieldKey: FieldKey,
  platform: Platform,
  history: { fieldKey: FieldKey; platform: Platform; normalizedValue: unknown }[],
): unknown | null {
  const relevant = history.filter((h) => h.fieldKey === fieldKey && h.platform === platform);
  if (relevant.length < 3) return null; // not enough evidence to suggest anything

  const counts = new Map<string, { value: unknown; count: number }>();
  for (const h of relevant) {
    const k = JSON.stringify(h.normalizedValue);
    const entry = counts.get(k) ?? { value: h.normalizedValue, count: 0 };
    entry.count++;
    counts.set(k, entry);
  }

  const [top] = [...counts.values()].sort((a, b) => b.count - a.count);
  // Only suggest when it is a clear majority, not merely the mode.
  return top && top.count / relevant.length >= 0.7 ? top.value : null;
}
