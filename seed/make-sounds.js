// Makes the AQUA Fruity Fresho sound set (original, synthesized) as WAV files in seed/fresho/.
// Run: node seed/make-sounds.js   (the CMS adds the files to its File library on start)
const fs = require('fs');
const path = require('path');

const SR = 22050;
const OUT = path.join(__dirname, 'fresho');

function wav(name, buf) {
  let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v));
  const g = peak > 0 ? 0.85 / peak : 1;
  const data = Buffer.alloc(buf.length * 2);
  for (let i = 0; i < buf.length; i++) data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(buf[i] * g * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(path.join(OUT, name), Buffer.concat([h, data]));
  console.log(name, ((44 + data.length) / 1024).toFixed(0) + ' KB');
}

// deterministic noise so the files (and their CMS ids) are the same on every run
let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
const wave = { sine: (p) => Math.sin(p * 2 * Math.PI), tri: (p) => 1 - 4 * Math.abs((p % 1) - 0.5), sq: (p) => ((p % 1) < 0.5 ? 1 : -1), saw: (p) => 2 * (p % 1) - 1 };

// add a tone into buf: f0 -> f1 sweep (exponential), simple attack/decay envelope
function tone(buf, at, dur, f0, f1, type = 'sine', vol = 1, attack = 0.005) {
  const s0 = Math.floor(at * SR), n = Math.floor(dur * SR); let ph = 0;
  for (let i = 0; i < n && s0 + i < buf.length; i++) {
    const t = i / n, f = f0 * Math.pow(f1 / f0, t); ph += f / SR;
    const env = Math.min(1, i / (attack * SR + 1)) * Math.pow(1 - t, 2);
    buf[s0 + i] += wave[type](ph) * env * vol;
  }
}
// filtered noise burst: one-pole low-pass whose cutoff sweeps c0 -> c1 (Hz)
function noise(buf, at, dur, c0, c1, vol = 1, attack = 0.01, hp = false) {
  const s0 = Math.floor(at * SR), n = Math.floor(dur * SR); let lp = 0;
  for (let i = 0; i < n && s0 + i < buf.length; i++) {
    const t = i / n, c = c0 * Math.pow(c1 / c0, t), a = 1 - Math.exp(-2 * Math.PI * c / SR);
    const x = rnd(); lp += a * (x - lp);
    const env = Math.min(1, i / (attack * SR + 1)) * Math.pow(1 - t, 1.6);
    buf[s0 + i] += (hp ? x - lp : lp) * env * vol;
  }
}
const make = (sec) => new Float32Array(Math.floor(sec * SR));
const N = (m) => 440 * Math.pow(2, (m - 69) / 12); // MIDI note -> Hz

// ---- Fresho Slash ----
{ const b = make(0.32); noise(b, 0, 0.3, 6000, 900, 1, 0.03, true); tone(b, 0.02, 0.2, 1800, 500, 'sine', 0.35); wav('fresho-suara-tebas.wav', b); }
{ const b = make(0.25); tone(b, 0, 0.12, 500, 1400, 'sine', 1); tone(b, 0.05, 0.16, 900, 2200, 'sine', 0.5); noise(b, 0, 0.06, 8000, 3000, 0.3, 0.002, true); wav('fresho-suara-pecah-botol.wav', b); }
{ const b = make(0.5); tone(b, 0, 0.45, 180, 55, 'sq', 0.55); tone(b, 0, 0.3, 90, 40, 'sine', 1); noise(b, 0, 0.25, 1500, 200, 0.8, 0.002); wav('fresho-suara-kena-landak.wav', b); }
{ const b = make(0.5); [72, 76, 79, 84].forEach((m, i) => { tone(b, i * 0.07, 0.22, N(m), N(m), 'tri', 0.8); tone(b, i * 0.07, 0.18, N(m + 12), N(m + 12), 'sine', 0.25); }); wav('fresho-suara-combo.wav', b); }
{ const b = make(0.9); tone(b, 0, 0.6, 400, 1600, 'tri', 0.6, 0.05); [88, 91, 95, 96, 100, 103].forEach((m, i) => tone(b, 0.12 + i * 0.09, 0.3, N(m), N(m), 'sine', 0.35)); noise(b, 0, 0.7, 9000, 4000, 0.12, 0.1, true); wav('fresho-suara-skill.wav', b); }

// ---- Catch-A-Fruit ----
{ const b = make(0.25); tone(b, 0, 0.18, N(81), N(81), 'sine', 0.8); tone(b, 0.04, 0.18, N(88), N(88), 'sine', 0.6); tone(b, 0, 0.06, 300, 900, 'tri', 0.3); wav('fresho-suara-tangkap.wav', b); }
{ const b = make(0.6); [79, 83, 86, 91, 95].forEach((m, i) => tone(b, i * 0.06, 0.25, N(m), N(m), 'tri', 0.7)); noise(b, 0.05, 0.4, 9000, 5000, 0.15, 0.05, true); wav('fresho-suara-bonus.wav', b); }
{ const b = make(0.7); noise(b, 0, 0.6, 2500, 120, 1, 0.003); tone(b, 0, 0.5, 120, 35, 'sine', 1); tone(b, 0, 0.25, 300, 80, 'sq', 0.3); wav('fresho-suara-bom.wav', b); }

// ---- music: bright pop loop, 124 bpm, 8 bars in C (C - G - Am - F, twice) ----
{
  const bpm = 124, beat = 60 / bpm, bars = 8, b = make(bars * 4 * beat);
  const chords = [[48, 55, 60, 64], [43, 55, 59, 62], [45, 57, 60, 64], [41, 53, 57, 60]];
  const melody = [ // [beat in bar, midi, length in beats] per chord bar (C major pentatonic hook)
    [[0, 76, 0.5], [0.5, 79, 0.5], [1.5, 76, 0.5], [2, 74, 1], [3, 72, 0.5], [3.5, 74, 0.5]],
    [[0, 74, 0.5], [0.5, 79, 0.5], [1.5, 74, 0.5], [2, 71, 1], [3, 74, 1]],
    [[0, 72, 0.5], [0.5, 76, 0.5], [1.5, 72, 0.5], [2, 69, 1], [3, 72, 0.5], [3.5, 74, 0.5]],
    [[0, 77, 0.5], [0.5, 76, 0.5], [1, 74, 0.5], [1.5, 72, 0.5], [2, 74, 1.5]],
  ];
  for (let bar = 0; bar < bars; bar++) {
    const t0 = bar * 4 * beat, ch = chords[bar % 4];
    for (let e = 0; e < 8; e++) { // bass: eighth notes, octave jump on offbeats
      const m = ch[0] + (e % 2 ? 12 : 0); tone(b, t0 + e * beat / 2, beat / 2 * 0.9, N(m - 12 + 12), N(m), 'tri', 0.55, 0.004);
    }
    for (let q = 0; q < 4; q++) { // pad stabs on offbeats
      for (const m of ch.slice(1)) tone(b, t0 + (q + 0.5) * beat, beat * 0.45, N(m + 12), N(m + 12), 'saw', 0.06, 0.01);
    }
    for (const [at, m, len] of melody[bar % 4]) { tone(b, t0 + at * beat, len * beat, N(m), N(m), 'sq', 0.12, 0.005); tone(b, t0 + at * beat, len * beat, N(m + 12), N(m + 12), 'sine', 0.1); }
    for (let q = 0; q < 4; q++) {
      const t = t0 + q * beat;
      tone(b, t, 0.18, 150, 45, 'sine', 1.1, 0.001);                       // kick
      if (q % 2) noise(b, t, 0.16, 5000, 1500, 0.55, 0.001);              // snare/clap
      noise(b, t + beat / 2, 0.05, 12000, 8000, 0.25, 0.001, true);        // hi-hat
    }
  }
  // soft fade at both ends of the loop so it repeats without a click
  const f = Math.floor(0.01 * SR); for (let i = 0; i < f; i++) { b[i] *= i / f; b[b.length - 1 - i] *= i / f; }
  wav('fresho-musik.wav', b);
}
