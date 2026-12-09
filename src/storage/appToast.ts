import { withoutVenueName } from '@/storage/notificationText';
/**
 * One toast: one line.
 *
 * There used to be a `title` as well, and the pair was always the same shape — a category on the first
 * line and the actual cause on the second. The category was derivable from what the reader had just
 * pressed, so it spent the wider,
 * bolder line restating context they already had, and pushed the one useful sentence into a quieter
 * one underneath.
 *
 * `message` is that sentence, and it now has to stand alone: write it so it names what happened
 * without a heading above it to lean on.
 */
export type AppToast = {
  readonly id: number;
  readonly message: string;
  readonly outcome: 'success' | 'error' | 'info';
  readonly pending?: true;
};

let nextId = 0;
let snapshot: AppToast | null = null;
let progress: AppToast | null = null;
let refresh: AppToast | null = null;
const listeners = new Set<() => void>();

export function readAppToast(): AppToast | null {
  return progress ?? snapshot ?? refresh;
}

export function subscribeAppToast(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * How many characters fit on the bar's one line, measured rather than guessed.
 *
 * On the narrowest supported window (320pt) the message gets 230pt: 320 less the host's 16 a side,
 * the bar's 16 a side, and the 18pt mark with its 8pt gap. Poppins SemiBold at 14pt averages 7.4pt a
 * character over running sentence text (measured from the bundled font's advance widths), so about 30
 * characters fit. Every toast is written to fit in one line on that window, and the bar never breaks
 * a line: at larger system text sizes an overlong one ends in an ellipsis instead.
 */
export const TOAST_ONE_LINE_CHARACTERS = 30;
/** A toast is one line. Anything longer belongs in the panel that raised it. */
export const TOAST_MESSAGE_LIMIT = TOAST_ONE_LINE_CHARACTERS;

/**
 * The toast text for a failure: the error's own message when it is a short, user-facing line, and
 * the caller's short fallback otherwise. Protocol and network errors can carry long diagnostic
 * sentences, and those never reach the bar.
 */
export function toastReason(cause: unknown, fallback: string): string {
  if (!(cause instanceof Error)) return fallback;
  const message = withoutVenueName(cause.message.replace(/\s+/gu, ' ').trim());
  return message.length > 0 && message.length <= TOAST_MESSAGE_LIMIT ? message : fallback;
}

export function showAppToast(input: Omit<AppToast, 'id' | 'pending'>): void {
  // Collapsed here rather than at each call site: several messages are built from template literals
  // that wrap across source lines, and a toast is one line.
  const message = input.message.replace(/\s+/gu, ' ').trim();

  if (__DEV__ && message.length > TOAST_MESSAGE_LIMIT) {
    console.warn('[Perpal toast too long]', {
      length: message.length,
      limit: TOAST_MESSAGE_LIMIT,
      message,
    });
  }

  snapshot = { ...input, message, id: nextId++ };
  emit();
}

export function showAppProgressToast(message: string, priority: 'action' | 'refresh' = 'action'): () => void {
  const id = nextId++;
  const toast: AppToast = { id, message, outcome: 'info', pending: true };
  if (priority === 'refresh') {
    refresh = toast;
  } else {
    snapshot = null;
    progress = toast;
  }
  emit();
  return () => dismissAppToast(id);
}

export function dismissAppToast(id?: number): void {
  if (snapshot !== null && (id === undefined || snapshot.id === id)) snapshot = null;
  if (progress !== null && (id === undefined || progress.id === id)) progress = null;
  if (refresh !== null && (id === undefined || refresh.id === id)) refresh = null;
  emit();
}

function emit(): void {
  for (const listener of listeners) listener();
}
