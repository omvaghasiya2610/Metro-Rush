import * as THREE from 'three';
import { applyHorizonCurve } from './textures.js';

const GHOST_STORAGE_KEY = 'metro-dash-3d-ghost-v1';
const SAMPLE_INTERVAL = 0.1; // 10 Hz
const MAX_SAMPLES = 2400; // up to 4 minutes of run data

/**
 * Records the player's run path at ~10 Hz and replays the saved Personal Best
 * as a semi-transparent glowing cyan Ghost Runner alongside the player.
 */
export class GhostRunner {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.bestFrames = this._loadBestPath();
    this.recordedFrames = [];
    this.sampleTimer = 0;
    this.enabled = true;

    this._buildGhostMesh();
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.root.visible = false;
    }
  }

  _buildGhostMesh() {
    this.root = new THREE.Group();
    this.root.visible = false;

    const matGhost = applyHorizonCurve(
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      })
    );
    const matWire = applyHorizonCurve(
      new THREE.MeshBasicMaterial({
        color: 0xa5f3fc,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );

    this.visual = new THREE.Group();
    this.root.add(this.visual);

    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.54, 12), matGhost);
    torso.position.y = 1.14;
    torso.frustumCulled = false;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), matGhost);
    head.position.y = 1.62;
    head.frustumCulled = false;

    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.025, 6, 16), matWire);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 1.88;
    halo.frustumCulled = false;

    const legGeo = new THREE.CapsuleGeometry(0.08, 0.36, 4, 8);
    this.legL = new THREE.Mesh(legGeo, matGhost);
    this.legL.position.set(-0.13, 0.44, 0);
    this.legL.frustumCulled = false;
    this.legR = new THREE.Mesh(legGeo, matGhost);
    this.legR.position.set(0.13, 0.44, 0);
    this.legR.frustumCulled = false;

    const armGeo = new THREE.CapsuleGeometry(0.055, 0.34, 4, 8);
    this.armL = new THREE.Mesh(armGeo, matGhost);
    this.armL.position.set(-0.30, 1.10, 0);
    this.armL.frustumCulled = false;
    this.armR = new THREE.Mesh(armGeo, matGhost);
    this.armR.position.set(0.30, 1.10, 0);
    this.armR.frustumCulled = false;

    this.visual.add(torso, head, halo, this.legL, this.legR, this.armL, this.armR);
    this.scene.add(this.root);
  }

  _loadBestPath() {
    try {
      const raw = localStorage.getItem(GHOST_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length >= 2 ? parsed : null;
    } catch {
      return null;
    }
  }

  clearSavedPath() {
    this.bestFrames = null;
    this.root.visible = false;
    try {
      localStorage.removeItem(GHOST_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  startRun() {
    this.recordedFrames = [];
    this.sampleTimer = 0;
    this.root.visible = Boolean(this.enabled && this.bestFrames);
  }

  hide() {
    this.root.visible = false;
  }

  /**
   * Samples player state at 10 Hz and updates Ghost Runner playback alongside the player.
   */
  update(dt, runTime, playerDistance, playerX, playerY, isRolling) {
    // 1. Record current run at ~10 Hz
    this.sampleTimer += dt;
    if (this.sampleTimer >= SAMPLE_INTERVAL && this.recordedFrames.length < MAX_SAMPLES) {
      this.sampleTimer -= SAMPLE_INTERVAL;
      this.recordedFrames.push([
        Math.round(runTime * 10),
        Math.round(playerDistance * 10),
        Math.round(playerX * 100),
        Math.round(playerY * 100),
        isRolling ? 1 : 0,
      ]);
    }

    // 2. Playback saved Personal Best ghost
    if (!this.enabled || !this.bestFrames || this.bestFrames.length < 2) {
      this.root.visible = false;
      return;
    }

    const t10 = runTime * 10;
    const frames = this.bestFrames;
    const lastIdx = frames.length - 1;
    if (t10 >= frames[lastIdx][0]) {
      this.root.visible = false;
      return;
    }

    // O(1)-ish direct index lookup since samples are ~0.1s apart
    let idx = Math.min(lastIdx - 1, Math.max(0, Math.floor(t10)));
    while (idx > 0 && frames[idx][0] > t10) idx--;
    while (idx < lastIdx - 1 && frames[idx + 1][0] < t10) idx++;

    const a = frames[idx];
    const b = frames[idx + 1];
    const span = Math.max(0.001, b[0] - a[0]);
    const alpha = THREE.MathUtils.clamp((t10 - a[0]) / span, 0, 1);

    const ghostDist = THREE.MathUtils.lerp(a[1], b[1], alpha) * 0.1;
    const ghostX = THREE.MathUtils.lerp(a[2], b[2], alpha) * 0.01;
    const ghostY = THREE.MathUtils.lerp(a[3], b[3], alpha) * 0.01;
    const rolling = alpha < 0.5 ? a[4] === 1 : b[4] === 1;

    // Position relative to player along track (-Z ahead, +Z behind)
    const relZ = -(ghostDist - playerDistance);
    if (relZ > 10 || relZ < -115) {
      this.root.visible = false;
      return;
    }

    this.root.visible = true;
    this.root.position.set(ghostX, ghostY, relZ);
    this.visual.scale.set(1, rolling ? 0.52 : 1, 1);

    const stride = Math.sin(runTime * 14) * 0.65;
    this.legL.rotation.x = stride;
    this.legR.rotation.x = -stride;
    this.armL.rotation.x = -stride * 0.7;
    this.armR.rotation.x = stride * 0.7;
  }

  /**
   * Saves the newly completed run path to localStorage when a new Personal Best is set.
   */
  commitIfNewBest(isNewBest) {
    if (!isNewBest || this.recordedFrames.length < 5) return;
    this.bestFrames = this.recordedFrames.map((frame) => [...frame]);
    try {
      localStorage.setItem(GHOST_STORAGE_KEY, JSON.stringify(this.bestFrames));
    } catch {
      // Ignore quota errors cleanly
    }
  }
}
