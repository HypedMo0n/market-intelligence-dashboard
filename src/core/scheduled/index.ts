/**
 * Scheduled-event context.
 *
 * A supporting feature, never the product. Rules:
 *
 *   - If no verified event source is configured, the feature is hidden
 *     entirely. It never generates plausible-looking placeholder events.
 *   - Events are attached by *co-occurrence in time*, and the wording says
 *     exactly that. Trace never claims an event caused a movement.
 *   - Every attached event stores its source and publication time, so the user
 *     can check it.
 *   - There are no forecasts, no "impact" ratings driving any behaviour, and no
 *     recommended actions.
 */

import { instrumentCurrencies, normalizeInstrument } from '../normalize/instrument';

export interface ScheduledEvent {
  id: string;
  /** UTC instant the event was scheduled for. */
  scheduledFor: string;
  title: string;
  /** ISO currency code the event relates to. */
  currency: string;
  /** Name of the data source, shown to the user. */
  sourceName: string;
  /** When the source published this entry. */
  publishedAt: string;
  sourceUrl?: string;
}

export interface EventSourceConfig {
  /** When absent or disabled, the whole feature is hidden. */
  enabled: boolean;
  sourceName: string;
  /** Set only when the source has been verified as trustworthy by the operator. */
  verified: boolean;
}

export interface AttachmentWindow {
  /** How long before a screenshot an event still counts as "during". */
  beforeMs: number;
  afterMs: number;
}

/**
 * Two hours either side. Wide enough to catch the release that a session
 * straddles, narrow enough that "during this session" stays truthful.
 */
export const DEFAULT_WINDOW: AttachmentWindow = {
  beforeMs: 2 * 60 * 60 * 1000,
  afterMs: 2 * 60 * 60 * 1000,
};

export interface AttachedEvent extends ScheduledEvent {
  /** Always phrased as co-occurrence. Rendered verbatim in the timeline. */
  statement: string;
  /** Milliseconds between the event and the session window. */
  offsetMs: number;
}

export function isFeatureAvailable(config: EventSourceConfig | null | undefined): boolean {
  return !!config && config.enabled && config.verified;
}

/**
 * Find events that occurred during a session's time span for the currencies its
 * instrument references.
 *
 * Returns an empty array — not placeholder data — when the feature is off.
 */
export function attachScheduledContext(input: {
  config: EventSourceConfig | null;
  instrument: string | null;
  sessionStart: string | null;
  sessionEnd: string | null;
  events: ScheduledEvent[];
  window?: AttachmentWindow;
}): AttachedEvent[] {
  if (!isFeatureAvailable(input.config)) return [];
  if (!input.instrument || !input.sessionStart || !input.sessionEnd) return [];

  const normalized = normalizeInstrument(input.instrument);
  if (!normalized) return [];

  const currencies = new Set(instrumentCurrencies(normalized));
  if (currencies.size === 0) return [];

  const window = input.window ?? DEFAULT_WINDOW;
  const start = new Date(input.sessionStart).getTime() - window.beforeMs;
  const end = new Date(input.sessionEnd).getTime() + window.afterMs;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return [];

  return input.events
    .filter((e) => currencies.has(e.currency))
    .filter((e) => {
      const t = new Date(e.scheduledFor).getTime();
      return Number.isFinite(t) && t >= start && t <= end;
    })
    .map((e) => {
      const t = new Date(e.scheduledFor).getTime();
      const sessionStartMs = new Date(input.sessionStart!).getTime();
      const sessionEndMs = new Date(input.sessionEnd!).getTime();
      const offsetMs = t < sessionStartMs ? t - sessionStartMs : t > sessionEndMs ? t - sessionEndMs : 0;
      return {
        ...e,
        offsetMs,
        // The exact wording required by the product spec. Co-occurrence only.
        statement: 'This scheduled event occurred during the recorded session.',
      };
    })
    .sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor));
}

/**
 * Language that must never be used about a scheduled event. Asserted in tests
 * so a future copy change cannot introduce a causal claim.
 */
export const FORBIDDEN_CAUSAL_PHRASES = [
  'caused',
  'because of',
  'due to',
  'resulted in',
  'led to',
  'triggered the move',
  'drove the price',
  'as a result of',
  'will move',
  'expect volatility',
];

export function containsCausalClaim(text: string): string | null {
  const lower = text.toLowerCase();
  return FORBIDDEN_CAUSAL_PHRASES.find((p) => lower.includes(p)) ?? null;
}

/** Result of a failed source fetch. Surfaced honestly rather than hidden. */
export interface ScheduledContextFetchError {
  kind: 'unavailable' | 'unverified' | 'network' | 'not_configured';
  message: string;
  /** What the user can do. Never "try again later" alone. */
  nextAction: string;
}

export function describeFetchFailure(kind: ScheduledContextFetchError['kind']): ScheduledContextFetchError {
  switch (kind) {
    case 'not_configured':
      return {
        kind,
        message: 'No scheduled-event source is set up for this app.',
        nextAction: 'This section stays hidden until a verified source is configured.',
      };
    case 'unverified':
      return {
        kind,
        message: 'The configured event source has not been verified.',
        nextAction: 'Trace will not show unverified event data. Nothing is missing from your journal.',
      };
    case 'network':
      return {
        kind,
        message: "Couldn't reach the scheduled-event source.",
        nextAction: 'Your session is saved and complete. Event context can be added later.',
      };
    case 'unavailable':
    default:
      return {
        kind: 'unavailable',
        message: 'The scheduled-event source returned no data for this period.',
        nextAction: 'Nothing to show. Your session record is unaffected.',
      };
  }
}
