import { create } from 'zustand';
import type { RedactionPlan } from '@core/types';
import type { BurstProgress, Burst, FocusItem } from '@core/focus/queue';
import { advance, buildBurst, initialProgress, undo } from '@core/focus/queue';

/**
 * Client-only state.
 *
 * Zustand holds exactly three things, all of them ephemeral UI state that has
 * no server representation:
 *
 *   1. the in-progress capture (a file URI and its redaction plan),
 *   2. the current review burst and the user's position in it,
 *   3. connectivity.
 *
 * Everything else — screenshots, sessions, fields — is server state and lives
 * in TanStack Query. Duplicating it here is how two sources of truth start
 * disagreeing.
 */

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

export type CaptureStage = 'idle' | 'reading' | 'reviewing_redaction' | 'saving';

interface CaptureState {
  stage: CaptureStage;
  /** Local file URI of the image being processed. Never a remote URL. */
  sourceUri: string | null;
  imageWidth: number;
  imageHeight: number;
  plan: RedactionPlan | null;
  /** Set when text recognition is unavailable on this device. */
  ocrUnavailableReason: string | null;

  begin(uri: string, width: number, height: number): void;
  setPlan(plan: RedactionPlan): void;
  setStage(stage: CaptureStage): void;
  setOcrUnavailable(reason: string | null): void;
  reset(): void;
}

export const useCaptureStore = create<CaptureState>((set) => ({
  stage: 'idle',
  sourceUri: null,
  imageWidth: 0,
  imageHeight: 0,
  plan: null,
  ocrUnavailableReason: null,

  begin: (sourceUri, imageWidth, imageHeight) =>
    set({ stage: 'reading', sourceUri, imageWidth, imageHeight, plan: null, ocrUnavailableReason: null }),
  setPlan: (plan) => set({ plan, stage: 'reviewing_redaction' }),
  setStage: (stage) => set({ stage }),
  setOcrUnavailable: (ocrUnavailableReason) => set({ ocrUnavailableReason }),
  reset: () =>
    set({ stage: 'idle', sourceUri: null, imageWidth: 0, imageHeight: 0, plan: null, ocrUnavailableReason: null }),
}));

// ---------------------------------------------------------------------------
// Review burst
// ---------------------------------------------------------------------------

interface ReviewState {
  burst: Burst | null;
  progress: BurstProgress | null;
  /** Ids skipped this cycle. They sort last but are never dropped. */
  skippedIds: string[];
  /** The last answered item, so a mis-tap can be undone without a dialog. */
  lastAnswered: { id: string; outcome: 'completed' | 'skipped' } | null;

  start(backlog: FocusItem[]): void;
  answer(outcome: 'completed' | 'skipped'): void;
  undoLast(): void;
  currentItem(): FocusItem | null;
  finish(): void;
}

export const useReviewStore = create<ReviewState>((set, get) => ({
  burst: null,
  progress: null,
  skippedIds: [],
  lastAnswered: null,

  start: (backlog) => {
    const burst = buildBurst(backlog, get().skippedIds);
    set({ burst, progress: initialProgress(burst), lastAnswered: null });
  },

  answer: (outcome) => {
    const { burst, progress, skippedIds } = get();
    if (!burst || !progress) return;
    const item = burst.items[progress.index];
    if (!item) return;

    set({
      progress: advance(progress, outcome, item.id),
      skippedIds: outcome === 'skipped' ? [...skippedIds, item.id] : skippedIds,
      lastAnswered: { id: item.id, outcome },
    });
  },

  undoLast: () => {
    const { progress, lastAnswered, skippedIds } = get();
    if (!progress || !lastAnswered) return;
    set({
      progress: undo(progress, lastAnswered.id),
      skippedIds: skippedIds.filter((id) => id !== lastAnswered.id),
      lastAnswered: null,
    });
  },

  currentItem: () => {
    const { burst, progress } = get();
    if (!burst || !progress) return null;
    return burst.items[progress.index] ?? null;
  },

  finish: () => set({ burst: null, progress: null, lastAnswered: null }),
}));

// ---------------------------------------------------------------------------
// Connectivity
// ---------------------------------------------------------------------------

interface ConnectivityState {
  online: boolean;
  setOnline(online: boolean): void;
}

export const useConnectivityStore = create<ConnectivityState>((set) => ({
  online: true,
  setOnline: (online) => set({ online }),
}));
