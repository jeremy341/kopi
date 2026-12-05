// Parses line-timed LRC text and estimates a time span for every word.
// A translation of Sources/LyricsCore/LRCParser.swift; keep the two alike.

const SECONDS_PER_SYLLABLE = 0.3;
export const LONGEST_HOLD = 4;

export function syllables(word) {
  let count = 0, wide = 0, inVowel = false;
  for (const char of word.toLowerCase()) {
    // CJK and Hangul characters are about one syllable each.
    if (char.codePointAt(0) >= 0x3040) { wide += 1; continue; }
    const vowel = 'aeiouyàáâäèéêëìíîïòóôöùúûü'.includes(char);
    if (vowel && !inVowel) count += 1;
    inVowel = vowel;
  }
  return Math.max(1, count + wide);
}

/** Splits the sung part of a line across its words in proportion to syllables. */
export function words(text, start, end) {
  const tokens = text.split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const available = Math.max(0, end - start);
  // Ordinary singing pace for every word.
  let lengths = tokens.map(token => syllables(token) * SECONDS_PER_SYLLABLE);
  const spoken = lengths.reduce((a, b) => a + b, 0);
  if (spoken >= available) lengths = lengths.map(length => length * available / spoken);
  // Singers tend to hold the last word: it takes the spare time, up to a limit.
  else lengths[lengths.length - 1] += Math.max(0, Math.min(available * 0.95 - spoken, LONGEST_HOLD));
  let cursor = start;
  return tokens.map((token, i) => {
    const word = { text: token, start: cursor, end: cursor + lengths[i] };
    cursor += lengths[i];
    return word;
  });
}

function seconds(tag) {
  const match = /^(\d+):(\d+(?:\.\d+)?)$/.exec(tag);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function parse(lrc, trackDuration) {
  // An unknown length must not leave NaN times; the last line then simply ends after its own length.
  const length = Number.isFinite(trackDuration) ? trackDuration : 0;
  let offset = 0;
  const entries = [];
  for (const raw of lrc.split(/\r?\n/)) {
    let rest = raw.trim();
    const times = [];
    while (rest.startsWith('[') && rest.includes(']')) {
      const close = rest.indexOf(']');
      const tag = rest.slice(1, close);
      const time = seconds(tag);
      if (time !== null) times.push(time);
      else if (tag.toLowerCase().startsWith('offset:')) offset = (Number(tag.slice(7).trim()) || 0) / 1000;
      rest = rest.slice(close + 1);
    }
    // Drop inline word tags such as <00:12.30>.
    const text = rest.replace(/<[0-9:.]+>/g, '').trim();
    for (const time of times) entries.push({ time, text });
  }
  // A positive LRC offset means the lyrics should appear sooner.
  const sorted = entries.map(e => ({ time: Math.max(0, e.time - offset), text: e.text }))
    .sort((a, b) => a.time - b.time);
  return sorted.map((entry, i) => {
    const next = i + 1 < sorted.length ? sorted[i + 1].time : Math.max(length, entry.time + 4);
    return { start: entry.time, text: entry.text, words: words(entry.text, entry.time, next) };
  });
}
