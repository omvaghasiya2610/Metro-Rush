/**
 * Procedural Web Audio API sound & dynamic music synthesizer.
 * Features separate Music/SFX channels, per-channel mutes, smooth transitions,
 * duplicate-sound rate guards, scene lifecycle ducking/silencing, and zero external files.
 */
export class AudioManager {
  constructor() {
    /** @type {AudioContext | null} */
    this.ctx = null;
    this.muted = false;
    this.musicMuted = false;
    this.sfxMuted = false;
    this.musicVolume = 0.65;
    this.sfxVolume = 0.85;

    this.sceneState = 'MENU';
    this.coinCombo = 0;
    this.lastCoinTime = 0;
    this._lastEventMs = new Map();

    /** @type {AudioBuffer | null} */
    this._noiseBuffer = null;
    this._ambientSource = null;
    this._ambientFilter = null;
    this._ambientGain = null;
    this._ambientKey = '';

    this._sfxGain = null;
    this._musicGain = null;
    this._musicFilter = null;
    this._musicTimer = null;
    this._musicStep = 0;
    this._nextNoteTime = 0;
  }

  _ensureBuses() {
    if (!this.ctx) return;
    if (!this._sfxGain) {
      this._sfxGain = this.ctx.createGain();
      this._sfxGain.gain.setValueAtTime(this._effectiveSfxGain(), this.ctx.currentTime);
      this._sfxGain.connect(this.ctx.destination);
    }
    if (!this._musicGain) {
      this._musicFilter = this.ctx.createBiquadFilter();
      this._musicFilter.type = 'lowpass';
      this._musicFilter.frequency.setValueAtTime(this._targetMusicCutoff(), this.ctx.currentTime);
      this._musicGain = this.ctx.createGain();
      this._musicGain.gain.setValueAtTime(this._effectiveMusicGain(), this.ctx.currentTime);
      this._musicFilter.connect(this._musicGain);
      this._musicGain.connect(this.ctx.destination);
    }
  }

  _effectiveSfxGain() {
    return this.muted || this.sfxMuted ? 0 : Math.max(0, Math.min(1, this.sfxVolume));
  }

  _effectiveMusicGain() {
    if (this.muted || this.musicMuted) return 0;
    const base = Math.max(0, Math.min(1, this.musicVolume)) * 0.22;
    if (this.sceneState === 'HIDDEN' || this.sceneState === 'CRASHING') return 0;
    if (this.sceneState === 'PAUSED' || this.sceneState === 'GAME_OVER') return base * 0.25;
    if (this.sceneState === 'MENU' || this.sceneState === 'SHOWCASE') return base * 0.48;
    return base;
  }

  _targetMusicCutoff() {
    if (this.sceneState === 'PLAYING') return 2600;
    if (this.sceneState === 'PAUSED' || this.sceneState === 'GAME_OVER') return 460;
    return 780;
  }

  /** Lazily initializes or resumes the AudioContext on first user gesture. */
  unlock() {
    if (!this.ctx) {
      const AudioCtx =
        typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    this._ensureBuses();
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this._syncMusicLoop();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this._applyChannelGains(0.08);
    if (this.muted) {
      this.stopAmbient();
      this._stopMusicLoop();
    } else {
      this._syncMusicLoop();
    }
  }

  isMuted() {
    return this.muted;
  }

  setMusicMuted(muted) {
    this.musicMuted = Boolean(muted);
    this._applyChannelGains(0.1);
    if (this.musicMuted) {
      this._stopMusicLoop();
    } else {
      this._syncMusicLoop();
    }
  }

  setSfxMuted(muted) {
    this.sfxMuted = Boolean(muted);
    this._applyChannelGains(0.08);
    if (this.sfxMuted) this.stopAmbient();
  }

  setMusicVolume(vol) {
    const v = Number(vol);
    this.musicVolume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.65;
    this._applyChannelGains(0.08);
  }

  setSfxVolume(vol) {
    const v = Number(vol);
    this.sfxVolume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.85;
    this._applyChannelGains(0.08);
  }

  _applyChannelGains(tau = 0.08) {
    if (!this.ctx) return;
    this._ensureBuses();
    const now = this.ctx.currentTime;
    this._sfxGain?.gain?.setTargetAtTime(this._effectiveSfxGain(), now, tau);
    this._musicGain?.gain?.setTargetAtTime(this._effectiveMusicGain(), now, tau);
    this._musicFilter?.frequency?.setTargetAtTime(this._targetMusicCutoff(), now, Math.max(tau, 0.14));
  }

  /**
   * Transitions music & ambient cleanly across game scenes (`MENU`, `SHOWCASE`, `PLAYING`, `PAUSED`, `CRASHING`, `GAME_OVER`, `HIDDEN`).
   */
  setSceneState(sceneState) {
    const next = String(sceneState || 'MENU').toUpperCase();
    if (this.sceneState === next) return;
    this.sceneState = next;
    if (next !== 'PLAYING') {
      this.stopAmbient();
    }
    this._applyChannelGains(0.16);
    if (next === 'HIDDEN' || next === 'CRASHING') {
      this._stopMusicLoop();
    } else {
      this._syncMusicLoop();
    }
  }

  _syncMusicLoop() {
    if (
      !this.ctx ||
      this.ctx.state !== 'running' ||
      this.muted ||
      this.musicMuted ||
      this.musicVolume <= 0 ||
      this.sceneState === 'HIDDEN' ||
      this.sceneState === 'CRASHING'
    ) {
      return;
    }
    if (this._musicTimer !== null) return;
    this._ensureBuses();
    this._nextNoteTime = this.ctx.currentTime + 0.05;
    this._musicTimer = setInterval(() => this._scheduleMusicTick(), 100);
    this._musicTimer?.unref?.();
  }

  _stopMusicLoop() {
    if (this._musicTimer !== null) {
      clearInterval(this._musicTimer);
      this._musicTimer = null;
    }
  }

  _scheduleMusicTick() {
    if (!this.ctx || this.ctx.state !== 'running' || !this._musicFilter) return;
    const stepSec = this.sceneState === 'PLAYING' ? 0.175 : 0.23;
    const lookahead = this.ctx.currentTime + 0.25;

    // Original minor-pentatonic bass + pulse groove
    const bassPattern = [110, 110, 130.81, 146.83, 164.81, 146.83, 130.81, 98];
    const leadPattern = [440, 0, 523.25, 0, 659.25, 587.33, 523.25, 392];

    while (this._nextNoteTime < lookahead) {
      const idx = this._musicStep % bassPattern.length;
      const t = this._nextNoteTime;

      const bassOsc = this.ctx.createOscillator();
      const bassGain = this.ctx.createGain();
      bassOsc.type = 'sawtooth';
      bassOsc.frequency.setValueAtTime(bassPattern[idx], t);
      bassGain.gain.setValueAtTime(0.001, t);
      bassGain.gain.linearRampToValueAtTime(0.24, t + 0.015);
      bassGain.gain.exponentialRampToValueAtTime(0.001, t + stepSec * 0.88);
      bassOsc.connect(bassGain);
      bassGain.connect(this._musicFilter);
      bassOsc.start(t);
      bassOsc.stop(t + stepSec * 0.92);

      const leadFreq = leadPattern[idx];
      if (leadFreq > 0 && (this.sceneState === 'PLAYING' || idx % 2 === 0)) {
        const leadOsc = this.ctx.createOscillator();
        const leadGain = this.ctx.createGain();
        leadOsc.type = 'triangle';
        leadOsc.frequency.setValueAtTime(leadFreq, t);
        leadGain.gain.setValueAtTime(0.001, t);
        leadGain.gain.linearRampToValueAtTime(0.11, t + 0.02);
        leadGain.gain.exponentialRampToValueAtTime(0.001, t + stepSec * 0.82);
        leadOsc.connect(leadGain);
        leadGain.connect(this._musicFilter);
        leadOsc.start(t);
        leadOsc.stop(t + stepSec * 0.86);
      }

      this._musicStep += 1;
      this._nextNoteTime += stepSec;
    }
  }

  /**
   * Checks SFX eligibility and prevents duplicate triggers within `cooldownMs`.
   */
  _canPlay(eventKey = null, cooldownMs = 0) {
    if (this.muted || this.sfxMuted || this.sfxVolume <= 0) return false;
    if (eventKey && cooldownMs > 0) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const prev = this._lastEventMs.get(eventKey) ?? -Infinity;
      if (nowMs - prev < cooldownMs) return false;
      this._lastEventMs.set(eventKey, nowMs);
    }
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return false;
    this._ensureBuses();
    return Boolean(this._sfxGain);
  }

  _dest() {
    return this._sfxGain || this.ctx.destination;
  }

  playFootstep(surface = 'track') {
    if (this.sceneState !== 'PLAYING') return;
    if (!this._canPlay('footstep', 95)) return;
    const now = this.ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12;
    if (surface === 'roof') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(215 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(88, now + 0.055);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain);
      gain.connect(this._dest());
      osc.start(now);
      osc.stop(now + 0.065);
    } else {
      this._playNoiseBurst(0.045, 0.055, 420 * jitter);
    }
  }

  playLaneSwitch() {
    if (!this._canPlay('lane', 45)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(540, now + 0.085);

    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.095);
  }

  playJump(isSuper = false) {
    if (!this._canPlay('jump', 60)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isSuper ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(isSuper ? 260 : 210, now);
    osc.frequency.exponentialRampToValueAtTime(isSuper ? 880 : 620, now + (isSuper ? 0.22 : 0.14));

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isSuper ? 0.24 : 0.16));

    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + (isSuper ? 0.25 : 0.17));
  }

  playRoll(isSlam = false) {
    if (!this._canPlay('roll', 60)) return;
    const now = this.ctx.currentTime;
    this._playNoiseBurst(0.12, isSlam ? 0.09 : 0.06, isSlam ? 1100 : 850);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(isSlam ? 380 : 250, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);

    gain.gain.setValueAtTime(isSlam ? 0.13 : 0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playCoin() {
    if (!this._canPlay('coin', 32)) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCoinTime < 0.42) {
      this.coinCombo = Math.min(this.coinCombo + 1, 14);
    } else {
      this.coinCombo = 0;
    }
    this.lastCoinTime = now;

    const semitones = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31, 33];
    const baseFreq = 784 * Math.pow(2, semitones[this.coinCombo] / 12);

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc1.frequency.setValueAtTime(baseFreq * 1.25, now + 0.045);
    osc2.frequency.setValueAtTime(baseFreq * 2, now);

    gain.gain.setValueAtTime(0.095, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(this._dest());

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.15);
    osc2.stop(now + 0.15);
  }

  playPowerUp() {
    if (!this._canPlay('powerup', 75)) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(this._dest());
      osc.start(t);
      osc.stop(t + 0.19);
    });
  }

  playHoverboardActivate() {
    if (!this._canPlay('board', 120)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.18);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.23);
  }

  playHoverboardBreak() {
    if (!this._canPlay('boardBreak', 120)) return;
    const now = this.ctx.currentTime;
    this._playNoiseBurst(0.22, 0.22, 1600);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.26);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.29);
  }

  playStumble() {
    if (!this._canPlay('stumble', 140)) return;
    const now = this.ctx.currentTime;
    this._playNoiseBurst(0.14, 0.18, 650);

    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(150, now);
    thud.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    thudGain.gain.setValueAtTime(0.24, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    thud.connect(thudGain);
    thudGain.connect(this._dest());
    thud.start(now);
    thud.stop(now + 0.21);

    const whistle = this.ctx.createOscillator();
    const wGain = this.ctx.createGain();
    whistle.type = 'sine';
    whistle.frequency.setValueAtTime(2200, now + 0.08);
    whistle.frequency.setValueAtTime(2450, now + 0.15);
    whistle.frequency.setValueAtTime(2150, now + 0.22);
    wGain.gain.setValueAtTime(0.001, now);
    wGain.gain.linearRampToValueAtTime(0.06, now + 0.09);
    wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    whistle.connect(wGain);
    wGain.connect(this._dest());
    whistle.start(now + 0.08);
    whistle.stop(now + 0.36);
  }

  playCrash() {
    if (!this._canPlay('crash', 180)) return;
    const now = this.ctx.currentTime;
    this._playNoiseBurst(0.35, 0.28, 900);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.42);

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.45);
  }

  playClick() {
    if (!this._canPlay('click', 40)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(580, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.055);
  }

  playMenuNav() {
    if (!this._canPlay('menuNav', 45)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.055);
    gain.gain.setValueAtTime(0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.065);
  }

  playError() {
    if (!this._canPlay('error', 90)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playKey() {
    if (!this._canPlay('key', 60)) return;
    const now = this.ctx.currentTime;
    [880, 1174.66, 1567.98].forEach((freq, idx) => {
      const t = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      osc.connect(gain);
      gain.connect(this._dest());
      osc.start(t);
      osc.stop(t + 0.21);
    });
  }

  playAchievement() {
    if (!this._canPlay('achievement', 240)) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 987.77, 1318.51].forEach((freq, idx) => {
      const t = now + idx * 0.052;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      osc.connect(gain);
      gain.connect(this._dest());
      osc.start(t);
      osc.stop(t + 0.32);
    });
  }

  playVictory() {
    if (!this._canPlay('victory', 300)) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1174.66, 1567.98].forEach((freq, idx) => {
      const t = now + idx * 0.068;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.13, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(gain);
      gain.connect(this._dest());
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  playReward() {
    if (!this._canPlay('reward', 120)) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((freq, idx) => {
      const t = now + idx * 0.06;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain);
      gain.connect(this._dest());
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  playCloseCall(combo = 1) {
    if (!this._canPlay('closeCall', 85)) return;
    const now = this.ctx.currentTime;
    this._playNoiseBurst(0.09, 0.075, 1800);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const ratio = 1 + Math.min(7, Math.max(0, combo - 1)) * 0.085;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520 * ratio, now);
    osc.frequency.exponentialRampToValueAtTime(1040 * ratio, now + 0.14);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playFocusStart() {
    if (!this._canPlay('focus', 150)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.32);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(gain);
    gain.connect(this._dest());
    osc.start(now);
    osc.stop(now + 0.37);
  }

  _getNoiseBuffer() {
    if (!this.ctx) return null;
    if (this._noiseBuffer && this._noiseBuffer.sampleRate === this.ctx.sampleRate) {
      return this._noiseBuffer;
    }
    const sampleCount = Math.floor(this.ctx.sampleRate * 0.5);
    const buffer = this.ctx.createBuffer(1, sampleCount, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._noiseBuffer = buffer;
    return buffer;
  }

  /**
   * Smoothly modulates subtle ambient wind/rain/subway bed for active weather & time conditions.
   */
  setAmbientEnvironment({ ambientType = 'lowpass', ambientHz = 220, ambientGain = 0.025, active = false } = {}) {
    if (
      !this.ctx ||
      this.ctx.state !== 'running' ||
      this.muted ||
      this.sfxMuted ||
      this.sfxVolume <= 0 ||
      this.sceneState === 'PAUSED' ||
      this.sceneState === 'HIDDEN' ||
      this.sceneState === 'CRASHING' ||
      !active
    ) {
      if (this._ambientGain && this.ctx) {
        this._ambientGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.14);
      }
      this._ambientKey = '';
      return;
    }

    const nextKey = `${ambientType}:${ambientHz}:${ambientGain.toFixed(3)}`;
    if (this._ambientKey === nextKey && this._ambientSource) return;
    this._ambientKey = nextKey;

    if (!this._ambientSource) {
      const buffer = this._getNoiseBuffer();
      if (!buffer) return;
      this._ensureBuses();
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this._dest());
      src.start();
      this._ambientSource = src;
      this._ambientFilter = filter;
      this._ambientGain = gain;
    }

    const now = this.ctx.currentTime;
    this._ambientFilter.type = ambientType;
    this._ambientFilter.frequency.setTargetAtTime(ambientHz, now, 0.35);
    this._ambientGain.gain.setTargetAtTime(ambientGain, now, 0.35);
  }

  stopAmbient() {
    this._ambientKey = '';
    if (this._ambientGain && this.ctx) {
      this._ambientGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
    }
  }

  dispose() {
    this.stopAmbient();
    this._stopMusicLoop();
    if (this._ambientSource) {
      try {
        this._ambientSource.stop();
        this._ambientSource.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this._ambientSource = null;
    }
    for (const node of [this._ambientFilter, this._ambientGain, this._musicFilter, this._musicGain, this._sfxGain]) {
      try {
        node?.disconnect?.();
      } catch {
        // Ignore disconnect error
      }
    }
    this._ambientFilter = null;
    this._ambientGain = null;
    this._musicFilter = null;
    this._musicGain = null;
    this._sfxGain = null;
  }

  _playNoiseBurst(duration, volume, cutoffHz) {
    const buffer = this._getNoiseBuffer();
    if (!buffer) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoffHz;
    const gain = this.ctx.createGain();
    const now = this.ctx.currentTime;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this._dest());
    src.start(now);
    src.stop(now + duration);
  }
}
