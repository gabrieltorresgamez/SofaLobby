// Sound: short blips for chat, a soft chime when someone joins, and quiet lounge music.
// Everything is made here with Web Audio: no sound files and nothing from other servers.
// Browsers only start audio after the player touches the page, so unlock() runs on the first input.

export const sound = {
  effects: true,
  music: true,
  played: [] as string[], // which sounds actually played, so the tests can check the switches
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

/** A chat blip (by mode), or the chime when someone joins. */
export function play(kind: 'say' | 'shout' | 'whisper' | 'join') {
  const a = sound.effects ? audio() : null;
  if (!a || a.state !== 'running') return;
  sound.played.push(kind);
  const t = a.currentTime;
  if (kind === 'join') {
    note(hz(76), t, 0.5, 0.08);
    note(hz(83), t + 0.12, 0.7, 0.07);
  } else if (kind === 'shout') {
    note(hz(67), t, 0.12, 0.09, 'triangle');
    note(hz(72), t + 0.07, 0.15, 0.09, 'triangle');
  } else {
    note(hz(kind === 'whisper' ? 84 : 79), t, 0.09, kind === 'whisper' ? 0.04 : 0.06);
  }
}

// Lounge music: four soft seventh chords, a slow bass and a few pentatonic notes, at about 66 beats a minute.
const CHORDS = [
  [53, 57, 60, 64], // F major 7
  [52, 55, 59, 62], // E minor 7
  [50, 53, 57, 60], // D minor 7
  [48, 52, 55, 59], // C major 7
];
const MELODY = [72, 74, 76, 79, 81, 84];
const BEAT = 60 / 66;

function scheduleBar(at: number) {
  const chord = CHORDS[bar % CHORDS.length];
  for (const m of chord) note(hz(m), at, BEAT * 4.2, 0.018, 'triangle');
  note(hz(chord[0] - 12), at, BEAT * 2, 0.03);
  note(hz(chord[0] - 12), at + BEAT * 2, BEAT * 2, 0.025);
  // a sparse tune: the same every time round, so it feels like a song and not like noise
  for (let b = 0; b < 4; b++) {
    if ((bar * 7 + b * 3) % 5 < 2) note(hz(MELODY[(bar * 3 + b * 2) % MELODY.length]), at + b * BEAT, BEAT * 1.4, 0.02);
  }
  bar++;
}

function musicTick() {
  const a = audio();
  if (!a || a.state !== 'running') return;
  if (nextBar < a.currentTime) nextBar = a.currentTime + 0.1;
  while (nextBar < a.currentTime + 2) {
    scheduleBar(nextBar);
    nextBar += BEAT * 4;
  }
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
