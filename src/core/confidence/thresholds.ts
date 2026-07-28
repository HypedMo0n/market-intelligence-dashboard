/**
 * Confidence thresholds.
 *
 * Kept in their own dependency-free module because both the field constructors
 * and the scoring layer need them, and neither should import the other.
 */

/** At or above this, a field is accepted without asking the user. */
export const AUTO_ACCEPT_THRESHOLD = 0.82;

/** Below this, we do not present the value as a suggestion at all. */
export const DISCARD_THRESHOLD = 0.25;
