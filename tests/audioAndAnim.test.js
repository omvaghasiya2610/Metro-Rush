import test from 'node:test';
import assert from 'node:assert/strict';

import { AudioManager } from '../src/audio.js';
import { ANIM_STATES, CharacterAnimationManager } from '../src/animation/animationManager.js';
import { createDefaultSave, sanitizeSaveData } from '../src/ui/saveStore.js';

function installFakeAudioContext() {
  const created = {
    oscillators: 0,
    buffers: 0,
    ramps: [],
    targets: [],
  };

  function makeGainParam(initial = 1) {
    return {
      value: initial,
      setValueAtTime(v) {
        this.value = v;
      },
      linearRampToValueAtTime(v) {
        this.value = v;
        created.ramps.push(v);
      },
      exponentialRampToValueAtTime(v) {
        this.value = v;
        created.ramps.push(v);
      },
      setTargetAtTime(v) {
        this.value = v;
        created.targets.push(v);
      },
    };
  }

  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.sampleRate = 44100;
      this.currentTime = 1.0;
      this.destination = {};
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    createGain() {
      return {
        gain: makeGainParam(1),
        connect() {},
        disconnect() {},
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: makeGainParam(1000),
        connect() {},
        disconnect() {},
      };
    }
    createOscillator() {
      created.oscillators += 1;
      return {
        type: 'sine',
        frequency: makeGainParam(440),
        connect() {},
        start() {},
        stop() {},
      };
    }
    createBuffer(channels, len) {
      const ch = new Float32Array(len);
      return {
        sampleRate: this.sampleRate,
        getChannelData: () => ch,
      };
    }
    createBufferSource() {
      created.buffers += 1;
      return {
        buffer: null,
        loop: false,
        connect() {},
        start() {},
        stop() {},
        disconnect() {},
      };
    }
  }

  globalThis.window = {
    AudioContext: FakeAudioContext,
  };
  return created;
}

test('AudioManager: separate music/SFX volumes, mute modes, scene transitions, duplicate prevention & full cue coverage', () => {
  const stats = installFakeAudioContext();
  const audio = new AudioManager();

  audio.setMusicVolume(0.4);
  audio.setSfxVolume(0.9);
  audio.unlock();
  assert.equal(audio.musicVolume, 0.4);
  assert.equal(audio.sfxVolume, 0.9);

  // Scene transitions adjust music bus & stop ambient/footsteps outside PLAYING
  audio.setSceneState('MENU');
  assert.ok(audio._musicGain.gain.value > 0 && audio._musicGain.gain.value < 0.08);
  audio.setSceneState('PLAYING');
  const playingMusicGain = audio._musicGain.gain.value;
  assert.ok(playingMusicGain > 0.05);

  // Footsteps only play during PLAYING state + duplicate cooldown blocks spam
  const oscBeforeMenuStep = stats.oscillators;
  audio.setSceneState('PAUSED');
  audio.playFootstep('roof');
  assert.equal(stats.oscillators, oscBeforeMenuStep);

  audio.setSceneState('PLAYING');
  // Manually advance schedule tick cleanly
  audio._scheduleMusicTick();
  assert.ok(stats.oscillators > 0);

  // Duplicate prevention: immediate double playCoin inside < 32ms cooldown fires once!
  const beforeCoinOsc = stats.oscillators;
  audio.playCoin();
  const afterFirstCoin = stats.oscillators;
  assert.equal(afterFirstCoin - beforeCoinOsc, 2);
  audio.playCoin(); // suppressed by 32ms duplicate cooldown!
  assert.equal(stats.oscillators, afterFirstCoin);

  // Separate channel muting: music muted keeps SFX active; sfx muted suppresses clicks while leaving music running
  audio.setMusicMuted(true);
  assert.equal(audio._musicGain.gain.value, 0);
  const preJumpOsc = stats.oscillators;
  audio.playJump(true);
  assert.ok(stats.oscillators > preJumpOsc);

  audio.setSfxMuted(true);
  const preMutedClick = stats.oscillators;
  audio.playClick();
  assert.equal(stats.oscillators, preMutedClick);

  audio.setSfxMuted(false);
  audio.setMusicMuted(false);

  // Exercise remaining required audio methods cleanly without throws
  audio.playRoll(true);
  audio.playLaneSwitch();
  audio.playPowerUp();
  audio.playCloseCall(3);
  audio.playStumble();
  audio.playCrash();
  audio.playAchievement();
  audio.playVictory();
  audio.playMenuNav();
  audio.playError();

  // Hidden / dispose stops background music timer cleanly
  audio.setSceneState('HIDDEN');
  assert.equal(audio._musicTimer, null);
  audio.dispose();
  assert.equal(audio._musicGain, null);
});

test('CharacterAnimationManager: supports all animation states, footstep sync, hoverboard tricks, reactions & reduced motion without allocations', () => {
  const anim = new CharacterAnimationManager();
  const poseRef = anim.pose;

  // 1. Running state + synchronized footstep stride detection
  let footsteps = [];
  for (let i = 0; i < 30; i++) {
    anim.step(0.03, { speed: 20, isGrounded: true, onTrainRoof: i >= 15 }, (surface) => footsteps.push(surface));
  }
  assert.equal(anim.state, ANIM_STATES.RUNNING);
  assert.ok(footsteps.includes('track'));
  assert.ok(footsteps.includes('roof'));
  assert.equal(anim.pose, poseRef, 'Zero pose object reallocations per frame');

  // 2. Jumping vs Falling state distinction (smoothly blends into brace/flail)
  anim.step(0.016, { isGrounded: false, velocityY: 8.5 });
  assert.equal(anim.state, ANIM_STATES.JUMPING);

  for (let i = 0; i < 8; i++) {
    anim.step(0.016, { isGrounded: false, velocityY: -9.5, runTime: 2.0 + i * 0.016 });
  }
  assert.equal(anim.state, ANIM_STATES.FALLING);
  assert.ok(anim.pose.leftArmX > 1.2);

  // 3. Sliding state
  anim.step(0.016, { isGrounded: true, rolling: true });
  assert.equal(anim.state, ANIM_STATES.SLIDING);

  // 4. Hoverboard tricks (full 360/kickflip vs Reduced Motion dampened flip)
  anim.triggerHoverboardTrick('kickflip');
  anim.step(0.2, { hoverboard: true, isGrounded: false, velocityY: 2 });
  assert.equal(anim.state, ANIM_STATES.HOVERBOARD_TRICK);
  const fullSpin = Math.abs(anim.pose.boardSpinZ);
  assert.ok(fullSpin > 1.0);

  anim.setReducedMotion(true);
  anim.triggerHoverboardTrick('kickflip');
  anim.step(0.12, { hoverboard: true, isGrounded: false, velocityY: 2 });
  assert.ok(Math.abs(anim.pose.boardSpinZ) < 0.5, 'Reduced motion suppresses full 360 flip');

  // 5. Character reactions & Victory state
  anim.setReducedMotion(false);
  anim.trickTimer = 0;
  anim.triggerReaction('stumble', 0.5, -1);
  anim.step(0.05, { speed: 18, isGrounded: true });
  assert.ok(anim.pose.headY < -0.1);

  anim.triggerVictory(2.0);
  anim.step(0.1, { victory: true });
  assert.equal(anim.state, ANIM_STATES.VICTORY);
  assert.ok(anim.pose.leftArmX > 2.0);

  // SaveStore clamps independent music & sfx settings safely
  const def = createDefaultSave();
  assert.equal(def.musicVolume, 0.65);
  assert.equal(def.sfxVolume, 0.85);
  const san = sanitizeSaveData({ musicVolume: 2.5, sfxVolume: -1, musicMuted: true, sfxMuted: false });
  assert.equal(san.musicVolume, 1);
  assert.equal(san.sfxVolume, 0);
  assert.equal(san.musicMuted, true);
  assert.equal(san.sfxMuted, false);
});
