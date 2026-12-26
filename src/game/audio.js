/**
 * Zero-asset procedural Web Audio synthesizer.
 * Unlocked safely on the first user gesture, with instant mute toggle.
 */
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  ready() {
    return !this.muted && this.ctx && this.ctx.state === 'running';
  }

  tone({ freq = 440, endFreq = null, duration = 0.08, type = 'triangle', gain = 0.14, delay = 0 }) {
    if (!this.ready()) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  noise({ duration = 0.08, filterFreq = 1200, gain = 0.12, delay = 0 }) {
    if (!this.ready()) return;
    const now = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(filterFreq, now);
    filt.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filt);
    filt.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
  }

  playKick(power = 0.5) {
    this.tone({ freq: 170 + power * 90, endFreq: 55, duration: 0.09, type: 'triangle', gain: 0.16 });
    this.noise({ duration: 0.05, filterFreq: 900 + power * 700, gain: 0.08 });
  }

  playThunderKick() {
    this.tone({ freq: 420, endFreq: 68, duration: 0.28, type: 'sawtooth', gain: 0.2 });
    this.noise({ duration: 0.18, filterFreq: 1900, gain: 0.16 });
  }

  playWallHit(speed = 8) {
    const k = Math.min(1, speed / 22);
    if (k < 0.12) return;
    this.tone({ freq: 150 + k * 70, endFreq: 85, duration: 0.055, type: 'sine', gain: 0.09 * k });
  }

  playPostPing() {
    this.tone({ freq: 920, endFreq: 640, duration: 0.16, type: 'sine', gain: 0.14 });
    this.tone({ freq: 1380, endFreq: 1020, duration: 0.12, type: 'triangle', gain: 0.07 });
  }

  playShieldBlock() {
    this.tone({ freq: 320, endFreq: 640, duration: 0.14, type: 'triangle', gain: 0.15 });
  }

  playPowerupSpawn() {
    this.tone({ freq: 520, endFreq: 780, duration: 0.14, type: 'sine', gain: 0.09 });
  }

  playPowerupPickup() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.tone({ freq: f, duration: 0.14, type: 'triangle', gain: 0.12, delay: i * 0.055 });
    });
  }

  playTwistStart() {
    this.tone({ freq: 240, endFreq: 560, duration: 0.25, type: 'sawtooth', gain: 0.11 });
    this.tone({ freq: 380, endFreq: 760, duration: 0.28, type: 'triangle', gain: 0.11, delay: 0.16 });
  }

  playGoal() {
    // Punchy arcade stadium goal horn + cheering shimmer
    this.tone({ freq: 196, duration: 0.42, type: 'sawtooth', gain: 0.14 });
    this.tone({ freq: 246.94, duration: 0.42, type: 'sawtooth', gain: 0.12 });
    this.tone({ freq: 293.66, duration: 0.55, type: 'sawtooth', gain: 0.12, delay: 0.2 });
    this.tone({ freq: 392, duration: 0.65, type: 'triangle', gain: 0.13, delay: 0.22 });
    this.noise({ duration: 0.7, filterFreq: 1400, gain: 0.09, delay: 0.08 });
  }

  playGameOver(won = true) {
    const melody = won ? [523.25, 659.25, 783.99, 1046.5] : [392, 349.23, 329.63, 261.63];
    melody.forEach((f, i) => {
      this.tone({ freq: f, duration: 0.24, type: 'triangle', gain: 0.15, delay: i * 0.12 });
    });
  }

  playEmote() {
    this.tone({ freq: 660, endFreq: 880, duration: 0.09, type: 'sine', gain: 0.09 });
  }
}
