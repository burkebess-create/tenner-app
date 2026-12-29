// Tiny synth, so there are no audio files to load.
let audio: AudioContext | null = null;
let volume = 0.7;

export const setVolume = (percent: number): void => { volume = percent / 100; };
export const getVolume = (): number => Math.round(volume * 100);

function note(from: number, to: number, at: number, length: number, type: OscillatorType, gain: number): void {
  audio ??= new AudioContext();
  if (audio.state === "suspended") void audio.resume();
  const start = audio.currentTime + at;
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + length);
  amp.gain.setValueAtTime(gain * volume + 0.0001, start);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(amp).connect(audio.destination);
  osc.start(start);
  osc.stop(start + length);
}

export const sfx = {
  dig: () => note(260, 520, 0, 0.12, "triangle", 0.3),
  tap: () => note(420, 380, 0, 0.07, "sine", 0.25),
  ready: () => note(180, 240, 0, 0.3, "sawtooth", 0.08),
  go: () => note(880, 900, 0, 0.18, "square", 0.12),
  pinch: () => [660, 880, 1180].forEach((f, i) => note(f, f * 1.05, i * 0.07, 0.12, "square", 0.1)),
  clamp: () => note(200, 70, 0, 0.18, "square", 0.2),
  fumble: () => note(240, 110, 0, 0.25, "sawtooth", 0.1),
  wave: () => note(420, 120, 0, 0.5, "sine", 0.35),
  bust: () => [330, 247, 165].forEach((f, i) => note(f, f * 0.7, i * 0.16, 0.3, "triangle", 0.35)),
  win: () => [523, 659, 784, 1047].forEach((f, i) => note(f, f, i * 0.13, 0.3, "triangle", 0.3)),
};
