/**
 * Reusable zero-allocation character animation state machine.
 * Handles Idle, Running (with footstep phase events), Jumping, Sliding, Falling,
 * Hoverboard Tricks, Victory celebration, Reactions (stumble/near-miss/pickup),
 * and Reduce Motion dampening cleanly at 60 FPS.
 */

export const ANIM_STATES = {
  IDLE: 'idle',
  RUNNING: 'running',
  JUMPING: 'jumping',
  SLIDING: 'sliding',
  FALLING: 'falling',
  HOVERBOARD: 'hoverboard',
  HOVERBOARD_TRICK: 'hoverboard_trick',
  VICTORY: 'victory',
  CRASH: 'crash',
};

function damp(cur, target, lambda, dt) {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class CharacterAnimationManager {
  constructor(options = {}) {
    this.reducedMotion = Boolean(options.reducedMotion);
    this.state = ANIM_STATES.IDLE;
    this.runCycle = 0;
    this._prevStepHalf = 0;

    // Timed trick, victory & reaction state
    this.trickTimer = 0;
    this.trickDuration = 0.48;
    this.trickKind = 'kickflip'; // 'kickflip' | 'spin360'

    this.victoryTimer = 0;
    this.victoryPhase = 0;

    this.reactionKind = null; // 'nearMiss' | 'pickup' | 'stumble'
    this.reactionTimer = 0;
    this.reactionDir = 1;

    // Pre-allocated mutable joint pose object for zero per-frame allocations
    this.pose = {
      yOffset: 0,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      bodyYaw: 0,
      rollPivotY: 0.56,
      rollPivotX: 0,
      torsoX: 0,
      torsoY: 0,
      torsoZ: 0,
      headX: 0,
      headY: 0,
      headZ: 0,
      leftLegX: 0,
      leftKneeX: 0,
      rightLegX: 0,
      rightKneeX: 0,
      leftArmX: 0,
      leftArmZ: -0.16,
      leftElbowX: 0.85,
      rightArmX: 0,
      rightArmZ: 0.16,
      rightElbowX: 0.85,
      boardSpinZ: 0,
      boardSpinY: 0,
    };
  }

  setReducedMotion(enabled) {
    this.reducedMotion = Boolean(enabled);
  }

  reset() {
    this.state = ANIM_STATES.IDLE;
    this.runCycle = 0;
    this._prevStepHalf = 0;
    this.trickTimer = 0;
    this.victoryTimer = 0;
    this.victoryPhase = 0;
    this.reactionKind = null;
    this.reactionTimer = 0;
    this.pose.boardSpinZ = 0;
    this.pose.boardSpinY = 0;
  }

  triggerHoverboardTrick(kind = 'kickflip') {
    this.trickKind = kind;
    this.trickDuration = this.reducedMotion ? 0.25 : 0.46;
    this.trickTimer = this.trickDuration;
  }

  triggerVictory(duration = 2.6) {
    this.victoryTimer = Math.max(0.5, Number(duration) || 2.6);
    this.victoryPhase = 0;
  }

  triggerReaction(kind, duration = 0.45, dir = 1) {
    this.reactionKind = kind;
    this.reactionTimer = Math.max(0.15, duration);
    this.reactionDir = dir >= 0 ? 1 : -1;
  }

  /**
   * Resolves active semantic animation state (`idle`, `running`, `jumping`, `sliding`, `falling`, `hoverboard_trick`, `victory`, etc.).
   */
  resolveState(ctx = {}) {
    if (ctx.crashing) return ANIM_STATES.CRASH;
    if (this.victoryTimer > 0 || ctx.victory) return ANIM_STATES.VICTORY;
    if (ctx.rolling || ctx.stayLow) return ANIM_STATES.SLIDING;
    if (ctx.hoverboard && this.trickTimer > 0) return ANIM_STATES.HOVERBOARD_TRICK;
    if (ctx.hoverboard && !ctx.jetpack) return ANIM_STATES.HOVERBOARD;
    if (ctx.isIdle) return ANIM_STATES.IDLE;
    if (!ctx.isGrounded && !ctx.jetpack) {
      return Number(ctx.velocityY) < -3.2 ? ANIM_STATES.FALLING : ANIM_STATES.JUMPING;
    }
    return ANIM_STATES.RUNNING;
  }

  /**
   * Steps state timers, stride footstep triggers, tricks, reactions, and pose interpolation cleanly.
   */
  step(dt, ctx = {}, onFootstep = null) {
    const stepDt = Math.max(0, Math.min(0.08, dt));
    if (this.trickTimer > 0) this.trickTimer = Math.max(0, this.trickTimer - stepDt);
    if (this.victoryTimer > 0) {
      this.victoryTimer = Math.max(0, this.victoryTimer - stepDt);
      this.victoryPhase += stepDt;
    }
    if (this.reactionTimer > 0) {
      this.reactionTimer = Math.max(0, this.reactionTimer - stepDt);
      if (this.reactionTimer <= 0) this.reactionKind = null;
    }

    this.state = this.resolveState(ctx);
    const motionScale = this.reducedMotion ? 0.28 : 1.0;
    const p = this.pose;

    // Reset trick spin smoothly when not doing tricks
    if (this.state !== ANIM_STATES.HOVERBOARD_TRICK) {
      p.boardSpinZ = damp(p.boardSpinZ, 0, 18, stepDt);
      p.boardSpinY = damp(p.boardSpinY, 0, 18, stepDt);
    }

    if (this.state === ANIM_STATES.VICTORY) {
      const vt = this.victoryPhase * (this.reducedMotion ? 3.5 : 8.5);
      const hop = Math.max(0, Math.sin(vt)) * 0.28 * motionScale;
      p.yOffset = hop;
      p.bodyYaw = damp(p.bodyYaw, Math.sin(vt * 0.5) * 0.18 * motionScale, 12, stepDt);
      p.rollPivotY = damp(p.rollPivotY, 0.56, 16, stepDt);
      p.rollPivotX = 0;
      p.torsoX = damp(p.torsoX, -0.06, 14, stepDt);
      p.torsoY = Math.sin(vt * 0.5) * 0.12 * motionScale;
      p.torsoZ = 0;
      p.headX = -0.14 * motionScale;
      p.headY = Math.sin(vt * 0.5) * 0.16;
      p.leftArmX = 2.55 + Math.sin(vt) * 0.28 * motionScale;
      p.leftArmZ = -0.45;
      p.leftElbowX = 0.35;
      p.rightArmX = 2.55 - Math.sin(vt) * 0.28 * motionScale;
      p.rightArmZ = 0.45;
      p.rightElbowX = 0.35;
      p.leftLegX = hop * 0.9;
      p.leftKneeX = -hop * 1.6;
      p.rightLegX = -hop * 0.6;
      p.rightKneeX = -hop * 1.1;
      return this.state;
    }

    if (this.state === ANIM_STATES.HOVERBOARD_TRICK) {
      const frac = 1 - this.trickTimer / Math.max(0.05, this.trickDuration);
      if (this.reducedMotion) {
        p.boardSpinZ = Math.sin(frac * Math.PI) * 0.32;
        p.boardSpinY = 0;
      } else if (this.trickKind === 'spin360') {
        p.boardSpinY = Math.PI * 2 * frac;
        p.boardSpinZ = 0;
      } else {
        p.boardSpinZ = Math.PI * 2 * frac;
        p.boardSpinY = Math.sin(frac * Math.PI) * 0.35;
      }
      p.yOffset = Math.sin(frac * Math.PI) * 0.16 * motionScale;
      p.torsoX = -0.22;
      p.torsoY = 0.18;
      p.headX = 0.08;
      p.headY = -0.42;
      p.leftLegX = 0.42;
      p.leftKneeX = -0.78;
      p.rightLegX = -0.32;
      p.rightKneeX = -0.58;
      p.leftArmX = 0.2;
      p.leftArmZ = -0.95;
      p.leftElbowX = 0.55;
      p.rightArmX = -0.15;
      p.rightArmZ = 0.95;
      p.rightElbowX = 0.55;
      return this.state;
    }

    if (this.state === ANIM_STATES.FALLING) {
      const flail = Math.sin((ctx.runTime || 0) * 14) * 0.22 * motionScale;
      p.yOffset = 0;
      p.torsoX = damp(p.torsoX, 0.16, 14, stepDt);
      p.torsoY = 0;
      p.headX = damp(p.headX, 0.28, 14, stepDt);
      p.leftLegX = damp(p.leftLegX, 0.45 + flail * 0.2, 14, stepDt);
      p.leftKneeX = damp(p.leftKneeX, -0.85, 14, stepDt);
      p.rightLegX = damp(p.rightLegX, 0.18 - flail * 0.2, 14, stepDt);
      p.rightKneeX = damp(p.rightKneeX, -0.95, 14, stepDt);
      p.leftArmX = damp(p.leftArmX, 1.85 + flail, 16, stepDt);
      p.leftArmZ = -0.68;
      p.leftElbowX = 0.45;
      p.rightArmX = damp(p.rightArmX, 1.85 - flail, 16, stepDt);
      p.rightArmZ = 0.68;
      p.rightElbowX = 0.45;
      return this.state;
    }

    // Track footstep crossings during Ground Running
    if (this.state === ANIM_STATES.RUNNING) {
      const speed = Math.max(8, Number(ctx.speed) || 17.5);
      this.runCycle += stepDt * (speed * 0.68);
      const stepHalf = Math.floor(this.runCycle / Math.PI);
      if (stepHalf !== this._prevStepHalf) {
        this._prevStepHalf = stepHalf;
        onFootstep?.(ctx.onTrainRoof ? 'roof' : 'track');
      }
      const swing = Math.sin(this.runCycle) * 0.92;
      const bounce = Math.abs(Math.cos(this.runCycle)) * 0.08 * motionScale;
      p.yOffset = bounce;

      // Blend character reactions (stumble look-back / near-miss dodge lean / powerup pump)
      let reactHeadY = swing * 0.12;
      let reactTorsoZ = 0;
      let reactTorsoX = -0.20;
      if (this.reactionKind === 'stumble') {
        reactHeadY = this.reactionDir * 0.62 * motionScale;
        reactTorsoZ = -this.reactionDir * 0.18 * motionScale;
      } else if (this.reactionKind === 'nearMiss') {
        reactHeadY = this.reactionDir * 0.42 * motionScale;
        reactTorsoZ = this.reactionDir * 0.22 * motionScale;
      } else if (this.reactionKind === 'pickup') {
        reactTorsoX = -0.10;
      }

      p.torsoX = damp(p.torsoX, reactTorsoX, 24, stepDt);
      p.torsoY = damp(p.torsoY, -swing * 0.16, 24, stepDt);
      p.torsoZ = damp(p.torsoZ, reactTorsoZ, 20, stepDt);
      p.headX = damp(p.headX, 0.16, 24, stepDt);
      p.headY = damp(p.headY, reactHeadY, 20, stepDt);
      p.leftLegX = damp(p.leftLegX, swing, 26, stepDt);
      p.leftKneeX = damp(p.leftKneeX, -0.22 - Math.max(0, -swing) * 1.12, 26, stepDt);
      p.rightLegX = damp(p.rightLegX, -swing, 26, stepDt);
      p.rightKneeX = damp(p.rightKneeX, -0.22 - Math.max(0, swing) * 1.12, 26, stepDt);
      p.leftArmX = damp(p.leftArmX, -swing * 0.88, 24, stepDt);
      p.leftArmZ = -0.16;
      p.leftElbowX = 0.92 + Math.max(0, -swing) * 0.45;
      p.rightArmX = damp(p.rightArmX, swing * 0.88, 24, stepDt);
      p.rightArmZ = 0.16;
      p.rightElbowX = 0.92 + Math.max(0, swing) * 0.45;
    }

    return this.state;
  }
}
