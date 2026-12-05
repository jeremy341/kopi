// Tempo, asked of Deezer through kopi (its replies cannot be read from a web page). A failed lookup
// only leaves the tempo unknown. From FeatureStore.swift; the Mac's other source needs a Spotify
// track number, which Windows does not give.
import { NATIVE_PATIENCE, within } from './patience.js';

/** A tempo a real song could have. */
export const musical = tempo => Number.isFinite(tempo) && tempo >= 30 && tempo <= 300;

export async function tempoOf(track, invoke, patience = NATIVE_PATIENCE) {
  const ask = async (name, args) => {
    try {
      const reply = await within(invoke(name, args), patience);
      return reply === null ? null : JSON.parse(reply);
    } catch { return null; }
  };
  // A quotation mark inside a name would end it early.
  const name = text => text.replaceAll('"', ' ');
  const found = await ask('deezer_search', { query: `artist:"${name(track.artist)}" track:"${name(track.title)}"` });
  // Skip other versions of the song.
  const match = found?.data?.find(song => Number.isSafeInteger(song.id) && Math.abs(song.duration - track.duration) <= 3);
  if (!match) return null;
  const bpm = (await ask('deezer_track', { id: match.id }))?.bpm;
  return musical(bpm) ? bpm : null;
}

/** 1 on each beat, fading to 0. Rate only: where beats fall is unknown. */
export function pulse(time, tempo) {
  if (!tempo || time < 0) return 0;
  return (1 - (time * tempo / 60) % 1) ** 3;
}
