// Audio: plays the BGM / SFX files found from the manifest through WebAudio (BGM looped seamlessly at
// assets/audio/loops.json points), else a chiptune stand-in so every hook point is audible.
// Includes a master DynamicsCompressorNode limiter, per-track trim for known hot assets, BGM ducking
// under heavy impacts, voice cap/cooldown throttling, optional stereo panning, and click-free ramps.
import { t } from './core/i18n.js';

const PENTA = [0, 2, 4, 7, 9];
const THEMES = {
  'bgm-strategy': { root: 57, tempo: 0.28, wave: 'triangle', pattern: [0, 2, 4, 2, 3, 4, 2, 1, 0, 1, 2, 4, 3, 2, 1, 0] },
  'bgm-battle': { root: 52, tempo: 0.17, wave: 'square', pattern: [0, 0, 2, 3, 4, 3, 2, 0, 1, 1, 3, 4, 5, 4, 3, 1] },
  'bgm-skirmish': { root: 50, tempo: 0.12, wave: 'sawtooth', pattern: [0, 3, 0, 4, 0, 3, 5, 4] },
  'bgm-duel': { root: 48, tempo: 0.14, wave: 'sawtooth', pattern: [0, 2, 4, 5, 4, 3, 2, 4] },
  'bgm-title': { root: 55, tempo: 0.34, wave: 'triangle', pattern: [0, 2, 4, 7, 4, 2, 3, 1] },
  'bgm-select': { root: 57, tempo: 0.32, wave: 'triangle', pattern: [0, 2, 3, 4, 2, 0, 1, 2] },
  'bgm-result': { root: 60, tempo: 0.24, wave: 'triangle', pattern: [0, 2, 4, 7, 4, 7, 9, 7] },
  'bgm-ending': { root: 55, tempo: 0.38, wave: 'triangle', pattern: [0, 4, 2, 7, 4, 2, 1, 0] },
  'bgm-gameover': { root: 45, tempo: 0.42, wave: 'triangle', pattern: [4, 2, 1, 0, 1, 0, -1, 0] },
};

// Music sets the player can pick, told apart by folder. The generated score (新编) was dropped on 2026-11-03: the
// manifest no longer lists it, and without either folder the chiptune stand-ins play.
// [id, name (settings.music.*), folder]
const SETS = [['remix', 'settings.music.remix', /\/audio\/remix\//], ['original', 'settings.music.original', /\/audio\/original\//]];
const LOOPS_WAIT = 2000;  // ms a decoded track waits for loops.json before playing without it
// A slider's 0–1 as gain: squared, so its travel is heard evenly (loudness goes about with the log of the gain;
// a linear slider changes little over most of its range and drops away at the bottom).
const level = (v) => v * v;
// Hits and steps come again and again: each plays a shade higher or lower and louder or softer (±3%, ±1.5 dB)
// so a run of them does not sound like one sample on repeat.
const VARIED = new Set(['sfx-clash', 'sfx-step', 'sfx-duel-ride', 'sfx-duel-swing', 'sfx-volley-land', 'sfx-duel-blow', 'sfx-arrow']);
// Heavy impacts gently duck the music bed so blows and horns cut through cleanly without raising overall loudness.
const DUCK_SFX = new Map([
  ['sfx-duel-desperate', { db: -4.2, hold: 0.18, rel: 0.32 }],
  ['sfx-duel-blow', { db: -3.2, hold: 0.12, rel: 0.24 }],
  ['sfx-blast', { db: -4.5, hold: 0.22, rel: 0.36 }],
  ['sfx-horn', { db: -3.5, hold: 0.28, rel: 0.38 }],
  ['sfx-arrow-hit', { db: -3.0, hold: 0.12, rel: 0.24 }],
  ['sfx-clash', { db: -2.0, hold: 0.08, rel: 0.2 }],
]);
// All 65 audio assets were loudness-normalized offline (Round 5 audio_audit_r5: 0 clipping,
// top-level BGMs -19.3..-18.9 dB mean, SFX -21.5..-19.4 dB mean). Map kept empty unless future un-normalized assets land.
const URL_TRIM = new Map();
// Minimum ms between repeated plays of the same SFX to avoid flanging/stacking during 4× battles.
const COOLDOWN_MS = { 'sfx-clash': 48, 'sfx-step': 52, 'sfx-volley-land': 42, 'sfx-duel-ride': 60 };
const MAX_VOICES = 12;
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch {} return null; };

export class Audio {
  constructor(files, music = {}) {
    this.files = files; this.music = music; this.ctx = null; this.bgm = null; this.bgmKey = null;
    this.muted = store('hd2d-muted') === '1'; this.cache = {}; this.bufs = new Map();
    this.sets = SETS.filter(([, , re]) => (music['bgm-strategy'] || []).some((u) => re.test(u))).map(([id, key]) => ({ id, get label() { return t(key); } }));
    this.set = this.sets.find((t) => t.id === store('hd2d-music'))?.id ?? this.sets[0]?.id;
    this.volume = Math.min(1, Math.max(0, Number(store('hd2d-music-volume') ?? 1)));
    this.sfxVolume = Math.min(1, Math.max(0, Number(store('hd2d-sfx-volume') ?? 1)));
    this.activeVoices = 0;
    this.lastPlayed = new Map();
    this.sceneGen = 0;
    this.noiseBuf = null;
    // Loop points per file from tools/bgm_loops.py: the songs fade out and the NSF renders stop mid-phrase.
    // Never let this metadata hold the music back: a track that is ready before it plays whole-file looped.
    this.loopData = null;
    this.loops = fetch('assets/audio/loops.json').then((r) => r.json()).catch(() => ({})).then((d) => (this.loopData = d));
  }

  // The context is made as soon as music is asked for: it runs at once where autoplay is allowed (desktop),
  // else it waits suspended (and the music with it) until the first gesture calls unlock.
  ensureCtx() {
    if (this.ctx) return;
    this.ctx = new AudioContext();
    // Protective bus limiter so stacked clashes and hot music masters never clip past 0 dBFS.
    if (typeof this.ctx.createDynamicsCompressor === 'function') {
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -4;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.12;
      this.limiter.connect(this.ctx.destination);
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.62;
    this.master.connect(this.limiter || this.ctx.destination);
    this.duckGain = this.ctx.createGain();
    this.duckGain.gain.value = 1;
    this.duckGain.connect(this.master);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.9 * level(this.volume);
    this.musicGain.connect(this.duckGain);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = level(this.sfxVolume);
    this.sfxGain.connect(this.master); // every sound effect, under its own slider
    // Reusable 2 s white-noise buffer for synth fallbacks (avoids allocating a new buffer per burst).
    if (typeof this.ctx.createBuffer === 'function' && this.ctx.sampleRate) {
      const len = this.ctx.sampleRate * 2;
      const nb = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const nd = nb.getChannelData(0);
      for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;
      this.noiseBuf = nb;
    }
  }

  // Start the context again when it is not running, whatever the browser calls why: 'suspended' (autoplay, the page hidden),
  // or iOS Safari's 'interrupted', where a page back from the background stays until it is resumed from a touch; a check for
  // 'suspended' alone left it silent until the game was restarted (我还在线@bilibili, 2026-11-16).
  wake() { if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {}); }

  unlock() {
    this.ensureCtx();
    this.wake();
    if (this.bgmKey && !this.bgm) { const k = this.bgmKey; this.bgmKey = null; this.playBgm(k); }
  }

  // 声音 开／关 is the player's and outlives a reload (读取记录 reloads the page), as the volume and the music set do. keep: false
  // (?mute, for tools and tests) silences this page only.
  setMuted(m, { keep = true } = {}) {
    this.muted = m;
    if (keep) store('hd2d-muted', m ? '1' : '0');
    if (!this.master) return;
    const t0 = this.ctx.currentTime;
    const target = m ? 0 : 0.62;
    if (!keep) {
      this.master.gain.cancelScheduledValues?.(t0);
      this.master.gain.value = target;
    } else {
      this.master.gain.cancelScheduledValues?.(t0);
      this.master.gain.setTargetAtTime(target, t0, 0.015);
    }
  }
  setVolume(v) { this.volume = v; store('hd2d-music-volume', String(v)); if (this.musicGain) this.musicGain.gain.setTargetAtTime(0.9 * level(v), this.ctx.currentTime, 0.03); }
  setSfxVolume(v) { this.sfxVolume = v; store('hd2d-sfx-volume', String(v)); if (this.sfxGain) this.sfxGain.gain.setTargetAtTime(level(v), this.ctx.currentTime, 0.03); }
  setMusicSet(id) {
    this.set = id; store('hd2d-music', id);
    if (this.bgmKey) { const k = this.bgmKey; this.stopBgm(); this.playBgm(k); }  // versions differ in form: start over
  }

  duckMusic(db = -3.0, hold = 0.12, rel = 0.24) {
    if (!this.duckGain || !this.ctx || this.muted) return;
    const g = this.duckGain.gain, now = this.ctx.currentTime;
    const lin = 10 ** (db / 20);
    g.cancelScheduledValues?.(now);
    g.setValueAtTime(Math.max(0.05, g.value), now);
    g.linearRampToValueAtTime(lin, now + 0.012);
    g.setValueAtTime(lin, now + 0.012 + hold);
    g.exponentialRampToValueAtTime(1, now + 0.012 + hold + rel);
  }

  url(key) {
    const re = SETS.find(([id]) => id === this.set)?.[2];
    return (re && (this.music[key] || []).find((u) => re.test(u))) || this.files[key];
  }

  playBgm(key) {
    if (this.bgmKey === key && this.bgm) return;
    this.sceneGen++;
    this.stopCue(); this.stopBgm(); this.bgmKey = key;
    const url = this.url(key);
    if (url) {
      this.ensureCtx();
      this.wake();
      const bgm = this.bgm = { key, url };
      // The chosen version first, then any other that exists. If none loads, the slot is left empty with the
      // key kept, so the next gesture (unlock) or the next playBgm of this key tries again.
      const tries = [url, ...(this.music[key] || []).filter((u) => u !== url)];
      const load = (n) => this.loopBuffer(tries[n]).then((buf) => ({ buf, url: tries[n] })).catch((e) => {
        console.warn(`BGM ${tries[n]}: ${e?.message || e}`);
        if (this.bgm === bgm && n + 1 < tries.length) return load(n + 1);
        throw e;
      });
      load(0).then(({ buf, url: chosenUrl }) => {
        if (this.bgm !== bgm) return;
        bgm.buf = buf; bgm.url = chosenUrl;
        this.startBgm(bgm, 0);
      }).catch(() => { if (this.bgm === bgm) this.bgm = null; });
      return;
    }
    const th = THEMES[key]; if (!th || !this.ctx) return;
    let i = 0, nextTime = this.ctx.currentTime + 0.05;
    const lookahead = 0.12;
    const schedule = () => {
      while (nextTime < this.ctx.currentTime + lookahead) {
        const offset = Math.max(0, nextTime - this.ctx.currentTime);
        const deg = th.pattern[i % th.pattern.length]; i++;
        const midi = th.root + 12 * Math.floor(deg / 5) + PENTA[deg % 5];
        this.tone(midi, th.tempo * 0.9, th.wave, 0.065, offset);
        if (i % 4 === 1) this.tone(th.root - 12, th.tempo * 3.5, 'triangle', 0.08, offset);
        nextTime += th.tempo;
      }
    };
    schedule();
    this.bgm = { timer: setInterval(schedule, 30) };
  }

  // Intro, body and the blend that closes the loop, laid out once so the source loops sample-exact:
  // x[0:B] then x[B:B+X] fading out over x[A:A+X] fading in ('head' loops keep the opening at full level
  // with peak limiting across the overlap to prevent clipping), looping [A+X, B+X]. Files without loop points
  // loop whole, as before. A few decoded tracks are kept.
  async loopBuffer(url) {
    if (this.bufs.has(url)) { const b = this.bufs.get(url); this.bufs.delete(url); this.bufs.set(url, b); return b; }
    const data = await fetch(url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); });
    const loops = this.loopData ?? (await Promise.race([this.loops, new Promise((r) => setTimeout(r, LOOPS_WAIT))])) ?? null;
    const x = await this.ctx.decodeAudioData(data), sr = x.sampleRate, L = loops?.[url];
    let out = { buf: x, start: 0, end: x.duration };
    if (L) {
      const A = Math.round(L.start * sr), B = Math.round(L.end * sr), X = Math.round(L.xfade * sr);
      if (B + X <= x.length && A + X <= B) {
        const y = this.ctx.createBuffer(x.numberOfChannels, B + X, sr);
        let peak = 0;
        for (let c = 0; c < x.numberOfChannels; c++) {
          const src = x.getChannelData(c), dst = y.getChannelData(c);
          dst.set(src.subarray(0, B));
          for (let i = 0; i < X; i++) {
            const p = (i / X) * Math.PI / 2;
            const v = src[B + i] * Math.cos(p) + src[A + i] * (L.head ? 1 : Math.sin(p));
            dst[B + i] = v;
            const av = Math.abs(v); if (av > peak) peak = av;
          }
        }
        // Softly normalize only the overlap region if 'head' summing pushed it past -0.45 dBFS (~0.95).
        if (peak > 0.95) {
          const k = 0.95 / peak;
          for (let c = 0; c < x.numberOfChannels; c++) {
            const dst = y.getChannelData(c);
            for (let i = 0; i < X; i++) dst[B + i] *= k;
          }
        }
        out = { buf: y, start: (A + X) / sr, end: (B + X) / sr };
      }
    }
    if (loops) this.bufs.set(url, out);  // built without loop points: not kept, so a later play picks them up
    while (this.bufs.size > 3) this.bufs.delete(this.bufs.keys().next().value);
    return out;
  }

  startBgm(bgm, at) {
    const { buf, start, end } = bgm.buf, src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
    const trim = URL_TRIM.get(bgm.url) ?? 1;
    const now = this.ctx.currentTime;
    const fadeIn = bgm.key === 'bgm-title' ? 0.008 : 0.16;
    src.buffer = buf; src.loop = true; src.loopStart = start; src.loopEnd = end;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(trim, now + fadeIn);
    src.connect(gain).connect(this.musicGain); src.start(0, Math.min(at, end - 0.01));
    Object.assign(bgm, { src, gain, t0: now, offset: at, trim });
  }

  // Seconds into the track (folded into the loop), or null while it is not sounding yet.
  bgmTime() {
    const b = this.bgm; if (!b?.src) return null;
    const p = b.offset + this.ctx.currentTime - b.t0, { start, end } = b.buf;
    return p < end ? p : start + ((p - start) % (end - start));
  }
  bgmPlaying() { return this.ctx?.state === 'running' && this.bgmTime() != null; }
  // What the music is doing now: 'blocked' (no running context yet: autoplay refused until a gesture),
  // 'loading' (fetching or decoding), 'playing', or 'none' (no file, or every candidate failed to load).
  bgmState() {
    if (this.ctx?.state !== 'running') return 'blocked';
    const b = this.bgm;
    if (!b) return 'none';
    return b.timer || b.src ? 'playing' : 'loading';
  }

  stopBgm(fade = 0.25) {
    const b = this.bgm;
    if (b?.timer) clearInterval(b.timer);
    if (b?.src) {
      // Smoothly ramp from current gain value (never jump back up to 1 mid-fade-in).
      const t0 = this.ctx.currentTime, g = b.gain.gain;
      if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t0);
      else { g.cancelScheduledValues?.(t0); g.setValueAtTime(Math.max(0.0001, g.value), t0); }
      g.exponentialRampToValueAtTime(0.0001, t0 + fade);
      try { b.src.stop(t0 + fade + 0.02); } catch {}
    }
    this.bgm = null; this.bgmKey = null;
  }

  // A command's or an event's phrase (the original's $04D6 cues and the 计略 phrases, research/music-cues-evidence.md
  // §5): the theme stops, the phrase plays once, then the theme starts again from its first bar, as the original
  // starts its streams over after every cue rather than resuming (playtest of 2026-10-30, T13). The phrase is the
  // music set's own, else another set's. Returns false, leaving the theme alone, when there is no phrase file.
  // resume: false stops the theme for good, as a result phrase does ($E57F, then the phrase; the next scene starts its own).
  cue(key, { resume = true } = {}) {
    const url = this.url(key) || this.music[key]?.[0];
    if (!url) return false;
    this.ensureCtx();
    const theme = resume ? this.cueing?.theme ?? this.bgmKey : null;
    this.stopCue(); this.stopBgm(0.06);
    const cue = this.cueing = { theme };
    (this.cache[url] ||= fetch(url).then((r) => r.arrayBuffer()).then((b) => this.ctx.decodeAudioData(b))).then((buf) => {
      if (this.cueing !== cue) return;
      const now = this.ctx.currentTime;
      const s = cue.src = this.ctx.createBufferSource(), g = this.ctx.createGain();
      s.buffer = buf;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(1, now + 0.006);
      s.connect(g).connect(this.musicGain);
      s.onended = () => this.cueEnded(cue); s.start();
    }).catch(() => this.cueEnded(cue));
    return true;
  }
  cueEnded(cue) { if (this.cueing !== cue) return; this.cueing = null; if (cue.theme && !this.bgmKey) this.playBgm(cue.theme); }
  stopCue() { const c = this.cueing; this.cueing = null; if (c?.src) { c.src.onended = null; try { c.src.stop(); } catch {} } }

  sfx(key, { pan = 0 } = {}) {
    if (!this.ctx) return;
    const nowMs = performance.now();
    const cd = COOLDOWN_MS[key];
    if (cd && nowMs - (this.lastPlayed.get(key) ?? -Infinity) < cd) return;
    if (this.activeVoices >= MAX_VOICES) return;
    this.lastPlayed.set(key, nowMs);
    const dk = DUCK_SFX.get(key);
    if (dk) this.duckMusic(dk.db, dk.hold, dk.rel);
    const url = this.files[key];
    if (url) {
      const gen = this.sceneGen;
      this.preload(key).then((b) => {
        if (!b || gen !== this.sceneGen || this.activeVoices >= MAX_VOICES) return;
        const s = this.ctx.createBufferSource(); s.buffer = b;
        this.activeVoices++;
        s.onended = () => { this.activeVoices = Math.max(0, this.activeVoices - 1); };
        const trim = URL_TRIM.get(url) ?? 1;
        let node = s;
        if (VARIED.has(key) || trim !== 1) {
          const gv = this.ctx.createGain();
          const randDb = VARIED.has(key) ? 10 ** ((Math.random() * 3 - 1.5) / 20) : 1;
          gv.gain.value = trim * randDb;
          if (VARIED.has(key)) {
            s.playbackRate.value = 0.97 + Math.random() * 0.06;
            if (typeof this.ctx.createBiquadFilter === 'function' && (key === 'sfx-clash' || key === 'sfx-step')) {
              const flt = this.ctx.createBiquadFilter();
              flt.type = 'lowpass';
              flt.frequency.value = 4200 + Math.random() * 2400;
              node.connect(flt); node = flt;
            }
          }
          node.connect(gv); node = gv;
        }
        if (pan && typeof this.ctx.createStereoPanner === 'function') {
          const p = this.ctx.createStereoPanner();
          p.pan.value = Math.max(-0.85, Math.min(0.85, pan));
          node.connect(p); node = p;
        }
        node.connect(this.sfxGain);
        s.start();
      }).catch(() => {});
      return;
    }
    // sfx-select is the original's sound 90, which the ROM plays only for the 白兵 archers' volley (and, as sfx-arrow, the
    // title arrow): menu and map clicks are silent, as in the original (feedback F05, 2026-11-02: the 呲呲 on every click).
    const S = {
      'sfx-select': () => this.tone(84, 0.06, 'square', 0.075, 0, pan),
      'sfx-step': () => this.noise(0.05, 900, 0.12, 0, pan),
      'sfx-clash': () => { this.noise(0.25, 2500, 0.24, 0, pan); this.tone(40, 0.2, 'sawtooth', 0.09, 0, pan); },
      'sfx-horn': () => { this.tone(50, 0.6, 'sawtooth', 0.075, 0, pan); this.tone(57, 0.6, 'sawtooth', 0.045, 0, pan); },
      'sfx-victory': () => [0, 4, 7, 12].forEach((d, i) => this.tone(72 + d, 0.3, 'square', 0.075, i * 0.14, pan)),
      'sfx-cancel': () => this.tone(60, 0.08, 'square', 0.06, 0, pan),
      // 升级 with no phrase file: a rising major arpeggio that rings out on the octave.
      'sfx-levelup': () => [[69, 0], [73, 0.11], [76, 0.22], [81, 0.33], [85, 0.52]].forEach(([m, o]) => this.tone(m, m === 85 ? 0.9 : 0.22, 'triangle', 0.09, o, pan)),
      'sfx-income': () => [[67, 0], [72, 0.16], [76, 0.32], [79, 0.48], [84, 0.70]].forEach(([m, o]) => this.tone(m, m === 84 ? 0.7 : 0.18, 'triangle', 0.09, o, pan)),
      // The title arrow: a falling whoosh like the original's slot 30, then the thud of the head in stone.
      'sfx-arrow': () => { this.sweep(2600, 420, 0.45, 'square', 0.05, 0, pan); this.noise(0.4, 3000, 0.06, 0, pan); },
      'sfx-arrow-hit': () => { this.sweep(140, 42, 0.3, 'sine', 0.38, 0, pan); this.noise(0.09, 1800, 0.28, 0, pan); },
      // 白兵 and 单挑 sounds with no original file (a build without it, --generated-music): rough stand-ins for the original's
      // 93 (arrows land), 96 (a gallop's hoofbeat), 97 (a swing), 98×3 (牵制's clash, the 秘技 chime), 104 (舍身's strike), 105 (攻击's slash).
      'sfx-volley-land': () => this.noise(0.06, 1300, 0.16, 0, pan),
      'sfx-duel-ride': () => { this.noise(0.04, 500, 0.16, 0, pan); this.noise(0.04, 420, 0.12, 0.09, pan); },
      'sfx-duel-swing': () => { this.sweep(1800, 520, 0.18, 'square', 0.03, 0, pan); this.noise(0.14, 2600, 0.08, 0, pan); },
      'sfx-chime': () => { this.tone(88, 0.12, 'square', 0.05, 0, pan); this.tone(95, 0.1, 'square', 0.03, 0, pan); this.noise(0.08, 4000, 0.1, 0, pan); },
      'sfx-duel-desperate': () => { this.noise(0.35, 1800, 0.25, 0, pan); this.sweep(300, 60, 0.3, 'sawtooth', 0.09, 0, pan); },
      'sfx-duel-blow': () => { this.noise(0.22, 3000, 0.22, 0, pan); this.tone(45, 0.15, 'sawtooth', 0.08, 0, pan); },
      'sfx-blast': () => { this.noise(0.45, 700, 0.3, 0, pan); this.sweep(180, 38, 0.4, 'sawtooth', 0.12, 0, pan); },
    };
    S[key]?.();
  }

  // A decoded effect started at a time on the context's clock, for a sound a picture must land on (the boot splash's
  // chime, src/bootsplash.js); returns the source so a skip can stop it before it is heard.
  sfxAt(buf, when) {
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.connect(this.sfxGain); s.start(Math.max(when, this.ctx.currentTime));
    return s;
  }

  // Decoded buffers so rapid repeats (clash, steps) overlap instead of restarting one element; also
  // fetched ahead of a cue that must land on time (the title arrow).
  preload(key) {
    const url = this.files[key];
    if (!this.ctx || !url) return Promise.resolve(null);
    return this.cache[key] ||= fetch(url).then((r) => r.arrayBuffer()).then((b) => this.ctx.decodeAudioData(b));
  }

  // Click-free 5 ms attack ramp and optional offset/pan scheduling on ctx.currentTime.
  toSfxBus(node, pan = 0) {
    if (pan && typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-0.85, Math.min(0.85, pan));
      node.connect(p); node = p;
    }
    node.connect(this.sfxGain);
  }
  sweep(f0, f1, dur, wave, vol, offset = 0, pan = 0) {
    const t0 = this.ctx.currentTime + offset, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = wave; o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.005, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = o;
    if ((wave === 'square' || wave === 'sawtooth') && typeof this.ctx.createBiquadFilter === 'function') {
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2600;
      o.connect(f); node = f;
    }
    node.connect(g); this.toSfxBus(g, pan); o.start(t0); o.stop(t0 + dur + 0.01);
  }

  tone(midi, dur, wave, vol, offset = 0, pan = 0) {
    const t0 = this.ctx.currentTime + offset, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = wave; o.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.005, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = o;
    if ((wave === 'square' || wave === 'sawtooth') && typeof this.ctx.createBiquadFilter === 'function') {
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2600;
      o.connect(f); node = f;
    }
    node.connect(g); this.toSfxBus(g, pan); o.start(t0); o.stop(t0 + dur + 0.01);
  }

  noise(dur, freq, vol, offset = 0, pan = 0) {
    const t0 = this.ctx.currentTime + offset;
    let b = this.noiseBuf;
    if (!b) {
      const n = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
      b = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
      const d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = b; f.type = 'bandpass'; f.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.004, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const maxStart = Math.max(0, b.duration - dur);
    s.connect(f).connect(g); this.toSfxBus(g, pan); s.start(t0, Math.random() * maxStart, dur + 0.01);
  }
}
