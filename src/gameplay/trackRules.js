/**
 * Pure, framework-agnostic gameplay math & validation rules for Metro Rush:
 * - Dynamic difficulty curve & safe speed limits
 * - Chunk obstacle pattern validation (solvability guarantees)
 * - Near-miss combo scoring
 * - Ghost runner split interpolation
 */

export const START_SPEED = 17.5;
export const MAX_SPEED = 37.5;
export const MAX_SAFE_SPEED = 48.0;
export const NEAR_MISS_WINDOW_SEC = 4.0;
export const MAX_NEAR_MISS_COMBO = 8;

/**
 * Computes normalized difficulty and safe speed parameters for the current distance/state.
 * @param {{
 *   distance?: number,
 *   runTime?: number,
 *   runMode?: string,
 *   hasJetpack?: boolean,
 *   hasBoardSpeed?: boolean,
 *   hasSlowdown?: boolean,
 * }} params
 */
export function computeDynamicDifficulty({
  distance = 0,
  runTime = 0,
  runMode = 'classic',
  hasJetpack = false,
  hasBoardSpeed = false,
  hasSlowdown = false,
} = {}) {
  const safeDist = Math.max(0, Number(distance) || 0);
  const safeTime = Math.max(0, Number(runTime) || 0);

  // Combines distance and survival time gently, capped to [0, 1]
  const distFactor = 1 - Math.exp(-safeDist / 920);
  const timeFactor = 1 - Math.exp(-safeTime / 75);
  const level = Math.min(1, Math.max(0, distFactor * 0.78 + timeFactor * 0.22));

  const targetSpeed =
    START_SPEED + (MAX_SPEED - START_SPEED) * (1 - Math.exp(-safeDist / 780));
  const jetpackBoost = hasJetpack ? 1.34 : 1.0;
  const boardBoost = hasBoardSpeed ? 1.22 : 1.0;
  const stumblePenalty = hasSlowdown ? 0.68 : 1.0;

  const speed = Math.min(
    MAX_SAFE_SPEED,
    targetSpeed * jetpackBoost * boardBoost * stumblePenalty
  );

  const movingTrainExtraSpeed = Number((12.5 + level * 4.5).toFixed(2));
  const movingCooldown = level < 0.35 ? 3 : level < 0.72 ? 2 : 1;

  let allowedPatterns;
  if (runMode === 'rooftop') {
    allowedPatterns = [1, 2, 5, 7];
  } else if (level < 0.22) {
    allowedPatterns = [0, 1, 2];
  } else if (level < 0.55) {
    allowedPatterns = [0, 1, 2, 3, 5, 7];
  } else {
    allowedPatterns = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  }

  return {
    level,
    targetSpeed,
    speed,
    movingTrainExtraSpeed,
    movingCooldown,
    allowedPatterns,
  };
}

/**
 * Returns true if an obstacle type at a lane can be cleared vertically or via ramp (without lane switch).
 * Note: 'mysteryGate' flashes locked/open and is treated conservatively as non-free when validating walls.
 */
export function isObstaclePassableInLane(obs) {
  if (!obs) return true;
  if (obs.type === 'lowBarrier' || obs.type === 'highBarrier' || obs.type === 'railGrind') {
    return true;
  }
  if (obs.type === 'stationaryTrain') {
    return Boolean(obs.hasRamp);
  }
  return false;
}

/**
 * Validates that a chunk layout leaves at least one fair, passable path in every depth slice
 * and never blocks all 3 lanes simultaneously with un-clearable walls.
 *
 * @param {Array<{ type: string, lane: number, z: number, hasRamp?: boolean }>} obstacles
 * @param {number} chunkCenterZ
 */
export function validateChunkLayout(obstacles, chunkCenterZ = 0) {
  const depthSlices = [chunkCenterZ + 9.5, chunkCenterZ - 1.5, chunkCenterZ - 12.5];
  for (const sliceZ of depthSlices) {
    let blockedLanes = 0;
    for (const lane of [-1, 0, 1]) {
      const blocking = obstacles.some((o) => {
        if (o.lane !== lane) return false;
        const zWindow = o.type === 'stationaryTrain' || o.type === 'movingTrain' ? 11.5 : 4.2;
        if (Math.abs(o.z - sliceZ) > zWindow) return false;
        return !isObstaclePassableInLane(o);
      });
      if (blocking) blockedLanes += 1;
    }
    if (blockedLanes >= 3) {
      return { valid: false, reason: `all_lanes_blocked_at_${sliceZ}` };
    }
  }
  return { valid: true };
}

/**
 * Computes escalating near-miss combo rewards cleanly.
 */
export function calculateNearMissReward({
  baseBonus = 150,
  combo = 1,
  multiplier = 1,
} = {}) {
  const clampedCombo = Math.max(1, Math.min(MAX_NEAR_MISS_COMBO, Math.floor(combo)));
  const comboMultiplier = 1 + (clampedCombo - 1) * 0.5;
  const scoreBonus = Math.round(baseBonus * Math.max(1, multiplier) * comboMultiplier);
  const focusGain = Math.min(50, 32 + (clampedCombo - 1) * 4);
  return {
    combo: clampedCombo,
    comboMultiplier,
    scoreBonus,
    focusGain,
    windowSec: NEAR_MISS_WINDOW_SEC,
  };
}

/**
 * Computes interpolated ghost position and distance delta relative to the player.
 * @param {number[][] | null} bestFrames Array of [t10, dist10, x100, y100, rolling]
 * @param {number} runTime Current elapsed run time in seconds
 * @param {number} playerDistance Current player run distance in meters
 */
export function computeGhostSplit(bestFrames, runTime, playerDistance) {
  if (!Array.isArray(bestFrames) || bestFrames.length < 2) {
    return { hasGhost: false, ghostDistance: 0, deltaMeters: null, ghostFinished: false };
  }

  const t10 = Math.max(0, runTime * 10);
  const lastIdx = bestFrames.length - 1;
  const finalFrame = bestFrames[lastIdx];

  if (t10 >= finalFrame[0]) {
    const ghostDist = finalFrame[1] * 0.1;
    return {
      hasGhost: true,
      ghostDistance: ghostDist,
      deltaMeters: Number((playerDistance - ghostDist).toFixed(1)),
      ghostX: finalFrame[2] * 0.01,
      ghostY: finalFrame[3] * 0.01,
      rolling: finalFrame[4] === 1,
      withinTrackWindow: false,
      ghostFinished: true,
    };
  }

  let idx = Math.min(lastIdx - 1, Math.max(0, Math.floor(t10)));
  while (idx > 0 && bestFrames[idx][0] > t10) idx--;
  while (idx < lastIdx - 1 && bestFrames[idx + 1][0] < t10) idx++;

  const a = bestFrames[idx];
  const b = bestFrames[idx + 1];
  const span = Math.max(0.001, b[0] - a[0]);
  const alpha = Math.max(0, Math.min(1, (t10 - a[0]) / span));

  const ghostDist = (a[1] + (b[1] - a[1]) * alpha) * 0.1;
  const ghostX = (a[2] + (b[2] - a[2]) * alpha) * 0.01;
  const ghostY = (a[3] + (b[3] - a[3]) * alpha) * 0.01;
  const rolling = alpha < 0.5 ? a[4] === 1 : b[4] === 1;
  const relZ = -(ghostDist - playerDistance);

  return {
    hasGhost: true,
    ghostDistance: ghostDist,
    deltaMeters: Number((playerDistance - ghostDist).toFixed(1)),
    ghostX,
    ghostY,
    rolling,
    withinTrackWindow: relZ <= 10 && relZ >= -115,
    ghostFinished: false,
  };
}
