// Fully synthesised audio (WebAudio): engine, rain, crowd murmur, traffic hum, crossing beeps, siren, hits.
export class Audio {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private engOsc!: OscillatorNode; private engOsc2!: OscillatorNode; private engGain!: GainNode; private engFilter!: BiquadFilterNode;
  private rainGain!: GainNode; private crowdGain!: GainNode; private trafficGain!: GainNode;
  private sirenOsc!: OscillatorNode; private sirenGain!: GainNode;
  private nextBeep = 0;
  private noise: AudioBuffer | null = null;
  muted = false;
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain(); this.master.gain.value = 0.7; this.master.connect(ctx.destination);
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = noise;
    const noiseSrc = (f: BiquadFilterType, freq: number, q = 1) => {
      const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
      const fl = ctx.createBiquadFilter(); fl.type = f; fl.frequency.value = freq; fl.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      s.connect(fl).connect(g).connect(this.master); s.start();
      return g;
    };
    this.rainGain = noiseSrc('highpass', 2500, 0.5);
    this.crowdGain = noiseSrc('bandpass', 420, 0.8);
    this.trafficGain = noiseSrc('lowpass', 180, 0.7);
    // engine: two detuned saws through a lowpass
    this.engOsc = ctx.createOscillator(); this.engOsc.type = 'sawtooth';
    this.engOsc2 = ctx.createOscillator(); this.engOsc2.type = 'square';
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 600;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.engOsc.connect(this.engFilter); this.engOsc2.connect(this.engFilter); this.engFilter.connect(this.engGain).connect(this.master);
    this.engOsc.start(); this.engOsc2.start();
    // siren
    this.sirenOsc = ctx.createOscillator(); this.sirenOsc.type = 'triangle';
    this.sirenGain = ctx.createGain(); this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain).connect(this.master); this.sirenOsc.start();
  }
  update(o: { engine: number | null; rain: number; crowd: number; traffic: number; siren: number; crossing: 'go' | 'flash' | 'stop' | null; crossingDist: number }) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime, k = 0.15;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, t, 0.1);
    if (o.engine === null) this.engGain.gain.setTargetAtTime(0, t, k);
    else {
      const rpm = 40 + o.engine * 5;
      this.engOsc.frequency.setTargetAtTime(rpm, t, 0.05); this.engOsc2.frequency.setTargetAtTime(rpm * 0.5 + 1.5, t, 0.05);
      this.engFilter.frequency.setTargetAtTime(400 + o.engine * 40, t, 0.1);
      this.engGain.gain.setTargetAtTime(0.09, t, k);
    }
    this.rainGain.gain.setTargetAtTime(o.rain * 0.12, t, 0.5);
    this.crowdGain.gain.setTargetAtTime(Math.min(0.12, o.crowd * 0.004), t, 0.5);
    this.trafficGain.gain.setTargetAtTime(Math.min(0.25, o.traffic * 0.02), t, 0.5);
    this.sirenGain.gain.setTargetAtTime(o.siren * 0.05, t, 0.2);
    if (o.siren > 0) this.sirenOsc.frequency.setValueAtTime(Math.floor(t * 1.6) % 2 ? 960 : 720, t);
    // Hong Kong crossing signal: slow ticks while waiting, rapid ticks while the green man is lit
    if (o.crossing && o.crossingDist < 18 && t > this.nextBeep) {
      const fast = o.crossing !== 'stop';
      this.blip(fast ? 1400 : 900, 0.03, Math.max(0, 0.12 * (1 - o.crossingDist / 18)));
      this.nextBeep = t + (fast ? 0.12 : 0.9);
    }
  }
  blip(freq: number, dur: number, vol: number) {
    const c = this.ctx; if (!c) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'square'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    o.connect(g).connect(this.master); o.start(); o.stop(c.currentTime + dur + 0.02);
  }
  /** short filtered noise burst */
  burst(freq: number, dur: number, vol: number, type: BiquadFilterType = 'lowpass', dist = 0) {
    const c = this.ctx; if (!c || !this.noise) return;
    const v = vol / (1 + dist * dist / 400);
    if (v < 0.003) return;
    const s = c.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = c.createGain(); g.gain.setValueAtTime(v, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    s.connect(f).connect(g).connect(this.master); s.start(); s.stop(c.currentTime + dur + 0.05);
  }
  gunshot(kind: 'pistol' | 'smg' | 'shotgun', dist = 0) {
    if (kind === 'shotgun') { this.burst(1600, 0.45, 0.9, 'lowpass', dist); this.burst(180, 0.5, 0.6, 'lowpass', dist); return; }
    this.burst(kind === 'smg' ? 2600 : 2000, kind === 'smg' ? 0.12 : 0.22, 0.7, 'lowpass', dist);
    this.burst(220, 0.18, 0.4, 'lowpass', dist);
  }
  swing() { this.burst(900, 0.12, 0.12, 'bandpass'); }
  cash() { this.blip(1975, 0.06, 0.1); setTimeout(() => this.blip(2637, 0.12, 0.1), 60); }
  scream(dist = 0) {
    const c = this.ctx; if (!c) return;
    const v = 0.08 / (1 + dist * dist / 300); if (v < 0.004) return;
    const o = c.createOscillator(), g = c.createGain(); o.type = 'sawtooth';
    const f0 = 600 + Math.random() * 500; o.frequency.setValueAtTime(f0, c.currentTime); o.frequency.linearRampToValueAtTime(f0 * 1.4, c.currentTime + 0.15); o.frequency.linearRampToValueAtTime(f0 * 0.8, c.currentTime + 0.5);
    const fl = c.createBiquadFilter(); fl.type = 'bandpass'; fl.frequency.value = 1200; fl.Q.value = 2;
    g.gain.setValueAtTime(v, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.55);
    o.connect(fl).connect(g).connect(this.master); o.start(); o.stop(c.currentTime + 0.6);
  }
  hurt() { this.blip(180, 0.15, 0.25); this.burst(500, 0.15, 0.25, 'bandpass'); }
  click() { this.blip(3000, 0.02, 0.08); }
  hit() { this.blip(110, 0.12, 0.3); this.blip(70, 0.2, 0.25); }
  horn() { this.blip(420, 0.35, 0.12); this.blip(520, 0.35, 0.1); }
  ding() { this.blip(1320, 0.15, 0.15); setTimeout(() => this.blip(1760, 0.25, 0.15), 120); }
}
