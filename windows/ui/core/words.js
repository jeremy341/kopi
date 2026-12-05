// Lyrics that time each word: NetEase's own format and the AMLL database's TTML. A translation of
// WordTimed.swift, WordSources.swift and LyricsStore.withoutCredits; keep them alike.

/** Silence longer than this counts as an instrumental break. */
const BREAK = 6;
/** Chinese, Japanese and Korean characters keep their own timing. */
const wide = text => [...text].some(char => char.codePointAt(0) >= 0x3040);

/** Builds lines from timed pieces: joins syllables into words and marks breaks. */
export function linesFrom(groups) {
  const lines = [];
  let previousEnd = null;
  for (const pieces of [...groups].sort((a, b) => (a[0]?.start ?? 0) - (b[0]?.start ?? 0))) {
    const words = [];
    for (const piece of pieces) {
      const text = piece.text.trim();
      if (!text) continue;
      const last = words.at(-1);
      if (!piece.spaceBefore && last && !wide(last.text) && !wide(text)) {
        last.text += text;
        last.end = Math.max(last.end, piece.end);
      } else words.push({ text, start: piece.start, end: piece.end, spaceBefore: piece.spaceBefore });
    }
    if (!words.length) continue;
    const start = words[0].start;
    if (previousEnd !== null && start - previousEnd > BREAK) lines.push({ start: previousEnd, text: '', words: [] });
    const text = words.map((word, i) => (i > 0 && word.spaceBefore ? ' ' : '') + word.text).join('');
    lines.push({ start, text, words });
    previousEnd = words.at(-1).end;
  }
  return lines;
}

/** NetEase word timing: `[lineStart,length](wordStart,length,0)word(...)word`, in milliseconds. */
export function parseYRC(yrc) {
  const groups = [];
  for (const raw of yrc.split(/\r?\n/)) {
    // Lines in braces hold credits, not lyrics.
    const close = raw.indexOf(']');
    if (!raw.startsWith('[') || close < 0) continue;
    const body = raw.slice(close + 1);
    const tags = [...body.matchAll(/\((\d+),(\d+),-?\d+\)/g)];
    const pieces = [];
    let spaceBefore = true;
    tags.forEach((tag, i) => {
      const text = body.slice(tag.index + tag[0].length, tags[i + 1]?.index ?? body.length);
      const start = Number(tag[1]) / 1000, length = Number(tag[2]) / 1000;
      if (text.startsWith(' ')) spaceBefore = true;
      pieces.push({ text, start, end: start + length, spaceBefore });
      spaceBefore = text.endsWith(' ');
    });
    const joined = pieces.map(piece => piece.text).join('');
    // Skip credit lines.
    if (pieces.length && !['作词', '作曲', '编曲', '制作人'].some(word => joined.startsWith(word))) groups.push(pieces);
  }
  return linesFrom(groups);
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = text => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
  if (name[0] !== '#') return Object.hasOwn(NAMED, name) ? NAMED[name] : whole;
  const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

/** Accepts "12.5", "01:12.500" and "1:01:12.500". */
export function clockSeconds(text) {
  if (text === undefined) return null;
  let total = 0;
  for (const part of text.replaceAll('s', '').split(':')) {
    const value = part.trim() === '' ? NaN : Number(part);
    if (!Number.isFinite(value)) return null;
    total = total * 60 + value;
  }
  // Each part can be finite while the running total overflows to infinity.
  return Number.isFinite(total) ? total : null;
}

// An unclosed comment runs to the end of the text, as XML would have it, and is read in one pass.
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;

/** Word-timed TTML. Translations, romanizations and backing vocals are left out. */
export function parseTTML(ttml) {
  const groups = [], spans = [];
  let line = null, skip = 0, spaceBefore = true;

  const open = (name, attributes) => {
    if (skip) { skip += 1; return; }
    if (name === 'p') { line = []; spaceBefore = true; }
    else if (name === 'span' && line) {
      const found = Object.fromEntries([...attributes.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
        .map(match => [match[1], plain(match[2] ?? match[3])]));
      if (found['ttm:role'] !== undefined) { skip = 1; return; }
      spans.push({ start: clockSeconds(found.begin), end: clockSeconds(found.end), text: '' });
    }
  };
  const characters = text => {
    if (skip || !line) return;
    if (spans.length) spans.at(-1).text += text;
    // Space between spans separates words.
    else if (/\s/.test(text)) spaceBefore = true;
  };
  const close = name => {
    if (skip) { skip -= 1; return; }
    if (name === 'span' && spans.length) {
      const { start, end, text } = spans.pop();
      if (start === null || end === null || !line) return;
      if (text.startsWith(' ')) spaceBefore = true;
      line.push({ text, start, end, spaceBefore });
      spaceBefore = text.endsWith(' ');
    } else if (name === 'p') {
      if (line?.length) groups.push(line);
      line = null;
    }
  };

  for (const [, data, ending, name, attributes, empty, text] of ttml.matchAll(TOKEN)) {
    if (text !== undefined) characters(plain(text));
    else if (data !== undefined) characters(data);
    else if (name === undefined) continue;
    else if (ending) close(name);
    else { open(name, attributes); if (empty) close(name); }
  }
  return linesFrom(groups);
}

/** Drops bracketed notes, "- Remastered" style suffixes, accents and punctuation. */
export const simplify = text => text.slice(0, 300)
  .replace(/[([（【].*?[)\]）】]/g, '')
  .replace(/ - .*$/, '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Same title, a shared artist and nearly the same length, so wrong lyrics are unlikely. */
export function matches(song, track) {
  const wanted = simplify(track.artist);
  return Math.abs((song.duration ?? 0) / 1000 - track.duration) <= 3
    && simplify(song.name ?? '') === simplify(track.title)
    && (song.artists ?? []).some(artist => {
      const other = simplify(artist.name ?? '');
      return wanted !== '' && other !== '' && (wanted.includes(other) || other.includes(wanted));
    });
}

/** Drops lines naming writers and producers, which NetEase puts among the lyrics. */
export const withoutCredits = lrc => lrc.split(/\r?\n/)
  .filter(line => !/\](\s*)(作词|作曲|编曲|制作人|词|曲|混音|母带|和声|监制|录音|吉他|[Ll]yrics? [Bb]y|LYRICS? BY|[Cc]omposed [Bb]y|[Pp]roduced [Bb]y|[Ww]ritten [Bb]y)\s*[:：]/.test(line))
  .join('\n');
