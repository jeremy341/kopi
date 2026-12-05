// Asks LRCLIB for line-timed lyrics. The song's title, artist and album are sent to that service.
import { parse } from './lrc.js';

const BASE = 'https://lrclib.net/api/';
/** A request still unanswered after this long has failed. */
const PATIENCE = 10_000;
/** Far longer than any song's lyrics. More than this is not lyrics, and would stall the drawing. */
const LONGEST = 100_000;

async function ask(path, query, request) {
  const reply = await request(`${BASE}${path}?${new URLSearchParams(query)}`,
                              { signal: AbortSignal.timeout(PATIENCE) });
  if (reply.status === 404) return null;
  if (!reply.ok) throw new Error(`LRCLIB answered ${reply.status}`);
  return reply.json();
}

/** { lines } when synced lyrics exist, otherwise { message } saying what there is. */
export async function lyricsFor(track, request = fetch) {
  const names = { track_name: track.title, artist_name: track.artist };
  // A missing album is left out, rather than sent as the text "undefined".
  const album = track.album == null ? {} : { album_name: track.album };
  const exact = await ask('get', { ...names, ...album, duration: Math.round(track.duration) }, request);
  let record = exact;
  if (!exact?.syncedLyrics) {
    // Search, accepting only versions of about the same length.
    const found = (await ask('search', names, request)) ?? [];
    const distance = r => Math.abs((r.duration ?? 0) - track.duration);
    record = found.filter(r => r.syncedLyrics && distance(r) <= 3)
      .sort((a, b) => distance(a) - distance(b))[0] ?? exact;
  }
  if (record?.syncedLyrics && record.syncedLyrics.length <= LONGEST) {
    const lines = parse(record.syncedLyrics, track.duration);
    if (lines.some(line => line.words.length)) return { lines };
  }
  if (record?.instrumental) return { message: 'Instrumental' };
  return { message: record?.plainLyrics ? 'These lyrics have no timing' : 'No lyrics found' };
}
