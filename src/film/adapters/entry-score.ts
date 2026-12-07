// "Window after hours": four overlapping, slowly breathing voicings over soft rain.
// Render once, only when the visitor enables the menu sound. No media request.
export function prepareEntryScore(context: AudioContext): AudioBuffer {
  const rate = 24000;
  const duration = 16;
  const buffer = context.createBuffer(1, rate * duration, rate);
  const samples = buffer.getChannelData(0);
  const chords = [[45, 52, 59, 60], [41, 48, 55, 57], [48, 55, 62, 64], [43, 50, 57, 59]];
  const angular = chords.map(chord => chord.map(note => 2 * Math.PI * 440 * 2 ** ((note - 69) / 12)));
  let seed = 38119;
  let rain = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    let tone = 0;
    for (let cue = 0; cue < angular.length; cue++) {
      const age = (t - cue * 4 + duration) % duration;
      if (age >= 8) continue;
      const swell = Math.sin(Math.PI * age / 8) ** 2;
      const notes = angular[cue]!;
      for (let voice = 0; voice < notes.length; voice++) {
        const phase = age * notes[voice]!;
        tone += swell * (Math.sin(phase) + 0.12 * Math.sin(phase * 2)) * (voice === 0 ? 0.012 : 0.006);
      }
    }
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    rain += 0.19 * (seed / 2147483648 - 1 - rain);
    const edge = Math.min(1, t / 0.45, (duration - t) / 0.45);
    samples[i] = (tone + 0.023 * rain) * edge * edge * (3 - 2 * edge);
  }
  return buffer;
}
