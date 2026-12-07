/**
 * A notification's message in words a reader can act on. Protocol and network failures arrive as
 * diagnostics (a request URL, an HTTP status, a JSON body) that mean nothing on a phone; they are
 * turned into one short reason, a few words that fit on one line. Plain sentences pass through, trimmed to one line.
 */
export function friendlyNotificationMessage(message: string): string {
  const text = message.replace(/\s+/gu, ' ').trim();
  const status = /\bHTTP\s*(\d{3})\b/iu.exec(text)?.[1] ?? /\bstatus\s*(\d{3})\b/iu.exec(text)?.[1];
  if (status !== undefined) {
    const code = Number(status);
    if (code === 429) return 'Too many requests';
    if (code >= 500) return 'Venue unavailable';
    if (code === 401 || code === 403) return 'Not authorised';
    return 'Request rejected';
  }
  if (/timed? ?out|timeout/iu.test(text)) return 'Request timed out';
  if (/network request failed|failed to fetch|network error/iu.test(text)) return 'Network problem';
  if (/https?:\/\/|\{".*":|\b(GET|POST|PUT|DELETE)\b \//u.test(text)) return 'Something went wrong';
  return withoutVenueName(text);
}

/**
 * The words with the trading venue's name taken out: the app is the reader's account, and which venue
 * it trades on is not theirs to manage. `Phoenix withdrawals are queued.` reads `Withdrawals are queued.`
 */
export function withoutVenueName(text: string): string {
  const plain = text
    .replace(/\s+(?:on|from|to|by|with|at|in) Phoenix\b/gu, '')
    .replace(/\bPhoenix(?:'s)?\s+/gu, '')
    .replace(/\s*\bPhoenix\b/gu, '')
    .trim();
  return plain.length === 0 ? plain : plain.charAt(0).toUpperCase() + plain.slice(1);
}
