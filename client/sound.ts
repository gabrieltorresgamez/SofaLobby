// Sound: short blips for chat, a soft chime when someone joins, a slide whistle for a fall, and quiet lounge music:
// two pieces that take turns by day, a slower one at night, and a cosy one inside rooms.
// Everything is made here with Web Audio: no sound files and nothing from other servers.
// Browsers only start audio after the player touches the page, so unlock() runs on the first input.

export const sound = {
  effects: true,
  music: true,
  played: [] as string[], // which sounds actually played, so the tests can check the switches
  song: '', // the piece of music playing now
};

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let musicTimer = 0;
let nextBar = 0;
let bar = 0;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  try {
    ctx = new AudioContext();
  } catch {
    return null; // no audio on this device: the game is the same without it
  }
  master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);
  return ctx;
}

/** A soft note: a sine with a quick rise and a slow fall. */
function note(freq: number, at: number, dur: number, vol: number, type: OscillatorType = 'sine') {
  const a = audio();
  if (!a || !master) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + Math.min(0.03, dur / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(master);
  o.start(at);
  o.stop(at + dur + 0.05);
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A slide whistle from high to low over `dur` seconds, wobbling a little, as a cartoon fall. */
function whistle(at: number, dur: number) {
  const a = audio()!;
  const o = a.createOscillator(), g = a.createGain(), wob = a.createOscillator(), depth = a.createGain();
  o.frequency.setValueAtTime(1300, at);
  o.frequency.exponentialRampToValueAtTime(330, at + dur);
  wob.frequency.value = 9;
  depth.gain.value = 18;
  wob.connect(depth).connect(o.frequency);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(0.045, at + 0.03);
  g.gain.setValueAtTime(0.045, at + dur * 0.8);
  g.gain.linearRampToValueAtTime(0, at + dur);
  o.connect(g).connect(master!);
  for (const x of [o, wob]) {
    x.start(at);
    x.stop(at + dur + 0.05);
  }
}

/** A chat blip (by mode), the chime when someone joins, or a fall that lasts `ms` until it lands with a bump. */
export function play(kind: 'say' | 'shout' | 'whisper' | 'join' | 'fall', ms = 400) {
  const a = sound.effects ? audio() : null;
  if (!a || a.state !== 'running') return;
  sound.played.push(kind);
  const t = a.currentTime;
  if (kind === 'fall') {
    whistle(t, ms / 1000);
    note(hz(43), t + ms / 1000, 0.18, 0.12, 'triangle'); // the bump, low and short
    note(hz(55), t + ms / 1000 + 0.02, 0.08, 0.05);
  } else if (kind === 'join') {
    note(hz(76), t, 0.5, 0.08);
    note(hz(83), t + 0.12, 0.7, 0.07);
  } else if (kind === 'shout') {
    note(hz(67), t, 0.12, 0.09, 'triangle');
    note(hz(72), t + 0.07, 0.15, 0.09, 'triangle');
  } else {
    note(hz(kind === 'whisper' ? 84 : 79), t, 0.09, kind === 'whisper' ? 0.04 : 0.06);
  }
}

// Lounge music: each piece is four soft seventh chords a bar each, a bass, and a sparse pentatonic tune over them.
// `tune` is how often a beat gets a note, out of 5; `walk` puts a bass note on every beat; `comp` plays the chord short on
// beats two and four, as a jazz piano does.
type Song = { chords: number[][]; tune: number[]; bpm: number; notes: number; walk?: boolean; comp?: boolean };
const SONGS: Record<string, Song> = {
  // by day, in turns: the first lounge tune, and a brighter one a little quicker
  lounge: { chords: [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]], tune: [72, 74, 76, 79, 81, 84], bpm: 66, notes: 2 }, // Fmaj7 Em7 Dm7 Cmaj7
  sunny: { chords: [[48, 52, 55, 59], [45, 48, 52, 55], [50, 53, 57, 60], [43, 47, 50, 53]], tune: [67, 69, 72, 74, 76, 79], bpm: 76, notes: 2, walk: true }, // Cmaj7 Am7 Dm7 G7
  // at night: slow and low, with few notes
  night: { chords: [[45, 48, 52, 55], [41, 45, 48, 52], [50, 53, 57, 60], [40, 43, 47, 50]], tune: [64, 67, 69, 72, 76], bpm: 54, notes: 1 }, // Am7 Fmaj7 Dm7 Em7
  // in a room: cosy, with the chords played short on the off beats
  room: { chords: [[51, 55, 58, 62], [48, 51, 55, 58], [53, 56, 60, 63], [46, 50, 53, 56]], tune: [70, 72, 75, 77, 79, 82], bpm: 70, notes: 2, walk: true, comp: true }, // Ebmaj7 Cm7 Fm7 Bb7
};
let mood: 'day' | 'night' | 'room' = 'day';
/** Where the player is, for the music: it changes piece at the end of the bar. */
export function setMood(m: 'day' | 'night' | 'room') {
  mood = m;
}
// by day the two pieces take turns every 16 bars, about a minute
const songNow = () => (mood !== 'day' ? mood : Math.floor(bar / 16) % 2 ? 'sunny' : 'lounge');

/** Plays one bar from `at`, and gives its length in seconds. */
function scheduleBar(at: number) {
  const s = SONGS[sound.song = songNow()], beat = 60 / s.bpm;
  const chord = s.chords[bar % s.chords.length];
  if (s.comp) for (const b of [1, 3]) for (const m of chord) note(hz(m), at + b * beat, beat * 0.9, 0.016, 'triangle');
  else for (const m of chord) note(hz(m), at, beat * 4.2, 0.018, 'triangle');
  // the bass: the chord's root on beats one and three, or walking up the chord a beat at a time
  for (let b = 0; b < 4; b += s.walk ? 1 : 2) note(hz(chord[s.walk ? b : 0] - 12), at + b * beat, beat * (s.walk ? 0.9 : 2), s.walk ? 0.026 : 0.03);
  // a sparse tune: the same every time round, so it feels like a song and not like noise
  for (let b = 0; b < 4; b++) {
    if ((bar * 7 + b * 3) % 5 < s.notes) note(hz(s.tune[(bar * 3 + b * 2) % s.tune.length]), at + b * beat, beat * 1.4, 0.02);
  }
  bar++;
  return beat * 4;
}

function musicTick() {
  const a = audio();
  if (!a || a.state !== 'running') return;
  if (nextBar < a.currentTime) nextBar = a.currentTime + 0.1;
  while (nextBar < a.currentTime + 2) nextBar += scheduleBar(nextBar);
}

function startMusic() {
  if (musicTimer || !sound.music || document.hidden) return;
  const a = audio();
  if (!a || a.state !== 'running') return;
  sound.played.push('music');
  musicTick();
  musicTimer = window.setInterval(musicTick, 500);
}

function stopMusic() {
  clearInterval(musicTimer);
  musicTimer = 0;
}

/** On the first touch, click or key: browsers allow audio from then on. */
export async function unlock() {
  const a = audio();
  if (!a) return;
  if (a.state === 'suspended') await a.resume().catch(() => {});
  if (sound.music) startMusic();
}

export function setSound(effects: boolean, music: boolean) {
  sound.effects = effects;
  sound.music = music;
  if (music) void unlock();
  else stopMusic();
}

// a hidden tab is quiet, and picks the music up again when it comes back
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) {
    stopMusic();
    void ctx.suspend();
  } else void ctx.resume().then(() => sound.music && startMusic());
});
