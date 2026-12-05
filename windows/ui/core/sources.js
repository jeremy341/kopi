// Finds lyrics, word-timed where possible: the AMLL database and NetEase, then LRCLIB. NetEase is
// asked through kopi itself, because its replies cannot be read from a web page.
import { lyricsFor } from './lyrics.js';
import { parse } from './lrc.js';
import { parseTTML, parseYRC, matches, withoutCredits } from './words.js';
import { NATIVE_PATIENCE, within } from './patience.js';

const DATABASE = 'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/refs/heads/main/ncm-lyrics/';
const PATIENCE = 6_000;
/** More than this is not lyrics, and would stall the drawing. */
const LONGEST = 400_000;

const usable = lines => lines.some(line => line.words.length);

/** The community database files lyrics under NetEase song numbers. */
async function database(id, request) {
  try {
    const reply = await request(`${DATABASE}${id}.ttml`, { signal: AbortSignal.timeout(PATIENCE) });
    if (!reply.ok) return null;
    const text = await reply.text();
    if (text.length > LONGEST) return null;
    const lines = parseTTML(text);
    return usable(lines) ? lines : null;
  } catch { return null; }
}

/** { lines } timed by word, or { lineText } with NetEase's line timing. Every failure means "not here". */
export async function wordTimed(track, { invoke, request = fetch, patience = NATIVE_PATIENCE }) {
  const ask = async (name, args) => {
    try {
      const reply = await within(invoke(name, args), patience);
      return reply === null ? null : JSON.parse(reply);
    } catch { return null; }
  };
  const found = await ask('netease_search', { query: `${track.title} ${track.artist}` });
  const songs = (found?.result?.songs ?? []).filter(song => Number.isSafeInteger(song.id) && matches(song, track))
    .sort((a, b) => Math.abs(a.duration / 1000 - track.duration) - Math.abs(b.duration / 1000 - track.duration));
  let lineText = '';
  for (const { id } of songs.slice(0, 3)) {
    const shared = await database(id, request);
    if (shared) return { lines: shared, source: 'AMLL database' };
    const lyric = await ask('netease_lyric', { id });
    const timed = lyric?.yrc?.lyric;
    if (timed && timed.length <= LONGEST) {
      const lines = parseYRC(timed);
      if (usable(lines)) return { lines, source: 'NetEase' };
    }
    const text = lyric?.lrc?.lyric;
    if (!lineText && text && text.length <= LONGEST) lineText = text;
  }
  return { lineText };
}

/**
 * The best lyrics for a song. `early` receives LRCLIB's line timing if it arrives while the word
 * sources are still being asked, so there is something to show. Throws only when no word source has
 * the song and LRCLIB could not be reached.
 */
export async function bestLyrics(track, { invoke, early = () => {}, request = fetch, patience = NATIVE_PATIENCE }) {
  let settled = false;
  const fallback = lyricsFor(track, request).then(answer => {
    if (!settled && answer.lines) early({ ...answer, source: 'LRCLIB' });
    return { answer };
  }, error => ({ error }));
  const words = await wordTimed(track, { invoke, request, patience }).catch(() => ({}));
  settled = true;
  if (words.lines) return { lines: words.lines, source: words.source };
  const { answer, error } = await fallback;
  if (answer?.lines) return { ...answer, source: 'LRCLIB' };
  // NetEase's line timing covers many small releases that LRCLIB lacks.
  if (words.lineText) {
    const lines = parse(withoutCredits(words.lineText), track.duration);
    if (usable(lines)) return { lines, source: 'NetEase lines' };
  }
  if (error) throw error;
  return answer;
}
