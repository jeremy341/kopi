import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../ui/core/lrc.js';
import { song, presence, visible, clearing, isNote } from '../ui/core/timeline.js';
import { playbackClock } from '../ui/core/clock.js';
import { lyricsFor } from '../ui/core/lyrics.js';
import { player } from '../ui/core/player.js';
import { accentHue } from '../ui/core/palette.js';
import { effectFor, automaticStyle, intensity } from '../ui/core/effects.js';
import { read, write, offsetFor, setOffset } from '../ui/core/settings.js';
import { newestAfter, findUpdate } from '../ui/core/updates.js';
import { keysOf, fromEvent, assign, describe } from '../ui/core/keys.js';
import { STYLES } from '../ui/styles/index.js';
import { readFileSync } from 'node:fs';
import { named, about, journey, travelled } from '../ui/core/places.js';
import { progress } from '../ui/styles/walk.js';
import { ready } from '../ui/core/maps.js';
import { MAP_FILES } from '../ui/core/place-list.js';
import { STEPS, playerLine } from '../ui/core/tour.js';
import { stateOf, advice, report } from '../ui/core/players.js';
import { parseYRC, parseTTML, matches, withoutCredits, clockSeconds } from '../ui/core/words.js';
import { bestLyrics } from '../ui/core/sources.js';
import { tapSession } from '../ui/core/tap.js';
import { tempoOf, pulse as tempoPulse } from '../ui/core/features.js';
import { shade } from '../ui/styles/messages.js';
import { tapped, movement } from '../ui/core/settings.js';
import { due, QUIET } from '../ui/core/autoupdate.js';
import { beats } from '../ui/core/beats.js';
import { trayState } from '../ui/core/tray.js';
import { playerPicture } from '../ui/core/players.js';

const held = parse('[00:10.00]stay with me\n[00:15.00]next', 20)[0].words;

test('early words keep a normal pace and the last is held', () => {
  assert.ok(held[0].end - held[0].start < 0.4);
  assert.ok(held[2].end - held[2].start > 3);
});

test('a long gap is not one endless note', () => {
  const [word] = parse('[00:10.00]stay\n[00:40.00]next', 50)[0].words;
  assert.ok(word.end - word.start <= 4.31);
});

test('offsets, repeated tags and word tags', () => {
  const lines = parse('[offset:1000]\n[00:05.00][00:09.00]<00:05.10>paper kites', 20);
  assert.deepEqual(lines.map(l => l.start), [4, 8]);
  assert.equal(lines[0].text, 'paper kites');
});

const once = song(parse('[00:10.00]stay here\n[00:30.00]and go', 40));

test('styles leave through a long pause and return', () => {
  assert.equal(presence(once, 5), 0);
  assert.equal(presence(once, 11), 1);
  assert.equal(presence(once, 22), 0);
  assert.equal(presence(once, 30), 1);
  assert.equal(presence(once, 200), 0);
});

test('messages clear in a pause and old ones stay gone', () => {
  assert.equal(visible(once, 22).length, 0);
  assert.deepEqual(visible(once, 30.2).map(b => b.id), [1]);
});

test('phrases hold at most a few slow words', () => {
  const track = song(parse('[00:01.00]one two three four five six seven eight', 20));
  assert.equal(track.stops.of.length, 8);
  assert.ok(track.stops.members.every(m => m.length >= 1));
});

test('the clock smooths small drift and snaps on a seek', () => {
  const clock = playbackClock();
  clock.report(10, 0, true, true);
  clock.report(11.2, 1, true);
  assert.ok(Math.abs(clock.position(1) - 11.07) < 0.001);
  clock.report(60, 2, true);
  assert.equal(clock.position(2), 60);
  clock.report(61, 3, false);
  assert.equal(clock.position(9), 61);
});

test('search picks the version closest in length', async () => {
  const request = async url => url.includes('/get?')
    ? { status: 404 }
    : { status: 200, ok: true, json: async () => [
        { duration: 300, syncedLyrics: '[00:01.00]wrong one' },
        { duration: 101, syncedLyrics: '[00:01.00]right one' },
      ] };
  const answer = await lyricsFor({ title: 'a', artist: 'b', album: '', duration: 100 }, request);
  assert.equal(answer.lines[0].text, 'right one');
});

/** 576 pixels cycling through the given colors, as RGBA bytes. */
const picture = (...colors) =>
  Uint8ClampedArray.from(Array.from({ length: 576 }, (_, i) => [...colors[i % colors.length], 255]).flat());

test('the main color of a cover is found', () => {
  const hue = accentHue(picture([200, 20, 20], [200, 20, 20], [120, 120, 120]));
  assert.ok(hue < 11 || hue > 349);
});

test('gray covers give no color', () => {
  assert.equal(accentHue(picture([128, 128, 128])), null);
});

test('word effects follow word forms', () => {
  assert.equal(effectFor("Fallin',"), 'fall');
  assert.equal(effectFor('hearts'), 'love');
  assert.equal(effectFor('paper'), null);
});

test('automatic picks sky songs and calm songs', () => {
  const sky = parse('[00:01.00]stars in the night sky\n[00:05.00]the moon and stars', 10);
  assert.equal(automaticStyle(sky, 0.2), 'constellation');
  assert.equal(automaticStyle(parse('[00:01.00]paper kites', 10), 0.2), 'messages');
  assert.equal(intensity(parse('[00:01.00]paper kites', 10)), 0.35);
});

test('settings keep good values and ignore bad ones', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  write({ style: 'cut', textSize: 'huge' }, storage);
  assert.equal(read(storage).style, 'cut');
  assert.equal(read(storage).textSize, 24);
  setOffset('a', 1.5, storage);
  assert.equal(offsetFor('a', storage), 1.5);
  setOffset('a', 0, storage);
  assert.equal(offsetFor('a', storage), 0);
});

test('only newer Windows releases count as updates', () => {
  const releases = [{ tag_name: 'v9.0.0' }, { tag_name: 'windows-v0.2.0' }, { tag_name: 'windows-v0.10.0' }];
  assert.equal(newestAfter('0.2.0', releases), '0.10.0');
  assert.equal(newestAfter('0.10.0', releases), null);
});

/** A drawing surface that accepts every call, to run each style without a screen. */
function blank() {
  const context = new Proxy({}, {
    get: (target, name) => name in target ? target[name]
      : name === 'measureText' ? text => ({ width: text.length * 10, actualBoundingBoxAscent: 70, actualBoundingBoxDescent: 10 })
      : /Gradient$/.test(name) ? () => ({ addColorStop() {} })
      : (...args) => { for (const value of args) if (typeof value === 'number') assert.ok(Number.isFinite(value), `${String(name)} got ${value}`); },
    set: (target, name, value) => { target[name] = value; return true; },
  });
  context.globalAlpha = 1;
  return context;
}

test('every style draws every moment of a song', () => {
  globalThis.Path2D ??= class { moveTo() {} arc() {} };
  const track = song(parse('[00:01.00]we fly and fall\n[00:03.00]break my heart in the burning rain tonight again and again\n'
    + '[00:05.00]\n[00:20.00]stay', 25));
  for (const style of STYLES) {
    for (let time = 0; time < 25; time += 0.11) {
      for (const onDesktop of [true, false]) {
        style.draw(blank(), { track, time, width: 1280, height: 720, hue: 200, punch: 0.8, beat: 0, onDesktop,
                              effects: true, options: { layout: 'playful', textSize: 24, wordByWord: true } });
      }
    }
  }
});

const playing = (title, changes) => ({ player: 'Spotify', title, artist: 'Folders', album: '', duration: 200,
                                       position: 1, playing: true, ...changes });
const found = { lines: parse('[00:05.00]paper kites', 200) };
const settle = () => new Promise(resolve => setImmediate(resolve));
const quietCover = async () => new ArrayBuffer(0);

test('the player is followed while lyrics are still on their way', async () => {
  let answer;
  const music = player(quietCover, () => {}, { lookUp: () => new Promise(resolve => { answer = resolve; }) });
  assert.equal(music.follow(playing('Kites')), undefined);
  music.follow(playing('Kites', { position: 90, playing: false }));
  assert.equal(music.state.playing, false);
  assert.equal(music.state.position(), 90);
  answer(found);
  await settle();
  assert.equal(music.state.lyrics.bubbles.length, 1);
});

test('lyrics are asked for again after the service could not be reached', async () => {
  let time = 0, asked = 0;
  const music = player(quietCover, () => {}, { now: () => time, lookUp: async () => {
    asked += 1;
    if (asked === 1) throw new Error('offline');
    return found;
  } });
  music.follow(playing('Kites'));
  await settle();
  assert.equal(music.state.message, 'Could not reach the lyrics service');
  time = 5;
  music.follow(playing('Kites', { position: 6 }));
  assert.equal(asked, 1);
  time = 11;
  music.follow(playing('Kites', { position: 12 }));
  await settle();
  assert.equal(asked, 2);
  assert.ok(music.state.lyrics);
});

test('the last song is let go only after many failed readings', async () => {
  const realTimeout = globalThis.setTimeout;
  let failing = false;
  const music = player(async name => {
    if (failing) throw new Error('gone');
    return name === 'now_playing' ? playing('Kites') : new ArrayBuffer(0);
  }, () => {}, { lookUp: async () => found });
  // The next reading and the cover are asked for by hand or not at all.
  globalThis.setTimeout = () => 0;
  try {
    await music.poll();
    await Promise.resolve();
    failing = true;
    for (let i = 0; i < 9; i += 1) await music.poll();
    assert.ok(music.state.track && music.state.lyrics);
    await music.poll();
    assert.equal(music.state.track, null);
    assert.equal(music.state.lyrics, null);
    assert.equal(music.state.playing, false);
    assert.match(music.state.message, /Could not read the music player/);
    failing = false;
    await music.poll();
    await Promise.resolve();
    assert.equal(music.state.track.title, 'Kites');
  } finally {
    globalThis.setTimeout = realTimeout;
  }
});

test('a corrected song length is looked up again', async () => {
  const lengths = [];
  const music = player(quietCover, () => {}, { lookUp: async track => {
    lengths.push(track.duration);
    return track.duration === 200 ? found : { message: 'No lyrics found' };
  } });
  music.follow(playing('Kites', { duration: 340 }));
  await settle();
  music.follow(playing('Kites'));
  await settle();
  music.follow(playing('Kites'));
  assert.deepEqual(lengths, [340, 200]);
  assert.ok(music.state.lyrics);
});

test('section notes become breaks and every line gets an effect', () => {
  const track = song(parse('[00:01.00]paper kites\n[00:04.00]( Transition to Part II )\n[00:08.00][Verse 2]\n'
    + '[00:12.00](paper kites)\n[00:16.00]glass will break', 20));
  assert.deepEqual(track.bubbles.map(bubble => bubble.text), ['paper kites', '(paper kites)', 'glass will break']);
  assert.ok(track.bubbles.every(bubble => bubble.words.some(word => word.effect)));
  assert.deepEqual(track.bubbles[2].words.map(word => word.effect).filter(Boolean), ['shatter']);
  assert.equal(isNote('(Go marching in)'), false);
});

test('messages fade before a long pause clears them', () => {
  assert.equal(clearing(once, 11), 1);
  const half = clearing(once, 17.2);
  assert.ok(half > 0 && half < 1);
});

test('an enormous lyric file is refused rather than drawn', async () => {
  const huge = `[00:01.00]${'la '.repeat(50_000)}`;
  const request = async () => ({ ok: true, status: 200, json: async () => ({ syncedLyrics: huge, duration: 10 }) });
  const answer = await lyricsFor({ title: 'a', artist: 'b', album: '', duration: 10 }, request);
  assert.equal(answer.lines, undefined);
});

test('shortcuts are recorded, moved between actions and named', () => {
  const press = (code, held = {}) => fromEvent({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...held });
  assert.equal(press('KeyL'), null);
  assert.equal(press('KeyL', { shiftKey: true }), null);
  assert.equal(press('ControlLeft', { ctrlKey: true }), null);
  assert.equal(press('F8'), 'F8');
  assert.equal(press('KeyK', { ctrlKey: true, shiftKey: true }), 'ctrl+shift+KeyK');
  const moved = assign({}, 'effects', 'ctrl+alt+KeyL');
  assert.deepEqual([moved.effects, moved.toggle, moved.next], ['ctrl+alt+KeyL', '', 'ctrl+alt+KeyN']);
  assert.equal(keysOf(null).toggle, 'ctrl+alt+KeyL');
  assert.equal(describe('ctrl+alt+KeyL'), 'Ctrl Alt L');
  assert.equal(describe(''), 'None');
});

test('places are named and themed, and cards are spaced out', () => {
  assert.equal(named('we fly to new york tonight'), 'New York');
  assert.equal(named('a newyorker'), null);
  assert.equal(about('we drive the practice road'), 'Lombard Street, San Francisco');
  assert.equal(about('oh yeah road'), null);
  const sung = song(parse('[00:01.00]we drive the practice road\n[00:05.00]we walk the crowded station\n'
    + '[00:40.00]the ocean waves keep rolling', 60));
  assert.deepEqual(sung.bubbles.map(b => b.place ?? null),
    ['Lombard Street, San Francisco', null, 'South Beach, Miami']);
  const trail = journey(sung, sung.bubbles[0]);
  assert.equal(travelled(trail, 0, 0.3), 0);
  assert.equal(travelled(trail, 20, 0.3), 1);
});

test('the walk never leaps and ends where it should', () => {
  const sung = song(parse(Array.from({ length: 14 }, (_, i) => `[00:${String(1 + i * (i % 3 ? 1 : 2)).padStart(2, '0')}.00]paper kites rise`).join('\n'), 60));
  let before = 0;
  for (let time = 0; time < sung.bubbles[11].start; time += 1 / 30) {
    const now = progress(sung.bubbles, time, 0);
    assert.ok(now >= 0 && now <= 1 && Math.abs(now - before) < 0.05, `${time} ${before} ${now}`);
    before = now;
  }
});

test('every built-in map is there and draws', () => {
  for (const [name, file] of Object.entries(MAP_FILES)) {
    const path = new URL(`../ui/maps/${file}.json`, import.meta.url);
    const map = ready(JSON.parse(readFileSync(path, 'utf8')));
    assert.ok(map.route.length > 1 && map.roads.length > 10, name);
  }
});

test('the tour shows real styles and says what the player is doing', () => {
  assert.equal(STEPS.length, 5);
  for (const step of STEPS) assert.ok(STYLES.some(style => style.id === step.style), step.style);
  assert.equal(read({ getItem: () => null }).toured, false);
  assert.equal(playerLine(undefined), 'Waiting for a song');
  assert.equal(playerLine({ track: {} }), 'Song found');
  assert.equal(playerLine({ track: {}, lyrics: {} }), 'Playing: lyrics found');
});

test('a cover picture is freed when the song changes', () => {
  const asked = player(() => Promise.resolve(null), () => {}, { lookUp: () => new Promise(() => {}), now: () => 0 });
  const track = { title: 'practice one', artist: 'nobody', duration: 60, position: 0, playing: false };
  asked.follow(track);
  let closed = 0;
  asked.state.cover = { close: () => { closed += 1; } };
  const timer = globalThis.setTimeout;
  globalThis.setTimeout = () => 0;
  try { asked.follow({ ...track, title: 'practice two' }); } finally { globalThis.setTimeout = timer; }
  assert.equal(closed, 1);
});

test('the player details say why no song shows, without naming songs', () => {
  const browser = { app: 'chrome.exe', player: null, playing: true, titled: true, problem: '' };
  const spotify = { app: 'Spotify.exe', player: 'Spotify', playing: false, titled: false, problem: '' };
  assert.equal(stateOf('Spotify', [browser], null), 'missing');
  assert.equal(stateOf('Spotify', [spotify], null), 'open');
  assert.equal(stateOf('Spotify', [spotify], { player: 'Spotify' }), 'following');
  assert.match(advice([], ''), /no media at all/);
  assert.match(advice([browser], ''), /web browser/);
  assert.match(advice([spotify], ''), /names no song/);
  assert.match(advice([{ ...spotify, problem: 'refused' }], ''), /refused/);
  assert.match(advice(null, 'broken'), /broken/);
  assert.match(report('1.0.1', [browser, spotify], ''), /Spotify\.exe \| Spotify \| not playing \| no song/);
});

test('NetEase word timing joins syllables and marks breaks', () => {
  const lines = parseYRC('{"t":0}\n[1000,900](1000,200,0)pa(1200,200,0)per (1400,500,0)kite\n[12000,500](12000,500,0)again');
  assert.deepEqual(lines.map(line => line.text), ['paper kite', '', 'again']);
  assert.deepEqual(lines[0].words.map(word => [word.text, word.start, word.end]), [['paper', 1, 1.4], ['kite', 1.4, 1.9]]);
});

test('database word timing leaves out translations and keeps spaces', () => {
  const lines = parseTTML('<?xml version="1.0"?><tt><body><div><p begin="1s" end="3s">'
    + '<span begin="00:01.000" end="00:01.400">pa</span><span begin="00:01.400" end="00:01.800">per</span> '
    + '<span begin="00:02.000" end="00:02.500">kite &amp; string</span>'
    + '<span ttm:role="x-translation">other words</span><span ttm:role="x-bg"><span begin="1" end="2">echo</span></span>'
    + '</p></div></body></tt>');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'paper kite & string');
  assert.deepEqual(lines[0].words.map(word => word.start), [1, 2]);
});

test('only the same song by the same artist is taken', () => {
  const track = { title: 'Paper Kite - Remastered', artist: 'The Folders', duration: 100 };
  const song = { id: 1, name: 'Paper Kite (live)', artists: [{ name: 'Folders' }], duration: 101_000 };
  assert.ok(matches(song, track));
  assert.ok(!matches({ ...song, duration: 110_000 }, track));
  assert.ok(!matches({ ...song, artists: [{ name: 'Other' }] }, track));
  assert.ok(!matches(song, { ...track, artist: '' }));
  assert.equal(withoutCredits('[00:01.00] Lyrics by: someone\n[00:02.00]paper kite'), '[00:02.00]paper kite');
});

test('word timing wins, and line timing shows while it is looked for', async () => {
  const track = { title: 'paper kite', artist: 'folders', album: '', duration: 20 };
  const lrclib = { ok: true, status: 200, json: async () => ({ syncedLyrics: '[00:01.00]paper kite', duration: 20 }) };
  const request = async url => (url.includes('lrclib') ? lrclib : { ok: false, status: 404 });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const invoke = async name => {
    if (name === 'netease_search') {
      await held;
      return JSON.stringify({ result: { songs: [{ id: 7, name: 'paper kite', artists: [{ name: 'folders' }], duration: 20_000 }] } });
    }
    return JSON.stringify({ yrc: { lyric: '[5000,500](5000,500,0)kite' } });
  };
  const shown = [];
  const answer = bestLyrics(track, { invoke, request, early: first => { shown.push(first); release(); } });
  assert.equal((await answer).lines[0].words[0].start, 5);
  assert.equal(shown.length, 1);
  // With NetEase out of reach, LRCLIB still answers.
  const alone = await bestLyrics(track, { invoke: async () => { throw new Error('no'); }, request });
  assert.equal(alone.lines[0].words[0].start, 1);
});

test('tapped words replace the guessed times and keep moving forward', () => {
  const lines = parse('[00:10.00]paper kite string\n[00:20.00]next line', 30);
  const session = tapSession(lines, 'words', 0);
  assert.equal(session.remaining, 5);
  session.tap(12.08);
  session.tap(11); // Earlier than the last tap.
  session.undo();
  session.tap(13.08);
  const [first, second] = session.result();
  assert.deepEqual(first.words.slice(0, 2).map(word => word.start), [12, 13]);
  assert.equal(first.words[0].end, 13);
  assert.ok(first.words[2].start > 13);
  // What was not tapped moves with the latest correction.
  assert.ok(second.start > 20);
  assert.equal(lines[0].words[0].start, 10, 'the original is left alone');
  assert.equal(tapSession(lines, 'words', 100).next, null);
});

test('tapping a line spreads its words up to the next, even for a repeated line', () => {
  const lines = parse('[00:10.00]same\n[00:14.00]same\n[00:18.00]same', 30);
  const session = tapSession(lines, 'lines', 0);
  session.tap(11.08);
  session.tap(15.08);
  const result = session.result();
  assert.equal(result[0].words[0].start, 11);
  assert.ok(result[0].words.at(-1).end <= 15);
});

test('tempo comes only from the same recording', async () => {
  const track = { title: 'a "kite"', artist: 'folders', duration: 100 };
  const asked = [];
  const invoke = async (name, args) => {
    asked.push([name, args]);
    return JSON.stringify(name === 'deezer_search' ? { data: [{ id: 1, duration: 200 }, { id: 2, duration: 101 }] } : { bpm: 120 });
  };
  assert.equal(await tempoOf(track, invoke), 120);
  assert.equal(asked[0][1].query, 'artist:"folders" track:"a  kite "');
  assert.equal(asked[1][1].id, 2);
  assert.equal(await tempoOf(track, async () => { throw new Error('no'); }), null);
  assert.equal(tempoPulse(1, 60), 1);
  assert.equal(tempoPulse(1, null), 0);
});

test('a song keeps its own timing and movement', () => {
  const saved = new Map();
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  movement.set('one', 0.08, storage);
  tapped.set('one', [{ start: 1 }], storage);
  assert.equal(movement.get('one', storage), 0.08);
  assert.equal(tapped.get('one', storage)[0].start, 1);
  movement.set('one', null, storage);
  assert.equal(movement.get('one', storage), null);
  assert.equal(shade('#101010', 32), '#303030');
});

test('updates are looked for daily and installed only after quiet', () => {
  const on = { autoCheck: true, autoInstall: true };
  const day = 24 * 60 * 60 * 1000;
  assert.equal(due(on, { checked: 0, found: null, quietSince: null }, day), 'check');
  assert.equal(due(on, { checked: day, found: null, quietSince: null }, day + 1), null);
  const found = { checked: day, found: '9.0.0', quietSince: day };
  assert.equal(due(on, found, day + QUIET - 1), null);
  assert.equal(due(on, found, day + QUIET), 'install');
  assert.equal(due(on, { ...found, quietSince: null }, day * 2), null);
  assert.equal(due({ ...on, autoInstall: false }, found, day + QUIET), null);
  // Without automatic installs it keeps looking each day.
  assert.equal(due({ ...on, autoInstall: false }, found, day * 2), 'check');
  assert.equal(due({ ...on, autoCheck: false }, found, day * 3), null);
  assert.equal(read({ getItem: () => null }).autoInstall, false);
});

test('a heard beat fades and is then forgotten', () => {
  let now = 0;
  const beat = beats(() => now);
  assert.equal(beat.heard(), null);
  beat.land();
  assert.equal(beat.heard(), 1);
  now = 3;
  assert.equal(beat.heard(), null);
});

test('word timing the user tapped beats every source', async () => {
  const saved = new Map([['kopi.settings', '{"wordTiming":true}']]);
  const before = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  try {
    const track = playing('Kites');
    tapped.set(`Kites\u0000Folders`, parse('[00:07.00]my own', 200));
    movement.set(`Kites\u0000Folders`, 1);
    let asked = 0;
    const music = player(quietCover, () => {}, { lookUp: async () => { asked += 1; return found; }, tempo: async () => null });
    music.follow(track);
    await settle();
    assert.equal(asked, 0);
    assert.equal(music.state.source, 'Your taps');
    assert.equal(music.state.lyrics.words[0].start, 7);
    assert.equal(music.state.lyrics.punch, 1);
    saved.set('kopi.settings', '{}');
    music.again();
    await settle();
    assert.equal(asked, 1);
    assert.equal(music.state.lyrics.words[0].start, 5);
  } finally { globalThis.localStorage = before; }
});

test('the tray shows the song and ticks what is on', async () => {
  const state = trayState(read({ getItem: () => '{"style":"walk","edgeLight":false,"keepAwake":true}' }),
                          { title: 'Kites', artist: 'Folders' });
  assert.equal(state.song, 'Kites, Folders');
  assert.deepEqual(state.on, ['walk', 'toggle', 'effects', 'maps', 'awake']);
  assert.equal(trayState(read({ getItem: () => null }), null).song, '');
  assert.equal(await playerPicture(new ArrayBuffer(0)), null);
  // A picture whose size does not match its pixels is not drawn.
  assert.equal(await playerPicture(new Uint8Array([82, 71, 66, 65, 9, 0, 0, 0, 9, 0, 0, 0, 1]).buffer), null);
});

test('prereleases are never offered as updates', () => {
  assert.equal(newestAfter('1.0.3', [{ tag_name: 'windows-v1.1.0', draft: false, prerelease: true }]), null);
});

test('every page of recent releases is read, so an update is not missed', async () => {
  const release = n => ({ tag_name: `windows-v0.${n}.0`, draft: false, prerelease: false });
  const firstPage = Array.from({ length: 100 }, (_, i) => release(i + 1));
  const asked = [];
  const request = async url => {
    asked.push(url);
    const page = new URL(url).searchParams.get('page');
    const body = page === '1' ? firstPage
      : page === '2' ? [{ tag_name: 'windows-v9.0.0', draft: false, prerelease: false }]
      : [];
    return { ok: true, status: 200, json: async () => body };
  };
  assert.equal(await findUpdate('0.1.0', request), '9.0.0');
  assert.equal(asked.length, 2);
});

/** Fails the test instead of hanging it when the promise never settles. */
const within1s = (promise) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('still waiting after 1 s')), 1000)),
]);

test('a native lookup that never answers is given up on, and lyrics still come', async () => {
  const track = { title: 'a', artist: 'b', album: '', duration: 10 };
  const stuck = () => new Promise(() => {});
  const request = async () => ({ ok: true, status: 200, json: async () => ({ syncedLyrics: '[00:01.00]line here', duration: 10 }) });
  const answer = await within1s(bestLyrics(track, { invoke: stuck, request, patience: 20 }));
  assert.equal(answer.lines[0].text, 'line here');
});

test('a native tempo lookup that never answers is given up on', async () => {
  const stuck = () => new Promise(() => {});
  const tempo = await within1s(tempoOf({ title: 'a', artist: 'b', duration: 10 }, stuck, 20));
  assert.equal(tempo, null);
});

test('an unknown entity name is kept as written, even an inherited object name', () => {
  const [line] = parseTTML('<p begin="0" end="2"><span begin="0" end="1">&constructor;</span></p>');
  assert.equal(line.words[0].text, '&constructor;');
});

test('many unclosed comments in remote TTML are read in linear time', () => {
  const ttml = '<p begin="0" end="1"><span begin="0" end="1">a</span></p>' + '<!--'.repeat(8_000);
  const started = performance.now();
  const lines = parseTTML(ttml);
  const took = performance.now() - started;
  assert.equal(lines[0].words[0].text, 'a');
  assert.ok(took < 300, `took ${Math.round(took)} ms`);
});

test('a missing track length does not leave a word without an end time', () => {
  const [line] = parse('[00:01.00]hello there', Number.NaN);
  for (const word of line.words) assert.ok(Number.isFinite(word.end), `end ${word.end}`);
});

test('a missing album is left out of the LRCLIB request', async () => {
  const asked = [];
  const request = async url => { asked.push(url); return { status: 404 }; };
  await lyricsFor({ title: 'a', artist: 'b', duration: 10 }, request);
  assert.ok(asked.length > 0 && asked.every(url => !url.includes('undefined')), asked.join('\n'));
});

test('an overflowing clock time is refused rather than read as infinity', () => {
  assert.equal(clockSeconds('1e308:1e308'), null);
  assert.equal(clockSeconds('01:12.500'), 72.5);
});
