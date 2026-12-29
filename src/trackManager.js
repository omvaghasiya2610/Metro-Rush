import * as THREE from 'three';
import {
  applyHorizonCurve,
  createRivalBannerTexture,
  createWordLetterTexture,
  createWorldTextures,
  disposeWorldTextures,
} from './textures.js';
import { JETPACK_CRUISE_Y, LANE_WIDTH } from './player.js';
import { computeDynamicDifficulty, validateChunkLayout } from './gameplay/trackRules.js';

export const CHUNK_LENGTH = 36;
export const NUM_CHUNKS = 5;
export const RECYCLE_Z = 24;

export const TRAIN_WIDTH = 2.18;
export const TRAIN_HEIGHT = 2.75;
export const TRAIN_LENGTH = 13.5;
export const RAMP_LENGTH = 4.8;
export const RAIL_GRIND_HEIGHT = 1.65;
export const RAIL_GRIND_LENGTH = 13.0;

const MAX_COINS = 240;
const POWERUP_TYPES = ['magnet', 'jetpack', 'sneakers', 'multiplier', 'jackpot'];

/**
 * Builds a right-wedge ramp BufferGeometry sloping from (y=0, z=+RAMP_LENGTH)
 * up to (y=TRAIN_HEIGHT, z=0) across width `TRAIN_WIDTH - 0.08`.
 */
function createRampGeometry(width, height, length) {
  const hw = width * 0.5;
  // Vertices for clean non-indexed triangles (sharp low-poly normals + accurate UVs)
  const positions = [];
  const uvs = [];

  const pushTri = (a, b, c, ua, ub, uc) => {
    positions.push(...a, ...b, ...c);
    uvs.push(...ua, ...ub, ...uc);
  };

  // Top sloped surface (z=0 is high top, z=length is floor tip)
  const tl = [-hw, height, 0];
  const tr = [hw, height, 0];
  const bl = [-hw, 0, length];
  const br = [hw, 0, length];

  pushTri(bl, br, tr, [0, 0], [1, 0], [1, 1]);
  pushTri(bl, tr, tl, [0, 0], [1, 1], [0, 1]);

  // Left vertical triangle
  const fl = [-hw, 0, 0];
  pushTri(bl, tl, fl, [0, 0], [1, 1], [1, 0]);

  // Right vertical triangle
  const fr = [hw, 0, 0];
  pushTri(br, fr, tr, [0, 0], [1, 0], [1, 1]);

  // Back face (z=0)
  pushTri(fl, tl, tr, [0, 0], [0, 1], [1, 1]);
  pushTri(fl, tr, fr, [0, 0], [1, 1], [1, 0]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Object-pooled track, environment, obstacles, coins, and power-ups manager.
 */
export class TrackManager {
  /**
   * @param {THREE.Scene} scene
   */
  constructor(scene, options = {}) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.textures = createWorldTextures({
      scale: options.textureScale ?? 1,
      anisotropy: options.maxAnisotropy ?? 4,
    });
    this.materials = this._createMaterials();

    /** @type {Array<{ group: THREE.Group, z: number }>} */
    this.chunks = [];

    /** @type {Array<any>} */
    this.obstaclePool = {
      stationaryTrain: [],
      movingTrain: [],
      lowBarrier: [],
      highBarrier: [],
      doubleBarrier: [],
      railGrind: [],
      mysteryGate: [],
    };

    /** @type {Array<any>} */
    this.activeObstacles = [];

    /** @type {Array<any>} */
    this.vaultPool = [];
    /** @type {Array<any>} */
    this.activeVaults = [];

    /** @type {Array<any>} */
    this.rivalPool = [];
    /** @type {Array<any>} */
    this.activeRivals = [];
    /** @type {Map<string, THREE.CanvasTexture>} */
    this.rivalTextureCache = new Map();

    /** @type {Array<any>} */
    this.coins = [];
    this.coinDummy = new THREE.Object3D();

    /** @type {Array<any>} */
    this.powerUpPool = [];
    /** @type {Array<any>} */
    this.activePowerUps = [];

    /** @type {Array<any>} */
    this.wordLetterPool = [];
    /** @type {Array<any>} */
    this.activeWordLetters = [];
    /** @type {Map<string, THREE.CanvasTexture>} */
    this.wordTextureCache = new Map();
    this.wordHuntState = { word: 'RUSH', collected: [false, false, false, false] };
    /** @type {Array<THREE.Mesh>} */
    this.signalLightsGreen = [];
    /** @type {Array<THREE.Mesh>} */
    this.signalLightsRed = [];
    /** @type {Array<{ group: THREE.Group, side: number, z: number, speed: number }>} */
    this.parallaxMonorails = [];
    this.buildingMats = [];
    this.landmarkMeshes = [];
    /** @type {THREE.Mesh | null} */
    this.skylineBackdrop = null;

    this.runMode = 'classic';
    this.difficulty = computeDynamicDifficulty({ distance: 0, runTime: 0, runMode: 'classic' });
    this.chunksSpawned = 0;
    this.safeLane = 0;
    this.movingCooldownByLane = { '-1': 0, '0': 0, '1': 0 };
    this.jetpackCoinCooldown = 0;
    this.powerUpSpawnCooldown = 1;
    this.wordSpawnCooldown = 1;
    this.vaultSpawnCooldown = 6;
    this.secretRouteRemaining = 0;
    this.secretRouteCollectCooldown = 0;
    this.secretRouteArches = [];
    this.bestDistanceMark = 0;
    this.bestBannerSpawned = false;
    this.nextRivalMark = 450;

    this._initEnvironmentChunks();
    this._initParallaxMonorails();
    this._initObstaclePools();
    this._initVaultPool();
    this._initRivalPool();
    this._initCoinPool();
    this._initPowerUpPool();
    this._initWordLetterPool();
  }

  setRunMode(modeId = 'classic') {
    this.runMode = modeId || 'classic';
    this.difficulty = computeDynamicDifficulty({ distance: 0, runTime: 0, runMode: this.runMode });
  }

  setDifficulty(diffState) {
    if (diffState) this.difficulty = diffState;
  }

  setBestMarkerDistance(bestDist) {
    this.bestDistanceMark = Math.max(0, Number(bestDist) || 0);
  }

  setCityTheme(cityCfg, assetBundle = null) {
    if (!cityCfg) return;
    this.materials.rail.emissive.setHex(cityCfg.railEmissive ?? 0x0ea5e9);
    this.materials.railHighlight.color.setHex(cityCfg.railHighlight ?? 0xf1f5f9);
    this.materials.tunnelArchGlow.color.setHex(cityCfg.archGlow ?? 0xe0f2fe);
    this.materials.destSignExpress?.color?.setHex?.(cityCfg.archGlow ?? 0xfbbf24);
    this.monorailStripeMat?.color?.setHex?.(cityCfg.railEmissive ?? 0x38bdf8);

    const palette = cityCfg.buildingPalette;
    const tint = new THREE.Color(cityCfg.cityTint ?? 0xffffff);
    for (let i = 0; i < this.buildingMats.length; i++) {
      const mat = this.buildingMats[i];
      if (Array.isArray(palette) && palette.length > 0) {
        mat.userData.baseColor.setHex(palette[i % palette.length]);
      }
      mat.color.copy(mat.userData.baseColor).multiply(tint);
    }

    const style = assetBundle?.landmarkStyle || cityCfg.landmarkStyle || 'spires';
    for (const lm of this.landmarkMeshes) {
      lm.dome.visible = style === 'domes';
      lm.spire.visible = style === 'spires' || style === 'needle';
      lm.crown.visible = style === 'clocktower' || style === 'artdeco';
      lm.mat.color.setHex(cityCfg.archGlow ?? 0x38bdf8);
    }

    if (this.skylineBackdrop && assetBundle?.skylineTexture) {
      this.skylineBackdrop.material.map = assetBundle.skylineTexture;
      this.skylineBackdrop.material.needsUpdate = true;
      this.skylineBackdrop.visible = true;
    }
  }

  setSurfaceWetness(wetness = 0) {
    const w = THREE.MathUtils.clamp(wetness, 0, 1);
    this.materials.trackBed.roughness = THREE.MathUtils.lerp(0.92, 0.22, w);
    this.materials.trackBed.envMapIntensity = THREE.MathUtils.lerp(0.35, 1.85, w);
    this.materials.platform.roughness = THREE.MathUtils.lerp(0.85, 0.26, w);
    this.materials.platform.envMapIntensity = THREE.MathUtils.lerp(0.4, 1.65, w);
    this.materials.rail.roughness = THREE.MathUtils.lerp(0.22, 0.05, w);
    this.materials.railHighlight.opacity = THREE.MathUtils.lerp(0.45, 0.85, w);
  }

  setWordHuntState(wordHunt) {
    if (!wordHunt || !wordHunt.word) return;
    this.wordHuntState = {
      word: wordHunt.word,
      collected: [...(wordHunt.collected || [])],
    };
  }

  _createMaterials() {
    const curveStd = (params) => applyHorizonCurve(new THREE.MeshStandardMaterial(params));
    const curveBasic = (params) => applyHorizonCurve(new THREE.MeshBasicMaterial(params));

    return {
      trackBed: curveStd({ map: this.textures.trackBed, roughness: 0.92 }),
      rail: curveStd({
        color: 0xd0dae8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.08,
        metalness: 0.82,
        roughness: 0.18,
        envMapIntensity: 2.0,
      }),
      railHighlight: curveBasic({ color: 0xf1f5f9, transparent: true, opacity: 0.55 }),
      sleeper: curveStd({ map: this.textures.sleeperWood, roughness: 0.85 }),
      brickWall: curveStd({ map: this.textures.brickWall, roughness: 0.82 }),
      platform: curveStd({ map: this.textures.platformTop, roughness: 0.85 }),
      pilaster: curveStd({ color: 0x3b4252, roughness: 0.72 }),
      pilasterCap: curveStd({ color: 0x64748b, metalness: 0.35, roughness: 0.48 }),
      gantry: curveStd({ color: 0x3a4354, metalness: 0.38, roughness: 0.48 }),
      viaduct: curveStd({ color: 0x475569, roughness: 0.82 }),
      catenaryWire: applyHorizonCurve(
        new THREE.MeshBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.72 })
      ),
      lampGlow: curveBasic({ color: 0xfff3b0 }),
      tunnelArchGlow: curveBasic({ color: 0xe0f2fe, transparent: true, opacity: 0.82 }),
      signalPole: curveStd({ color: 0x222938, metalness: 0.45, roughness: 0.42 }),
      signalGreen: curveBasic({ color: 0x22c55e }),
      signalRed: curveBasic({ color: 0xf43f5e }),
      contactShadow: applyHorizonCurve(
        new THREE.MeshBasicMaterial({
          map: this.textures.contactShadow,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
        })
      ),
      pickupGroundGlow: applyHorizonCurve(
        new THREE.MeshBasicMaterial({
          map: this.textures.coinSparkle,
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.48,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      ),

      trainBodyBlue: curveStd({ map: this.textures.trainSideBlue, roughness: 0.42, metalness: 0.12 }),
      trainBodyTeal: curveStd({ map: this.textures.trainSideTeal, roughness: 0.42, metalness: 0.12 }),
      trainBodyExpress: curveStd({ map: this.textures.trainSideExpress, roughness: 0.38, metalness: 0.15 }),
      trainFrontStationary: curveStd({ map: this.textures.trainFrontStationary, roughness: 0.40 }),
      trainFrontExpress: curveStd({ map: this.textures.trainFrontExpress, roughness: 0.36 }),
      trainRoof: curveStd({ color: 0xe6edf5, roughness: 0.52 }),
      trainRoofVent: curveStd({ color: 0x64748b, metalness: 0.35, roughness: 0.5 }),
      pantographSteel: curveStd({ color: 0xf1f5f9, metalness: 0.72, roughness: 0.28 }),
      destSignStationary: curveBasic({ color: 0x38bdf8 }),
      destSignExpress: curveBasic({ color: 0xfbbf24 }),
      headlightGlow: curveBasic({ color: 0xfff6a8 }),
      expressBeam: applyHorizonCurve(
        new THREE.MeshBasicMaterial({
          color: 0xfff3a8,
          transparent: true,
          opacity: 0.28,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      ),
      expressTelegraph: applyHorizonCurve(
        new THREE.MeshBasicMaterial({
          map: this.textures.telegraphChevron,
          color: 0xffffff,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      ),
      rampMat: curveStd({ map: this.textures.rampArrow, roughness: 0.5 }),
      rampSideMat: curveStd({ color: 0x334155, roughness: 0.6 }),

      barrierRedWhite: curveStd({ map: this.textures.barrierRedWhite, roughness: 0.5 }),
      barrierHazard: curveStd({ map: this.textures.hazardStripe, roughness: 0.5 }),
      barrierPost: curveStd({ color: 0x2b2d42, roughness: 0.6 }),

      coinFace: curveStd({
        map: this.textures.coinFace,
        bumpMap: this.textures.coinBump,
        bumpScale: 0.035,
        color: 0xffffff,
        emissive: 0xc27803,
        emissiveIntensity: 0.26,
        metalness: 0.86,
        roughness: 0.16,
        envMapIntensity: 2.1,
      }),
      coinRim: curveStd({
        map: this.textures.coinRim,
        color: 0xffdf4d,
        emissive: 0xb45309,
        emissiveIntensity: 0.22,
        metalness: 0.88,
        roughness: 0.15,
        envMapIntensity: 2.1,
      }),
      coinBevel: curveStd({
        color: 0xffe761,
        emissive: 0xc27803,
        emissiveIntensity: 0.24,
        metalness: 0.92,
        roughness: 0.12,
        envMapIntensity: 2.3,
      }),
      coinGlint: applyHorizonCurve(
        new THREE.MeshBasicMaterial({
          map: this.textures.coinSparkle,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      ),
    };
  }

  _initEnvironmentChunks() {
    const bedGeo = new THREE.PlaneGeometry(9.6, CHUNK_LENGTH);
    bedGeo.rotateX(-Math.PI / 2);

    const railGeo = new THREE.BoxGeometry(0.09, 0.11, CHUNK_LENGTH);
    const sleeperGeo = new THREE.BoxGeometry(1.75, 0.08, 0.36);
    const platformGeo = new THREE.BoxGeometry(2.6, 0.58, CHUNK_LENGTH);
    const wallGeo = new THREE.BoxGeometry(0.7, 5.6, CHUNK_LENGTH);

    // Cheerful low-poly city building palette
    const buildingMats = [0x4ea8de, 0xff758f, 0xffb703, 0x64dfdf, 0x80ed99, 0x9b89b3].map((col) => {
      const m = applyHorizonCurve(new THREE.MeshStandardMaterial({ color: col, roughness: 0.78 }));
      m.userData.baseColor = new THREE.Color(col);
      return m;
    });
    this.buildingMats = buildingMats;
    const buildingGeo = new THREE.BoxGeometry(1, 1, 1);

    for (let i = 0; i < NUM_CHUNKS; i++) {
      const group = new THREE.Group();

      // Track bed
      const bed = new THREE.Mesh(bedGeo, this.materials.trackBed);
      bed.receiveShadow = true;
      bed.frustumCulled = false;
      group.add(bed);

      // Instanced sleepers across all 3 lanes (18 rows * 3 lanes = 54)
      const sleeperCount = 18 * 3;
      const sleepers = new THREE.InstancedMesh(sleeperGeo, this.materials.sleeper, sleeperCount);
      sleepers.receiveShadow = true;
      sleepers.frustumCulled = false;
      const m = new THREE.Matrix4();
      let idx = 0;
      for (let r = 0; r < 18; r++) {
        const lz = -CHUNK_LENGTH * 0.5 + 1 + r * 2;
        for (const lane of [-1, 0, 1]) {
          m.makeTranslation(lane * LANE_WIDTH, 0.04, lz);
          sleepers.setMatrixAt(idx++, m);
        }
      }
      sleepers.instanceMatrix.needsUpdate = true;
      group.add(sleepers);

      // 6 steel rails + metallic top specular highlight strips
      const railCrownGeo = new THREE.BoxGeometry(0.032, 0.022, CHUNK_LENGTH);
      for (const lane of [-1, 0, 1]) {
        const lx = lane * LANE_WIDTH;
        for (const offset of [-0.68, 0.68]) {
          const rail = new THREE.Mesh(railGeo, this.materials.rail);
          rail.position.set(lx + offset, 0.09, 0);
          rail.receiveShadow = true;
          rail.frustumCulled = false;
          const crown = new THREE.Mesh(railCrownGeo, this.materials.railHighlight);
          crown.position.set(lx + offset, 0.15, 0);
          crown.frustumCulled = false;
          group.add(rail, crown);
        }
      }

      // Left & right platforms
      const leftPlat = new THREE.Mesh(platformGeo, this.materials.platform);
      leftPlat.position.set(-5.9, 0.28, 0);
      leftPlat.receiveShadow = true;
      leftPlat.frustumCulled = false;

      const rightPlat = new THREE.Mesh(platformGeo, this.materials.platform);
      rightPlat.position.set(5.9, 0.28, 0);
      rightPlat.receiveShadow = true;
      rightPlat.frustumCulled = false;
      group.add(leftPlat, rightPlat);

      // Left & right brick walls
      const leftWall = new THREE.Mesh(wallGeo, this.materials.brickWall);
      leftWall.position.set(-7.4, 2.8, 0);
      leftWall.receiveShadow = true;
      leftWall.frustumCulled = false;

      const rightWall = new THREE.Mesh(wallGeo, this.materials.brickWall);
      rightWall.position.set(7.4, 2.8, 0);
      rightWall.receiveShadow = true;
      rightWall.frustumCulled = false;
      group.add(leftWall, rightWall);

      // Overhead steel gantry arch (high at y=9.2 so Jetpack at y=6.2 clears cleanly)
      const gantryPostGeo = new THREE.BoxGeometry(0.45, 9.4, 0.45);
      const postL = new THREE.Mesh(gantryPostGeo, this.materials.gantry);
      postL.position.set(-6.9, 4.7, 0);
      postL.frustumCulled = false;
      const postR = new THREE.Mesh(gantryPostGeo, this.materials.gantry);
      postR.position.set(6.9, 4.7, 0);
      postR.frustumCulled = false;
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(14.3, 0.42, 0.45), this.materials.gantry);
      crossBeam.position.set(0, 9.25, 0);
      crossBeam.frustumCulled = false;

      const lampL = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.28), this.materials.lampGlow);
      lampL.position.set(-2.6, 8.98, 0);
      lampL.frustumCulled = false;
      const lampR = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.28), this.materials.lampGlow);
      lampR.position.set(2.6, 8.98, 0);
      lampR.frustumCulled = false;

      // Diagonal steel truss brackets + arched tunnel light strips on gantry arch
      const trussGeo = new THREE.BoxGeometry(0.24, 2.5, 0.24);
      const trussL = new THREE.Mesh(trussGeo, this.materials.gantry);
      trussL.position.set(-5.95, 8.25, 0);
      trussL.rotation.z = -Math.PI / 4;
      trussL.frustumCulled = false;
      const trussR = new THREE.Mesh(trussGeo, this.materials.gantry);
      trussR.position.set(5.95, 8.25, 0);
      trussR.rotation.z = Math.PI / 4;
      trussR.frustumCulled = false;

      const archLightL = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.26, 5.2),
        this.materials.tunnelArchGlow
      );
      archLightL.position.set(-6.75, 5.4, -18);
      archLightL.frustumCulled = false;
      const archLightR = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.26, 5.2),
        this.materials.tunnelArchGlow
      );
      archLightR.position.set(6.75, 5.4, -18);
      archLightR.frustumCulled = false;
      group.add(postL, postR, crossBeam, lampL, lampR, trussL, trussR, archLightL, archLightR);

      // Station pillars with stone bases & capitals along platform edge
      const pilasterGeo = new THREE.BoxGeometry(0.45, 5.7, 0.72);
      const pilCapGeo = new THREE.BoxGeometry(0.62, 0.34, 0.92);
      for (const pz of [-12, 0, 12]) {
        for (const side of [-1, 1]) {
          const pilaster = new THREE.Mesh(pilasterGeo, this.materials.pilaster);
          pilaster.position.set(side * 6.98, 2.85, pz);
          pilaster.receiveShadow = true;
          pilaster.frustumCulled = false;
          const cap = new THREE.Mesh(pilCapGeo, this.materials.pilasterCap);
          cap.position.set(side * 6.96, 5.7, pz);
          cap.frustumCulled = false;
          const base = new THREE.Mesh(pilCapGeo, this.materials.pilasterCap);
          base.position.set(side * 6.96, 0.74, pz);
          base.frustumCulled = false;
          group.add(pilaster, cap, base);
        }
      }

      // Elevated distant parallax monorail track girders on left and right skyline
      const viaductBeamGeo = new THREE.BoxGeometry(1.1, 0.9, CHUNK_LENGTH);
      const viaductPierGeo = new THREE.BoxGeometry(0.95, 16.5, 1.1);
      for (const side of [-1, 1]) {
        const beam = new THREE.Mesh(viaductBeamGeo, this.materials.viaduct);
        beam.position.set(side * 19.2, 16.2, 0);
        beam.frustumCulled = false;
        const pier = new THREE.Mesh(viaductPierGeo, this.materials.viaduct);
        pier.position.set(side * 19.2, 7.8, 0);
        pier.frustumCulled = false;
        group.add(beam, pier);
      }

      // Overhead catenary contact wires above each of the 3 lanes + messenger drops
      const wireGeo = new THREE.BoxGeometry(0.045, 0.045, CHUNK_LENGTH);
      const dropperGeo = new THREE.BoxGeometry(0.04, 1.9, 0.04);
      for (const lane of [-1, 0, 1]) {
        const lx = lane * LANE_WIDTH;
        const contactWire = new THREE.Mesh(wireGeo, this.materials.catenaryWire);
        contactWire.position.set(lx, 7.25, 0);
        contactWire.frustumCulled = false;
        const messengerWire = new THREE.Mesh(wireGeo, this.materials.catenaryWire);
        messengerWire.position.set(lx, 8.35, 0);
        messengerWire.frustumCulled = false;
        const dropper = new THREE.Mesh(dropperGeo, this.materials.catenaryWire);
        dropper.position.set(lx, 8.2, 0);
        dropper.frustumCulled = false;
        group.add(contactWire, messengerWire, dropper);
      }

      // Trackside railway signal mast (alternating sides) with glowing aspect lamps
      const sigSide = i % 2 === 0 ? -1 : 1;
      const sigPole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.11, 4.6, 8),
        this.materials.signalPole
      );
      sigPole.position.set(sigSide * 4.52, 2.3, -9);
      sigPole.frustumCulled = false;
      const sigBox = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.92, 0.28),
        this.materials.signalPole
      );
      sigBox.position.set(sigSide * 4.44, 4.25, -8.9);
      sigBox.frustumCulled = false;
      const sigGreen = new THREE.Mesh(
        new THREE.CircleGeometry(0.11, 12),
        this.materials.signalGreen
      );
      sigGreen.position.set(sigSide * 4.44, 4.44, -8.74);
      sigGreen.frustumCulled = false;
      const sigRed = new THREE.Mesh(
        new THREE.CircleGeometry(0.10, 12),
        this.materials.signalRed
      );
      sigRed.position.set(sigSide * 4.44, 4.08, -8.74);
      sigRed.frustumCulled = false;
      this.signalLightsGreen.push(sigGreen);
      this.signalLightsRed.push(sigRed);
      group.add(sigPole, sigBox, sigGreen, sigRed);

      // Two-layer parallax city skyline silhouettes (mid bright + far atmospheric)
      const farCityMats = [0x6d7f9f, 0x5c6f91, 0x7a8aa8].map((col) =>
        applyHorizonCurve(new THREE.MeshStandardMaterial({ color: col, roughness: 0.92 }))
      );
      for (let b = 0; b < 3; b++) {
        const bz = -CHUNK_LENGTH * 0.35 + b * 12;
        for (const side of [-1, 1]) {
          const bw = 4.5 + ((i + b) % 3) * 1.4;
          const bh = 12 + ((i * 3 + b * 5 + (side > 0 ? 4 : 1)) % 14);
          const bd = 7.5;
          const mat = buildingMats[(i + b + (side > 0 ? 2 : 0)) % buildingMats.length];
          const bldg = new THREE.Mesh(buildingGeo, mat);
          bldg.scale.set(bw, bh, bd);
          bldg.position.set(side * (11.5 + bw * 0.5), bh * 0.5 - 0.5, bz);
          bldg.frustumCulled = false;
          group.add(bldg);

          // Pooled reusable rooftop landmarks toggled by city configuration
          if (b === 1) {
            const lmMat = applyHorizonCurve(
              new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 })
            );
            const roofY = bh - 0.5;
            const roofX = side * (11.5 + bw * 0.5);
            const dome = new THREE.Mesh(
              new THREE.SphereGeometry(bw * 0.42, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2),
              mat
            );
            dome.position.set(roofX, roofY, bz);
            const spire = new THREE.Mesh(new THREE.ConeGeometry(bw * 0.24, 5.2, 6), lmMat);
            spire.position.set(roofX, roofY + 2.6, bz);
            spire.visible = false;
            const crown = new THREE.Mesh(new THREE.CylinderGeometry(bw * 0.2, bw * 0.42, 3.2, 4), lmMat);
            crown.position.set(roofX, roofY + 1.6, bz);
            crown.visible = false;
            dome.frustumCulled = false;
            spire.frustumCulled = false;
            crown.frustumCulled = false;
            group.add(dome, spire, crown);
            this.landmarkMeshes.push({ dome, spire, crown, mat: lmMat });
          }

          // Deeper parallax skyline layer behind main buildings
          const fbw = 6.2 + ((i + b * 2) % 3) * 1.8;
          const fbh = 22 + ((i * 5 + b * 7 + (side > 0 ? 3 : 0)) % 20);
          const farBldg = new THREE.Mesh(
            buildingGeo,
            farCityMats[(i + b + (side > 0 ? 1 : 0)) % farCityMats.length]
          );
          farBldg.scale.set(fbw, fbh, 9.5);
          farBldg.position.set(side * (23.5 + fbw * 0.5), fbh * 0.5 - 1.5, bz + 2);
          farBldg.frustumCulled = false;
          group.add(farBldg);
        }
      }

      const z = -i * CHUNK_LENGTH;
      group.position.set(0, 0, z);
      this.root.add(group);
      this.chunks.push({ group, z });
    }

    // Distant curved horizon skyline backdrop swapped lazily per city
    this.skylineBackdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(170, 52),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    this.skylineBackdrop.position.set(0, 19, -138);
    this.skylineBackdrop.visible = false;
    this.skylineBackdrop.frustumCulled = false;
    this.root.add(this.skylineBackdrop);
  }

  _initParallaxMonorails() {
    const hullMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.25 })
    );
    this.monorailStripeMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
    const windowMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0xfef08a }));

    for (const cfg of [
      { side: -1, z: -38, speed: 12.5 },
      { side: 1, z: -96, speed: -14.5 },
    ]) {
      const mGroup = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.55, 16.5), hullMat);
      body.frustumCulled = false;
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.49, 0.22, 16.52), this.monorailStripeMat);
      stripe.position.y = -0.32;
      stripe.frustumCulled = false;
      const winStrip = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.44, 14.8), windowMat);
      winStrip.position.y = 0.26;
      winStrip.frustumCulled = false;
      mGroup.add(body, stripe, winStrip);
      mGroup.position.set(cfg.side * 19.2, 17.45, cfg.z);
      mGroup.frustumCulled = false;
      this.root.add(mGroup);
      this.parallaxMonorails.push({ group: mGroup, side: cfg.side, z: cfg.z, speed: cfg.speed });
    }
  }

  _buildTrainMesh(isExpress, withRampSlot) {
    const group = new THREE.Group();
    const sideMat = isExpress
      ? this.materials.trainBodyExpress
      : Math.random() > 0.5
        ? this.materials.trainBodyBlue
        : this.materials.trainBodyTeal;
    const frontMat = isExpress ? this.materials.trainFrontExpress : this.materials.trainFrontStationary;

    // Main car body (box with per-face materials: +x, -x, +y, -y, +z front, -z back)
    const bodyGeo = new THREE.BoxGeometry(TRAIN_WIDTH, TRAIN_HEIGHT - 0.14, TRAIN_LENGTH);
    const bodyMats = [
      sideMat,
      sideMat,
      this.materials.trainRoof,
      this.materials.gantry,
      frontMat,
      frontMat,
    ];
    const body = new THREE.Mesh(bodyGeo, bodyMats);
    body.position.y = (TRAIN_HEIGHT - 0.14) * 0.5 + 0.14;
    body.castShadow = true;
    body.receiveShadow = true;
    body.frustumCulled = false;
    group.add(body);

    // Roof AC pods & sleek folded pantograph frame
    const ventGeo = new THREE.BoxGeometry(1.18, 0.13, 2.5);
    const ventTrimGeo = new THREE.BoxGeometry(0.92, 0.15, 2.1);
    for (const vz of [-3.4, 3.4]) {
      const vent = new THREE.Mesh(ventGeo, this.materials.trainRoofVent);
      vent.position.set(0, TRAIN_HEIGHT + 0.04, vz);
      vent.frustumCulled = false;
      const trim = new THREE.Mesh(ventTrimGeo, this.materials.pantographSteel);
      trim.position.set(0, TRAIN_HEIGHT + 0.045, vz);
      trim.frustumCulled = false;
      group.add(vent, trim);
    }

    // Low-profile rooftop pantograph bow (adds train detail without blocking rooftop running)
    const pantoArmGeo = new THREE.BoxGeometry(0.07, 0.06, 1.55);
    const pantoArmL = new THREE.Mesh(pantoArmGeo, this.materials.pantographSteel);
    pantoArmL.position.set(-0.34, TRAIN_HEIGHT + 0.09, -0.35);
    pantoArmL.rotation.x = 0.08;
    pantoArmL.frustumCulled = false;
    const pantoArmR = new THREE.Mesh(pantoArmGeo, this.materials.pantographSteel);
    pantoArmR.position.set(0.34, TRAIN_HEIGHT + 0.09, -0.35);
    pantoArmR.rotation.x = 0.08;
    pantoArmR.frustumCulled = false;
    const pantoBow = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.055, 0.16), this.materials.pantographSteel);
    pantoBow.position.set(0, TRAIN_HEIGHT + 0.14, 0.42);
    pantoBow.frustumCulled = false;
    group.add(pantoArmL, pantoArmR, pantoBow);

    // 3D Emissive headlights + glowing destination LED strip on +Z nose
    const noseZ = TRAIN_LENGTH * 0.5 + 0.024;
    const destLed = new THREE.Mesh(
      new THREE.BoxGeometry(1.18, 0.16, 0.04),
      isExpress ? this.materials.destSignExpress : this.materials.destSignStationary
    );
    destLed.position.set(0, TRAIN_HEIGHT - 0.38, noseZ);
    destLed.frustumCulled = false;
    const lensGeo = new THREE.BoxGeometry(0.28, 0.20, 0.05);
    const lensL = new THREE.Mesh(lensGeo, this.materials.headlightGlow);
    lensL.position.set(-0.62, 0.88, noseZ);
    lensL.frustumCulled = false;
    const lensR = new THREE.Mesh(lensGeo, this.materials.headlightGlow);
    lensR.position.set(0.62, 0.88, noseZ);
    lensR.frustumCulled = false;
    group.add(destLed, lensL, lensR);

    // Undercarriage wheel bogies
    const bogieGeo = new THREE.BoxGeometry(1.75, 0.24, 2.2);
    for (const bz of [-4.4, 4.4]) {
      const bogie = new THREE.Mesh(bogieGeo, this.materials.gantry);
      bogie.position.set(0, 0.12, bz);
      bogie.frustumCulled = false;
      group.add(bogie);
    }

    // Soft ground contact shadow beneath every train
    const trainShadowGeo = new THREE.PlaneGeometry(TRAIN_WIDTH + 0.72, TRAIN_LENGTH + 1.5);
    trainShadowGeo.rotateX(-Math.PI / 2);
    const trainShadow = new THREE.Mesh(trainShadowGeo, this.materials.contactShadow);
    trainShadow.position.set(0, 0.03, 0);
    trainShadow.frustumCulled = false;
    group.add(trainShadow);

    // Express oncoming train glowing headlight flare + ground chevron telegraph cue
    if (isExpress) {
      const beamGeo = new THREE.PlaneGeometry(1.95, 6.4);
      beamGeo.rotateX(-Math.PI / 2);
      const beam = new THREE.Mesh(beamGeo, this.materials.expressBeam);
      beam.position.set(0, 0.06, TRAIN_LENGTH * 0.5 + 3.2);
      beam.frustumCulled = false;

      const teleGeo = new THREE.PlaneGeometry(2.02, 8.8);
      teleGeo.rotateX(-Math.PI / 2);
      const telegraph = new THREE.Mesh(teleGeo, this.materials.expressTelegraph);
      telegraph.position.set(0, 0.07, TRAIN_LENGTH * 0.5 + 5.8);
      telegraph.frustumCulled = false;
      group.add(beam, telegraph);
    }

    // Climbable front ramp child (at +Z end of train)
    let rampGroup = null;
    if (withRampSlot) {
      rampGroup = new THREE.Group();
      const rampGeo = createRampGeometry(TRAIN_WIDTH - 0.06, TRAIN_HEIGHT, RAMP_LENGTH);
      const singleRamp = new THREE.Mesh(rampGeo, this.materials.rampMat);
      singleRamp.castShadow = true;
      singleRamp.receiveShadow = true;
      singleRamp.frustumCulled = false;
      rampGroup.add(singleRamp);
      rampGroup.position.set(0, 0, TRAIN_LENGTH * 0.5);
      rampGroup.visible = false;
      group.add(rampGroup);
    }

    group.visible = false;
    this.root.add(group);
    return { group, rampGroup };
  }

  _buildLowBarrierMesh() {
    const group = new THREE.Group();
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(2.16, 0.54, 0.36),
      this.materials.barrierRedWhite
    );
    board.position.y = 0.83;
    board.castShadow = true;
    board.receiveShadow = true;
    board.frustumCulled = false;

    const legGeo = new THREE.BoxGeometry(0.18, 0.62, 0.32);
    const legL = new THREE.Mesh(legGeo, this.materials.barrierPost);
    legL.position.set(-0.88, 0.31, 0);
    legL.castShadow = true;
    legL.frustumCulled = false;

    const legR = new THREE.Mesh(legGeo, this.materials.barrierPost);
    legR.position.set(0.88, 0.31, 0);
    legR.castShadow = true;
    legR.frustumCulled = false;

    const lowShadowGeo = new THREE.PlaneGeometry(2.65, 1.35);
    lowShadowGeo.rotateX(-Math.PI / 2);
    const lowShadow = new THREE.Mesh(lowShadowGeo, this.materials.contactShadow);
    lowShadow.position.set(0, 0.028, 0);
    lowShadow.frustumCulled = false;

    group.add(board, legL, legR, lowShadow);
    group.visible = false;
    this.root.add(group);
    return group;
  }

  _buildHighBarrierMesh() {
    const group = new THREE.Group();
    // Overhead caution sign (y = 0.96 .. 2.42) — clear underneath for rolling!
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(2.14, 1.46, 0.38),
      this.materials.barrierHazard
    );
    sign.position.y = 1.69;
    sign.castShadow = true;
    sign.receiveShadow = true;
    sign.frustumCulled = false;

    const postGeo = new THREE.BoxGeometry(0.16, 2.45, 0.34);
    const postL = new THREE.Mesh(postGeo, this.materials.barrierPost);
    postL.position.set(-1.0, 1.225, 0);
    postL.castShadow = true;
    postL.frustumCulled = false;

    const postR = new THREE.Mesh(postGeo, this.materials.barrierPost);
    postR.position.set(1.0, 1.225, 0);
    postR.castShadow = true;
    postR.frustumCulled = false;

    const highShadowGeo = new THREE.PlaneGeometry(2.65, 1.55);
    highShadowGeo.rotateX(-Math.PI / 2);
    const highShadow = new THREE.Mesh(highShadowGeo, this.materials.contactShadow);
    highShadow.position.set(0, 0.028, 0);
    highShadow.frustumCulled = false;

    group.add(sign, postL, postR, highShadow);
    group.visible = false;
    this.root.add(group);
    return group;
  }

  _buildDoubleBarrierMesh() {
    const group = new THREE.Group();
    const lowBoard = new THREE.Mesh(
      new THREE.BoxGeometry(2.16, 0.85, 0.42),
      this.materials.barrierRedWhite
    );
    lowBoard.position.y = 0.56;
    lowBoard.castShadow = true;
    lowBoard.frustumCulled = false;

    const topBoard = new THREE.Mesh(
      new THREE.BoxGeometry(2.16, 1.05, 0.42),
      this.materials.barrierHazard
    );
    topBoard.position.y = 1.92;
    topBoard.castShadow = true;
    topBoard.frustumCulled = false;

    const postGeo = new THREE.BoxGeometry(0.20, 2.50, 0.46);
    const postL = new THREE.Mesh(postGeo, this.materials.barrierPost);
    postL.position.set(-0.98, 1.25, 0);
    postL.castShadow = true;
    postL.frustumCulled = false;

    const postR = new THREE.Mesh(postGeo, this.materials.barrierPost);
    postR.position.set(0.98, 1.25, 0);
    postR.castShadow = true;
    postR.frustumCulled = false;

    const dblShadowGeo = new THREE.PlaneGeometry(2.7, 1.65);
    dblShadowGeo.rotateX(-Math.PI / 2);
    const dblShadow = new THREE.Mesh(dblShadowGeo, this.materials.contactShadow);
    dblShadow.position.set(0, 0.028, 0);
    dblShadow.frustumCulled = false;

    group.add(lowBoard, topBoard, postL, postR, dblShadow);
    group.visible = false;
    this.root.add(group);
    return group;
  }

  _initObstaclePools() {
    for (let i = 0; i < 14; i++) {
      const { group, rampGroup } = this._buildTrainMesh(false, true);
      this.obstaclePool.stationaryTrain.push({
        type: 'stationaryTrain',
        group,
        rampGroup,
        inUse: false,
      });
    }
    for (let i = 0; i < 8; i++) {
      const { group } = this._buildTrainMesh(true, false);
      this.obstaclePool.movingTrain.push({
        type: 'movingTrain',
        group,
        rampGroup: null,
        inUse: false,
      });
    }
    for (let i = 0; i < 16; i++) {
      this.obstaclePool.lowBarrier.push({
        type: 'lowBarrier',
        group: this._buildLowBarrierMesh(),
        inUse: false,
      });
    }
    for (let i = 0; i < 14; i++) {
      this.obstaclePool.highBarrier.push({
        type: 'highBarrier',
        group: this._buildHighBarrierMesh(),
        inUse: false,
      });
    }
    for (let i = 0; i < 12; i++) {
      this.obstaclePool.doubleBarrier.push({
        type: 'doubleBarrier',
        group: this._buildDoubleBarrierMesh(),
        inUse: false,
      });
    }
    for (let i = 0; i < 6; i++) {
      this.obstaclePool.railGrind.push({
        type: 'railGrind',
        group: this._buildRailGrindMesh(),
        inUse: false,
      });
    }
    for (let i = 0; i < 6; i++) {
      const built = this._buildMysteryGateMesh();
      this.obstaclePool.mysteryGate.push({
        type: 'mysteryGate',
        group: built.group,
        laserMesh: built.laserMesh,
        lightMat: built.lightMat,
        inUse: false,
      });
    }
  }

  _buildRailGrindMesh() {
    const group = new THREE.Group();
    const beamMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.75, roughness: 0.25 })
    );
    const glowMat = applyHorizonCurve(
      new THREE.MeshBasicMaterial({ color: 0xfacc15 })
    );
    const legMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.4, roughness: 0.55 })
    );

    const railBeam = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.22, RAIL_GRIND_LENGTH),
      beamMat
    );
    railBeam.position.y = RAIL_GRIND_HEIGHT - 0.11;
    railBeam.castShadow = true;
    railBeam.receiveShadow = true;
    railBeam.frustumCulled = false;

    const topStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.04, RAIL_GRIND_LENGTH),
      glowMat
    );
    topStrip.position.y = RAIL_GRIND_HEIGHT + 0.01;
    topStrip.frustumCulled = false;

    // 3 slim stanchion legs under rail (jumpable up onto beam or switch lanes)
    const legGeo = new THREE.BoxGeometry(0.22, RAIL_GRIND_HEIGHT - 0.18, 0.28);
    for (const lz of [-RAIL_GRIND_LENGTH * 0.36, 0, RAIL_GRIND_LENGTH * 0.36]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(0, (RAIL_GRIND_HEIGHT - 0.18) * 0.5, lz);
      leg.castShadow = true;
      leg.frustumCulled = false;
      group.add(leg);
    }

    const rShadowGeo = new THREE.PlaneGeometry(1.4, RAIL_GRIND_LENGTH + 1.0);
    rShadowGeo.rotateX(-Math.PI / 2);
    const rShadow = new THREE.Mesh(rShadowGeo, this.materials.contactShadow);
    rShadow.position.set(0, 0.028, 0);
    rShadow.frustumCulled = false;

    group.add(railBeam, topStrip, rShadow);
    group.visible = false;
    this.root.add(group);
    return group;
  }

  _buildMysteryGateMesh() {
    const group = new THREE.Group();
    const postMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.45, roughness: 0.42 })
    );
    const lightMat = applyHorizonCurve(
      new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.85 })
    );

    const postGeo = new THREE.BoxGeometry(0.20, 2.55, 0.32);
    const postL = new THREE.Mesh(postGeo, postMat);
    postL.position.set(-1.02, 1.275, 0);
    postL.castShadow = true;
    postL.frustumCulled = false;
    const postR = new THREE.Mesh(postGeo, postMat);
    postR.position.set(1.02, 1.275, 0);
    postR.castShadow = true;
    postR.frustumCulled = false;

    const topSign = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.28, 0.34), postMat);
    topSign.position.y = 2.48;
    topSign.frustumCulled = false;

    // Animated pulsing hurdle laser bar (jumpable height y=0..1.18 when active; safe walk-through when green)
    const laserMesh = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.82, 0.22), lightMat);
    laserMesh.position.y = 0.72;
    laserMesh.frustumCulled = false;

    const gShadowGeo = new THREE.PlaneGeometry(2.6, 1.3);
    gShadowGeo.rotateX(-Math.PI / 2);
    const gShadow = new THREE.Mesh(gShadowGeo, this.materials.contactShadow);
    gShadow.position.set(0, 0.028, 0);
    gShadow.frustumCulled = false;

    group.add(postL, postR, topSign, laserMesh, gShadow);
    group.visible = false;
    this.root.add(group);
    return { group, laserMesh, lightMat };
  }

  _initVaultPool() {
    const frameMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: 0x0284c7,
        emissiveIntensity: 0.45,
        metalness: 0.65,
        roughness: 0.25,
      })
    );
    const portalMat = applyHorizonCurve(
      new THREE.MeshBasicMaterial({
        map: this.textures.portalSwirl,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    for (let i = 0; i < 2; i++) {
      const group = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.12, 10, 28), frameMat);
      ring.position.y = 1.25;
      ring.frustumCulled = false;
      const swirl = new THREE.Mesh(new THREE.CircleGeometry(1.02, 24), portalMat);
      swirl.position.y = 1.25;
      swirl.frustumCulled = false;
      const floorGlow = new THREE.Mesh(
        new THREE.PlaneGeometry(2.4, 2.4).rotateX(-Math.PI / 2),
        this.materials.pickupGroundGlow.clone()
      );
      floorGlow.material.color.setHex(0x00f5d4);
      floorGlow.position.y = 0.04;
      floorGlow.frustumCulled = false;
      group.add(ring, swirl, floorGlow);
      group.visible = false;
      group.frustumCulled = false;
      this.root.add(group);
      this.vaultPool.push({ group, swirl, inUse: false });
    }

    // Pre-allocated Cyber Sky-Vault Secret Route Viaduct (object-pooled tunnel arches & rails)
    this.secretRouteGroup = new THREE.Group();
    this.secretRouteGroup.visible = false;
    const railNeonMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0x00f5d4 }));
    const deckNeonMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({
        color: 0x0b1736,
        emissive: 0x0284c7,
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.72,
      })
    );
    const archGeo = new THREE.TorusGeometry(4.4, 0.08, 6, 20, Math.PI);
    const railGeo = new THREE.BoxGeometry(0.1, 0.08, 12);
    const deckGeo = new THREE.PlaneGeometry(7.2, 12).rotateX(-Math.PI / 2);

    for (let i = 0; i < 6; i++) {
      const seg = new THREE.Group();
      const baseY = JETPACK_CRUISE_Y - 0.18;
      const deck = new THREE.Mesh(deckGeo, deckNeonMat);
      deck.position.y = baseY;
      const railL = new THREE.Mesh(railGeo, railNeonMat);
      railL.position.set(-3.4, baseY + 0.05, 0);
      const railR = new THREE.Mesh(railGeo, railNeonMat);
      railR.position.set(3.4, baseY + 0.05, 0);
      const arch = new THREE.Mesh(archGeo, railNeonMat);
      arch.position.set(0, baseY + 0.1, -6);
      seg.add(deck, railL, railR, arch);
      seg.position.z = -i * 12;
      seg.frustumCulled = false;
      this.secretRouteGroup.add(seg);
      this.secretRouteArches.push(seg);
    }
    this.root.add(this.secretRouteGroup);
  }

  _initRivalPool() {
    const poleMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.5, roughness: 0.4 })
    );
    for (let i = 0; i < 2; i++) {
      const group = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 3.4, 8), poleMat);
      pole.position.y = 1.7;
      pole.frustumCulled = false;
      const faceMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0xffffff }));
      const board = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.1), faceMat);
      board.position.y = 3.1;
      board.frustumCulled = false;
      group.add(pole, board);
      group.visible = false;
      group.frustumCulled = false;
      this.root.add(group);
      this.rivalPool.push({ group, faceMat, inUse: false });
    }
  }

  _initCoinPool() {
    // 1. Stamped inner coin medallion (grooved rim + embossed star caps)
    const coinGeo = new THREE.CylinderGeometry(0.39, 0.39, 0.095, 24);
    coinGeo.rotateX(Math.PI / 2);
    this.coinMesh = new THREE.InstancedMesh(
      coinGeo,
      [this.materials.coinRim, this.materials.coinFace, this.materials.coinFace],
      MAX_COINS
    );
    this.coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coinMesh.frustumCulled = false;
    this.root.add(this.coinMesh);

    // 2. Real 3D beveled outer gold rim collar
    const bevelGeo = new THREE.TorusGeometry(0.375, 0.048, 10, 24);
    this.coinBevelMesh = new THREE.InstancedMesh(bevelGeo, this.materials.coinBevel, MAX_COINS);
    this.coinBevelMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coinBevelMesh.frustumCulled = false;
    this.root.add(this.coinBevelMesh);

    // 3. Additive 4-point star sparkle flare twinkling across coin lines
    const glintGeo = new THREE.PlaneGeometry(0.54, 0.54);
    this.coinGlintMesh = new THREE.InstancedMesh(glintGeo, this.materials.coinGlint, MAX_COINS);
    this.coinGlintMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coinGlintMesh.frustumCulled = false;
    this.root.add(this.coinGlintMesh);

    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_COINS; i++) {
      this.coins.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        phase: i * 0.4,
        magnetized: false,
      });
      this.coinMesh.setMatrixAt(i, zeroMatrix);
      this.coinBevelMesh.setMatrixAt(i, zeroMatrix);
      this.coinGlintMesh.setMatrixAt(i, zeroMatrix);
    }
    this.coinMesh.instanceMatrix.needsUpdate = true;
    this.coinBevelMesh.instanceMatrix.needsUpdate = true;
    this.coinGlintMesh.instanceMatrix.needsUpdate = true;
  }

  _initPowerUpPool() {
    // Shared sculpted geometries for crisp, recognizable 3D power-ups
    const starShape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 0.50 : 0.23;
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = -Math.sin(a) * r;
      if (i === 0) starShape.moveTo(px, py);
      else starShape.lineTo(px, py);
    }
    starShape.closePath();
    const starGeo = new THREE.ExtrudeGeometry(starShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 2,
    });
    starGeo.center();

    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.lineTo(-0.24, 0.16);
    wingShape.lineTo(-0.18, 0.04);
    wingShape.lineTo(-0.30, 0.02);
    wingShape.lineTo(-0.16, -0.06);
    wingShape.lineTo(-0.22, -0.14);
    wingShape.lineTo(0, -0.08);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.04,
      bevelEnabled: true,
      bevelThickness: 0.01,
      bevelSize: 0.01,
      bevelSegments: 1,
    });
    wingGeo.center();

    for (let i = 0; i < 8; i++) {
      const group = new THREE.Group();
      group.visible = false;

      // Ground contact shadow + ambient glow beneath floating power-up
      const shadowGeo = new THREE.PlaneGeometry(1.35, 1.35);
      shadowGeo.rotateX(-Math.PI / 2);
      const groundShadow = new THREE.Mesh(shadowGeo, this.materials.contactShadow);
      groundShadow.position.set(0, -0.89, 0);
      groundShadow.frustumCulled = false;

      const glowGeo = new THREE.PlaneGeometry(1.5, 1.5);
      glowGeo.rotateX(-Math.PI / 2);
      const groundGlow = new THREE.Mesh(glowGeo, this.materials.pickupGroundGlow.clone());
      groundGlow.position.set(0, -0.87, 0);
      groundGlow.frustumCulled = false;
      group.add(groundShadow, groundGlow);

      const spinGroup = new THREE.Group();
      spinGroup.frustumCulled = false;
      group.add(spinGroup);

      // Glowing pedestal aura ring
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.60, 0.048, 8, 24),
        applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0xffffff }))
      );
      ring.frustumCulled = false;
      spinGroup.add(ring);

      const models = {};

      // 1. Real U-Shaped Horseshoe Magnet (curved red body + white stripe + shiny steel pole tips + wave arcs)
      const magGroup = new THREE.Group();
      const magRedMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({
          color: 0xef233c,
          emissive: 0x9b1224,
          emissiveIntensity: 0.35,
          roughness: 0.3,
          metalness: 0.25,
        })
      );
      const magWhiteMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 })
      );
      const magSteelMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({
          color: 0xf1f5f9,
          metalness: 0.85,
          roughness: 0.15,
          envMapIntensity: 1.8,
        })
      );
      const magArcMat = applyHorizonCurve(
        new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.85 })
      );

      // Curved bottom U arch
      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(0.24, 0.088, 12, 22, Math.PI),
        magRedMat
      );
      arch.rotation.z = Math.PI;
      arch.position.y = -0.05;

      // Cylindrical vertical legs + white separator rings + shiny silver pole tips
      const legGeo = new THREE.CylinderGeometry(0.088, 0.088, 0.22, 14);
      const colGeo = new THREE.CylinderGeometry(0.092, 0.092, 0.045, 14);
      const tipGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.16, 14);

      const legL = new THREE.Mesh(legGeo, magRedMat);
      legL.position.set(-0.24, 0.06, 0);
      const legR = new THREE.Mesh(legGeo, magRedMat);
      legR.position.set(0.24, 0.06, 0);

      const colL = new THREE.Mesh(colGeo, magWhiteMat);
      colL.position.set(-0.24, 0.18, 0);
      const colR = new THREE.Mesh(colGeo, magWhiteMat);
      colR.position.set(0.24, 0.18, 0);

      const tipL = new THREE.Mesh(tipGeo, magSteelMat);
      tipL.position.set(-0.24, 0.28, 0);
      const tipR = new THREE.Mesh(tipGeo, magSteelMat);
      tipR.position.set(0.24, 0.28, 0);

      // Magnetic attraction wave arcs floating above the poles
      const wave1 = new THREE.Mesh(
        new THREE.TorusGeometry(0.18, 0.018, 6, 14, Math.PI * 0.7),
        magArcMat
      );
      wave1.position.set(0, 0.36, 0);
      wave1.rotation.z = Math.PI * 0.15;
      const wave2 = new THREE.Mesh(
        new THREE.TorusGeometry(0.28, 0.016, 6, 16, Math.PI * 0.6),
        magArcMat
      );
      wave2.position.set(0, 0.40, 0);
      wave2.rotation.z = Math.PI * 0.2;

      magGroup.rotation.z = -0.22; // Slight iconic angle
      magGroup.add(arch, legL, legR, colL, colR, tipL, tipR, wave1, wave2);
      models.magnet = magGroup;

      // 2. Sculpted Twin-Turbine Jetpack
      const jetGroup = new THREE.Group();
      const jetOrangeMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({
          color: 0xff8c00,
          emissive: 0x994500,
          emissiveIntensity: 0.32,
          roughness: 0.32,
          metalness: 0.3,
        })
      );
      const jetTrimMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({ color: 0xef233c, roughness: 0.4 })
      );
      const jetMetalMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.8, roughness: 0.2 })
      );
      const jetFlameMat = applyHorizonCurve(
        new THREE.MeshBasicMaterial({ color: 0xffe066 })
      );

      const tL = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.34, 6, 12), jetOrangeMat);
      tL.position.set(-0.15, 0.04, 0);
      const tR = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.34, 6, 12), jetOrangeMat);
      tR.position.set(0.15, 0.04, 0);

      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.12), jetMetalMat);
      brace.position.set(0, 0.06, -0.02);

      const coneL = new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.16, 10), jetTrimMat);
      coneL.position.set(-0.15, 0.32, 0);
      const coneR = new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.16, 10), jetTrimMat);
      coneR.position.set(0.15, 0.32, 0);

      const nozL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.095, 0.10, 10), jetMetalMat);
      nozL.position.set(-0.15, -0.22, 0);
      const nozR = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.095, 0.10, 10), jetMetalMat);
      nozR.position.set(0.15, -0.22, 0);

      const fL = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.20, 8), jetFlameMat);
      fL.rotation.x = Math.PI;
      fL.position.set(-0.15, -0.36, 0);
      const fR = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.20, 8), jetFlameMat);
      fR.rotation.x = Math.PI;
      fR.position.set(0.15, -0.36, 0);

      jetGroup.add(tL, tR, brace, coneL, coneR, nozL, nozR, fL, fR);
      models.jetpack = jetGroup;

      // 3. Winged Jump-Boost High-Top Sneaker
      const shoeGroup = new THREE.Group();
      const shoeBodyMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({
          color: 0x10b981,
          emissive: 0x059669,
          emissiveIntensity: 0.32,
          roughness: 0.35,
        })
      );
      const soleWhiteMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
      );
      const wingGoldMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({
          color: 0xfde047,
          emissive: 0xca8a04,
          emissiveIntensity: 0.3,
          roughness: 0.25,
        })
      );

      // Curved rounded toe + foot base
      const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.26, 6, 12), shoeBodyMat);
      foot.rotation.x = Math.PI / 2;
      foot.scale.set(1.02, 1, 0.85);
      foot.position.set(0, -0.02, 0);

      // High-top ankle collar
      const ankle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.135, 0.145, 0.22, 12),
        shoeBodyMat
      );
      ankle.position.set(0, 0.13, 0.08);
      const ankleTrim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.142, 0.142, 0.055, 12),
        wingGoldMat
      );
      ankleTrim.position.set(0, 0.22, 0.08);

      // Thick springy midsole
      const sole = new THREE.Mesh(new THREE.CapsuleGeometry(0.155, 0.28, 6, 12), soleWhiteMat);
      sole.rotation.x = Math.PI / 2;
      sole.scale.set(1.06, 1, 0.38);
      sole.position.set(0, -0.14, 0);

      // Feathered jump wings on both sides
      const wingL = new THREE.Mesh(wingGeo, wingGoldMat);
      wingL.position.set(-0.22, 0.14, 0.08);
      wingL.rotation.set(0.15, 0.35, -0.2);
      const wingR = new THREE.Mesh(wingGeo, wingGoldMat);
      wingR.scale.x = -1;
      wingR.position.set(0.22, 0.14, 0.08);
      wingR.rotation.set(0.15, -0.35, 0.2);

      shoeGroup.rotation.y = 0.45;
      shoeGroup.add(foot, ankle, ankleTrim, sole, wingL, wingR);
      models.sneakers = shoeGroup;

      // 4. Real 2X Star Multiplier (5-Point Gold Star + bold "2X" badge!)
      const multGroup = new THREE.Group();
      const starGoldMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({
          color: 0xffd700,
          emissive: 0xc27803,
          emissiveIntensity: 0.32,
          metalness: 0.85,
          roughness: 0.18,
          envMapIntensity: 1.9,
        })
      );
      const badgeFaceMat = applyHorizonCurve(
        new THREE.MeshBasicMaterial({ map: this.textures.badge2x })
      );
      const badgeEdgeMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({ color: 0xfde047, metalness: 0.8, roughness: 0.2 })
      );

      const starMesh = new THREE.Mesh(starGeo, starGoldMat);
      const badgeDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, 0.22, 20),
        [badgeEdgeMat, badgeFaceMat, badgeFaceMat]
      );
      badgeDisc.rotation.x = Math.PI / 2;
      multGroup.add(starMesh, badgeDisc);
      models.multiplier = multGroup;

      // 5. Gleaming Beveled Subway Key
      const keyGroup = new THREE.Group();
      const keyMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0284c7,
          emissiveIntensity: 0.45,
          metalness: 0.78,
          roughness: 0.16,
          envMapIntensity: 1.8,
        })
      );
      const bow = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.062, 10, 18), keyMat);
      bow.position.y = 0.20;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.42, 10), keyMat);
      shaft.position.y = -0.10;
      const tooth1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.10, 4, 8), keyMat);
      tooth1.rotation.z = Math.PI / 2;
      tooth1.position.set(0.09, -0.24, 0);
      const tooth2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.034, 0.07, 4, 8), keyMat);
      tooth2.rotation.z = Math.PI / 2;
      tooth2.position.set(0.07, -0.13, 0);
      keyGroup.add(bow, shaft, tooth1, tooth2);
      keyGroup.rotation.z = -0.35;
      models.key = keyGroup;

      // 6. Shimmering Diamond Jackpot Gem
      const jackpotGroup = new THREE.Group();
      const gemMat = applyHorizonCurve(
        new THREE.MeshStandardMaterial({
          color: 0xa855f7,
          emissive: 0x9333ea,
          emissiveIntensity: 0.55,
          metalness: 0.72,
          roughness: 0.14,
          envMapIntensity: 2.2,
        })
      );
      const gemMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), gemMat);
      const gemBand = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.036, 8, 24), wingGoldMat);
      gemBand.rotation.x = Math.PI / 2;
      jackpotGroup.add(gemMesh, gemBand);
      models.jackpot = jackpotGroup;

      for (const m of Object.values(models)) {
        m.traverse((child) => {
          if (child.isMesh) child.frustumCulled = false;
        });
        m.visible = false;
        spinGroup.add(m);
      }

      group.frustumCulled = false;
      this.root.add(group);
      this.powerUpPool.push({ group, spinGroup, ring, groundGlow, models, inUse: false });
    }
  }

  _initWordLetterPool() {
    const discGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.14, 24);
    discGeo.rotateX(Math.PI / 2);
    const rimGeo = new THREE.TorusGeometry(0.46, 0.055, 8, 24);
    const rimMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({
        color: 0xfde047,
        emissive: 0xc27803,
        emissiveIntensity: 0.42,
        metalness: 0.85,
        roughness: 0.18,
      })
    );
    const haloMat = applyHorizonCurve(
      new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.9 })
    );

    for (let i = 0; i < 6; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const shadowGeo = new THREE.PlaneGeometry(1.3, 1.3);
      shadowGeo.rotateX(-Math.PI / 2);
      const groundShadow = new THREE.Mesh(shadowGeo, this.materials.contactShadow);
      groundShadow.position.set(0, -0.94, 0);
      groundShadow.frustumCulled = false;
      group.add(groundShadow);

      const spinGroup = new THREE.Group();
      const faceMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0xffffff }));
      const disc = new THREE.Mesh(discGeo, [rimMat, faceMat, faceMat]);
      const rim = new THREE.Mesh(rimGeo, rimMat);
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.60, 0.04, 8, 24), haloMat);
      disc.frustumCulled = false;
      rim.frustumCulled = false;
      halo.frustumCulled = false;
      spinGroup.add(disc, rim, halo);
      group.add(spinGroup);

      group.frustumCulled = false;
      this.root.add(group);
      this.wordLetterPool.push({ group, spinGroup, faceMat, inUse: false });
    }
  }

  _acquireWordLetter(char) {
    for (const item of this.wordLetterPool) {
      if (!item.inUse) {
        if (!this.wordTextureCache.has(char)) {
          this.wordTextureCache.set(char, createWordLetterTexture(char));
        }
        item.faceMat.map = this.wordTextureCache.get(char);
        item.faceMat.needsUpdate = true;
        item.inUse = true;
        item.group.visible = true;
        return item;
      }
    }
    return null;
  }

  _releaseAllWordLetters() {
    for (const w of this.activeWordLetters) {
      w.poolItem.inUse = false;
      w.poolItem.group.visible = false;
    }
    this.activeWordLetters.length = 0;
  }

  _releaseAllVaults() {
    for (const v of this.activeVaults) {
      v.poolItem.inUse = false;
      v.poolItem.group.visible = false;
    }
    this.activeVaults.length = 0;
  }

  _releaseAllRivals() {
    for (const r of this.activeRivals) {
      r.poolItem.inUse = false;
      r.poolItem.group.visible = false;
    }
    this.activeRivals.length = 0;
  }

  _spawnRivalBanner(title, sub, targetDist, kind) {
    const slot = this.rivalPool.find((r) => !r.inUse);
    if (!slot) return;
    const key = `${title}|${sub}`;
    if (!this.rivalTextureCache.has(key)) {
      if (this.rivalTextureCache.size >= 24) {
        const oldestKey = this.rivalTextureCache.keys().next().value;
        const oldTex = this.rivalTextureCache.get(oldestKey);
        oldTex?.dispose?.();
        this.rivalTextureCache.delete(oldestKey);
      }
      this.rivalTextureCache.set(key, createRivalBannerTexture(title, sub));
    }
    slot.faceMat.map = this.rivalTextureCache.get(key);
    slot.faceMat.needsUpdate = true;
    slot.inUse = true;
    slot.group.visible = true;
    const x = -4.6;
    const z = -90;
    slot.group.position.set(x, 0, z);
    this.activeRivals.push({ title, sub, kind, targetDist, passed: false, z, poolItem: slot });
  }

  /**
   * Resets all chunks, pooled obstacles, coins, power-ups, vaults, and Word Hunt tokens.
   */
  reset() {
    this._releaseAllObstacles();
    this._releaseAllPowerUps();
    this._releaseAllWordLetters();
    this._releaseAllVaults();
    this._releaseAllRivals();
    if (this.rivalTextureCache.size > 24) {
      for (const tex of this.rivalTextureCache.values()) tex?.dispose?.();
      this.rivalTextureCache.clear();
    }
    for (const c of this.coins) {
      c.active = false;
      c.magnetized = false;
    }

    this.difficulty = computeDynamicDifficulty({ distance: 0, runTime: 0, runMode: this.runMode });
    this.chunksSpawned = 0;
    this.safeLane = 0;
    this.movingCooldownByLane = { '-1': 0, '0': 0, '1': 0 };
    this.jetpackCoinCooldown = 0;
    this.powerUpSpawnCooldown = 1;
    this.wordSpawnCooldown = 1;
    this.vaultSpawnCooldown = this.runMode === 'coin_rush' ? 3 : 6;
    this.secretRouteRemaining = 0;
    this.secretRouteCollectCooldown = 0;
    if (this.secretRouteGroup) this.secretRouteGroup.visible = false;
    this.bestBannerSpawned = false;
    this.nextRivalMark = 450;

    for (let i = 0; i < NUM_CHUNKS; i++) {
      const chunk = this.chunks[i];
      chunk.z = -i * CHUNK_LENGTH;
      chunk.group.position.z = chunk.z;
      // Leave chunk 0 completely clear near player spawn, start obstacles from chunk 1+
      if (i >= 1) {
        this._populateChunk(chunk.z, i === 1);
      } else {
        // Starter guidance coin line in center lane
        this._spawnCoinLine(0, 0.65, -8, -28, 5);
      }
      this.chunksSpawned++;
    }
    this._syncCoinMatrices(0);
  }

  dispose() {
    disposeWorldTextures(this.textures);
    if (this.rivalTextureCache) {
      for (const tex of this.rivalTextureCache.values()) tex?.dispose?.();
      this.rivalTextureCache.clear();
    }
    this.root?.traverse?.((obj) => {
      obj.geometry?.dispose?.();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m?.dispose?.());
      } else {
        obj.material?.dispose?.();
      }
    });
  }

  _releaseAllObstacles() {
    for (const obs of this.activeObstacles) {
      obs.poolItem.inUse = false;
      obs.poolItem.group.visible = false;
      if (obs.poolItem.rampGroup) obs.poolItem.rampGroup.visible = false;
    }
    this.activeObstacles.length = 0;
  }

  _releaseAllPowerUps() {
    for (const p of this.activePowerUps) {
      p.poolItem.inUse = false;
      p.poolItem.group.visible = false;
    }
    this.activePowerUps.length = 0;
  }

  _acquireObstacle(type) {
    const pool = this.obstaclePool[type];
    for (const item of pool) {
      if (!item.inUse) {
        item.inUse = true;
        item.group.visible = true;
        return item;
      }
    }
    return null;
  }

  _acquirePowerUp(type) {
    for (const item of this.powerUpPool) {
      if (!item.inUse) {
        item.inUse = true;
        item.group.visible = true;
        for (const [k, m] of Object.entries(item.models)) {
          m.visible = k === type;
        }
        const ringColor =
          type === 'magnet'
            ? 0xff4d6d
            : type === 'jetpack'
              ? 0xff9f1c
              : type === 'sneakers'
                ? 0x38ef7d
                : type === 'key'
                  ? 0x60a5fa
                  : type === 'jackpot'
                    ? 0xc084fc
                    : 0x38bdf8;
        item.ring.material.color.setHex(ringColor);
        item.groundGlow?.material.color.setHex(ringColor);
        return item;
      }
    }
    return null;
  }

  /**
   * Spawns a straight or arched coin line into the coin pool.
   */
  _spawnCoinLine(lane, baseY, startZ, endZ, count, arcPeak = 0) {
    const x = lane * LANE_WIDTH;
    for (let i = 0; i < count; i++) {
      const slot = this.coins.find((c) => !c.active);
      if (!slot) return;
      const t = count === 1 ? 0.5 : i / (count - 1);
      const z = THREE.MathUtils.lerp(startZ, endZ, t);
      const y = baseY + (arcPeak > 0 ? Math.sin(t * Math.PI) * arcPeak : 0);
      slot.active = true;
      slot.magnetized = false;
      slot.x = x;
      slot.y = y;
      slot.z = z;
    }
  }

  /**
   * Spawns airborne coin arcs while Jetpack is active.
   */
  spawnJetpackCoins() {
    const lanes = [-1, 0, 1];
    const chosen = lanes[Math.floor(Math.random() * lanes.length)];
    this._spawnCoinLine(chosen, JETPACK_CRUISE_Y + 0.65, -36, -68, 9, 0.3);
  }

  /**
   * Activates the pooled Secret Route skyway environment and spawns multi-lane hidden collectibles.
   * @param {number} duration
   */
  activateSecretRoute(duration = 5.5) {
    this.secretRouteRemaining = Math.max(this.secretRouteRemaining, duration);
    this.secretRouteCollectCooldown = 1.0;
    if (this.secretRouteGroup) {
      this.secretRouteGroup.visible = true;
      for (let i = 0; i < this.secretRouteArches.length; i++) {
        this.secretRouteArches[i].position.z = -i * 12;
      }
    }
    this._spawnSecretCollectibles();
  }

  _spawnSecretCollectibles() {
    const skyY = JETPACK_CRUISE_Y + 0.65;
    const offset = Math.floor(Math.random() * 3) - 1;
    for (const lane of [-1, 0, 1]) {
      const startZ = -22 - (lane + 1) * 14;
      this._spawnCoinLine(lane, skyY, startZ, startZ - 14, 5, 0.28);
    }
    const specialLane = offset;
    const bonusType = Math.random() < 0.45 ? 'key' : 'jackpot';
    const item = this._acquirePowerUp(bonusType);
    if (item) {
      const pX = specialLane * LANE_WIDTH;
      const pZ = -48;
      item.group.position.set(pX, skyY + 0.25, pZ);
      this.activePowerUps.push({ type: bonusType, x: pX, y: skyY + 0.25, z: pZ, poolItem: item });
    }
  }

  /**
   * Clears obstacles near the player (used on Hoverboard explosion or Revive).
   * @param {number} maxAbsZ
   */
  clearObstaclesNear(maxAbsZ = 28) {
    for (let i = this.activeObstacles.length - 1; i >= 0; i--) {
      const obs = this.activeObstacles[i];
      if (obs.z - obs.halfD < maxAbsZ && obs.z + obs.halfD > -maxAbsZ) {
        obs.poolItem.inUse = false;
        obs.poolItem.group.visible = false;
        if (obs.poolItem.rampGroup) obs.poolItem.rampGroup.visible = false;
        this.activeObstacles.splice(i, 1);
      }
    }
  }

  /**
   * Populates a recycled chunk at `chunkCenterZ` using distinct solvable patterns.
   */
  _populateChunk(chunkCenterZ, isWarmUp = false) {
    // Decrement moving-train cooldown per lane
    for (const l of [-1, 0, 1]) {
      this.movingCooldownByLane[l] = Math.max(0, this.movingCooldownByLane[l] - 1);
    }

    // Choose safe lane either keeping current or shifting by at most 1 lane (guaranteed reachable!)
    const prevSafe = this.safeLane;
    const shiftChoices = prevSafe === -1 ? [-1, 0] : prevSafe === 1 ? [0, 1] : [-1, 0, 1];
    const safeLane = shiftChoices[Math.floor(Math.random() * shiftChoices.length)];
    this.safeLane = safeLane;
    const otherLanes = [-1, 0, 1].filter((l) => l !== safeLane);

    // Pick pattern index progressively based on Dynamic Difficulty & active Run Mode
    const diff = this.difficulty || computeDynamicDifficulty({ distance: 0, runMode: this.runMode });
    let pattern;
    if (isWarmUp) {
      pattern = 0;
    } else {
      const pool = diff.allowedPatterns || [0, 1, 2];
      pattern = pool[Math.floor(Math.random() * pool.length)];
    }

    const chunkObstacles = [];

    // Helper to add obstacle into activeObstacles
    const placeObstacle = (type, lane, z, options = {}) => {
      const poolItem = this._acquireObstacle(type);
      if (!poolItem) return null;

      const x = lane * LANE_WIDTH;
      poolItem.group.position.set(x, 0, z);

      let halfW = 1.08;
      let halfD = 0.24;
      let minY = 0;
      let maxY = 1.1;
      let hasRamp = false;
      let extraSpeed = 0;

      if (type === 'stationaryTrain') {
        halfW = TRAIN_WIDTH * 0.5;
        halfD = TRAIN_LENGTH * 0.5;
        maxY = TRAIN_HEIGHT;
        hasRamp = Boolean(options.hasRamp);
        if (poolItem.rampGroup) poolItem.rampGroup.visible = hasRamp;
      } else if (type === 'movingTrain') {
        halfW = TRAIN_WIDTH * 0.5;
        halfD = TRAIN_LENGTH * 0.5;
        maxY = TRAIN_HEIGHT;
        extraSpeed = options.extraSpeed ?? diff.movingTrainExtraSpeed ?? 13.5;
      } else if (type === 'lowBarrier') {
        halfW = 1.08;
        halfD = 0.21;
        minY = 0;
        maxY = 1.10;
      } else if (type === 'highBarrier') {
        halfW = 1.07;
        halfD = 0.21;
        minY = 0.96;
        maxY = 2.45;
      } else if (type === 'doubleBarrier') {
        halfW = 1.09;
        halfD = 0.25;
        minY = 0;
        maxY = 2.50;
      } else if (type === 'railGrind') {
        halfW = 0.42;
        halfD = RAIL_GRIND_LENGTH * 0.5;
        minY = 0;
        maxY = RAIL_GRIND_HEIGHT;
      } else if (type === 'mysteryGate') {
        halfW = 1.06;
        halfD = 0.22;
        minY = 0;
        maxY = 1.18;
      }

      const obs = {
        type,
        lane,
        x,
        z,
        halfW,
        halfD,
        minY,
        maxY,
        hasRamp,
        extraSpeed,
        stumbled: false,
        closeCallAwarded: false,
        gateBonusPending: false,
        poolItem,
      };
      this.activeObstacles.push(obs);
      chunkObstacles.push(obs);
      return obs;
    };

    const trainExtraSpeed = diff.movingTrainExtraSpeed ?? 13.5;
    const trainLaneCooldown = Math.max(1, diff.movingCooldown ?? 2);

    // Helper to check whether an oncoming moving train can spawn cleanly in `lane`
    // without overtaking any existing static obstacle in front of it before reaching z=0.
    const canSpawnMovingInLane = (lane) => {
      if (this.movingCooldownByLane[lane] > 0) return false;
      return !this.activeObstacles.some((o) => o.lane === lane && o.z < -78);
    };

    const zFront = chunkCenterZ + 9.5;
    const zMid = chunkCenterZ - 1.5;
    const zBack = chunkCenterZ - 12.5;

    if (pattern === 0) {
      // Warm-up / Slalom jump & roll barriers + optional single ramp train
      placeObstacle('lowBarrier', safeLane, zFront);
      this._spawnCoinLine(safeLane, 0.72, zFront + 3.2, zFront - 3.2, 5, 1.35);

      placeObstacle('highBarrier', otherLanes[0], zMid);
      this._spawnCoinLine(otherLanes[0], 0.52, zMid + 3.5, zMid - 3.5, 5);

      if (!isWarmUp) {
        placeObstacle('stationaryTrain', otherLanes[1], zMid, { hasRamp: true });
        this._spawnCoinLine(otherLanes[1], TRAIN_HEIGHT + 0.65, zMid + 5.5, zMid - 5.5, 5);
      } else {
        placeObstacle('lowBarrier', otherLanes[1], zBack);
      }
    } else if (pattern === 1) {
      // Climbable Ramp Train along safeLane + double/low barriers beside it
      placeObstacle('stationaryTrain', safeLane, zMid, { hasRamp: true });
      // Guiding coins up the ramp and along the roof!
      const rampStartZ = zMid + TRAIN_LENGTH * 0.5 + RAMP_LENGTH;
      const rampEndZ = zMid + TRAIN_LENGTH * 0.5;
      for (let k = 0; k < 4; k++) {
        const t = k / 3;
        const cz = THREE.MathUtils.lerp(rampStartZ - 0.5, rampEndZ, t);
        const cy = THREE.MathUtils.lerp(0.65, TRAIN_HEIGHT + 0.65, t);
        this._spawnCoinLine(safeLane, cy, cz, cz, 1);
      }
      this._spawnCoinLine(safeLane, TRAIN_HEIGHT + 0.65, zMid + 4.5, zMid - 5.5, 5);

      placeObstacle('doubleBarrier', otherLanes[0], zFront);
      placeObstacle('highBarrier', otherLanes[1], zBack);
      this._spawnCoinLine(otherLanes[1], 0.52, zBack + 3.5, zBack - 3.5, 4);
    } else if (pattern === 2) {
      // Twin stationary trains + safe roll-under alley
      placeObstacle('highBarrier', safeLane, zMid);
      this._spawnCoinLine(safeLane, 0.52, zMid + 6, zMid - 6, 6);

      placeObstacle('stationaryTrain', otherLanes[0], zMid, { hasRamp: true });
      placeObstacle('stationaryTrain', otherLanes[1], zMid, { hasRamp: false });
      this._spawnCoinLine(otherLanes[0], TRAIN_HEIGHT + 0.65, zMid + 5, zMid - 5, 5);
    } else if (pattern === 3) {
      // Oncoming Express Train in one non-safe lane, ramp train in the other, safe open/low jump
      const movingLane = otherLanes[0];
      if (canSpawnMovingInLane(movingLane)) {
        placeObstacle('movingTrain', movingLane, zBack - 4, { extraSpeed: trainExtraSpeed });
        this.movingCooldownByLane[movingLane] = trainLaneCooldown;
      } else {
        placeObstacle('doubleBarrier', movingLane, zMid);
      }
      placeObstacle('stationaryTrain', otherLanes[1], zMid, { hasRamp: true });
      placeObstacle('lowBarrier', safeLane, zBack);
      this._spawnCoinLine(safeLane, 0.72, zFront, zMid + 2, 4);
      this._spawnCoinLine(safeLane, 0.72, zBack + 3.2, zBack - 3.2, 5, 1.35);
    } else if (pattern === 4) {
      // Zig-zag Double Barrier Gauntlet (forces clean lane swaps!)
      placeObstacle('doubleBarrier', otherLanes[0], zFront);
      placeObstacle('doubleBarrier', otherLanes[1], zFront);
      this._spawnCoinLine(safeLane, 0.65, zFront + 3, zFront - 3, 4);

      // Next row forces shifting to otherLanes[0]
      placeObstacle('doubleBarrier', safeLane, zBack);
      placeObstacle('highBarrier', otherLanes[1], zBack);
      this._spawnCoinLine(otherLanes[0], 0.65, zBack + 4, zBack - 4, 5);
      this.safeLane = otherLanes[0];
    } else if (pattern === 5) {
      // Rooftop Hop & Express Split
      placeObstacle('stationaryTrain', safeLane, zFront - 2, { hasRamp: true });
      this._spawnCoinLine(safeLane, TRAIN_HEIGHT + 0.65, zFront + 3, zFront - 7, 5);

      const moveLane = otherLanes[1];
      if (canSpawnMovingInLane(moveLane)) {
        placeObstacle('movingTrain', moveLane, zBack - 5, { extraSpeed: trainExtraSpeed + 0.8 });
        this.movingCooldownByLane[moveLane] = trainLaneCooldown;
      } else {
        placeObstacle('lowBarrier', moveLane, zMid);
      }
      placeObstacle('lowBarrier', otherLanes[0], zBack);
    } else if (pattern === 6) {
      // Pattern 6: High-speed obstacle medley with guaranteed clean coin sprint
      this._spawnCoinLine(safeLane, 0.65, zFront + 3, zBack - 4, 8);
      placeObstacle('highBarrier', safeLane, zMid);
      placeObstacle('doubleBarrier', otherLanes[0], zFront);
      placeObstacle('stationaryTrain', otherLanes[1], zMid, { hasRamp: true });
      placeObstacle('lowBarrier', otherLanes[0], zBack);
    } else if (pattern === 7) {
      // Pattern 7: Elevated Rail Grind & Mid-Chunk Track Switch
      placeObstacle('railGrind', safeLane, zFront - 1);
      this._spawnCoinLine(safeLane, RAIL_GRIND_HEIGHT + 0.68, zFront + 4, zFront - 6, 6);

      placeObstacle('railGrind', otherLanes[0], zBack + 1);
      this._spawnCoinLine(otherLanes[0], RAIL_GRIND_HEIGHT + 0.68, zBack + 6, zBack - 4, 6);
      placeObstacle('lowBarrier', otherLanes[1], zMid);
      this.safeLane = otherLanes[0];
    } else {
      // Pattern 8: Timed Flashing Mystery Station Gate + Side Grind / Barrier
      placeObstacle('mysteryGate', safeLane, zMid);
      this._spawnCoinLine(safeLane, 0.68, zFront, zBack, 7);
      placeObstacle('railGrind', otherLanes[0], zMid);
      this._spawnCoinLine(otherLanes[0], RAIL_GRIND_HEIGHT + 0.68, zMid + 4, zMid - 4, 5);
      placeObstacle('highBarrier', otherLanes[1], zBack);
    }

    // Validate chunk solvability: never leave any row completely sealed by impassable walls
    const check = validateChunkLayout(chunkObstacles, chunkCenterZ);
    if (!check.valid) {
      for (let i = chunkObstacles.length - 1; i >= 0; i--) {
        const obs = chunkObstacles[i];
        if (obs.lane === safeLane && (obs.type === 'doubleBarrier' || obs.type === 'movingTrain')) {
          obs.poolItem.inUse = false;
          obs.poolItem.group.visible = false;
          const activeIdx = this.activeObstacles.indexOf(obs);
          if (activeIdx >= 0) this.activeObstacles.splice(activeIdx, 1);
          chunkObstacles.splice(i, 1);
        }
      }
    }

    // Coin Rush mode adds extra coin streams across adjacent open lanes!
    if (this.runMode === 'coin_rush' && !isWarmUp) {
      this._spawnCoinLine(otherLanes[0], 0.68, zFront + 2, zBack - 2, 7);
    }

    // Secret Bonus Vault portal (rare shortcut into high-density coin / jetpack tunnel)
    this.vaultSpawnCooldown--;
    if (!isWarmUp && this.vaultSpawnCooldown <= 0) {
      const vaultSlot = this.vaultPool.find((v) => !v.inUse);
      if (vaultSlot) {
        const vx = safeLane * LANE_WIDTH;
        const vz = zFront + 3.2;
        vaultSlot.inUse = true;
        vaultSlot.group.visible = true;
        vaultSlot.group.position.set(vx, 0, vz);
        this.activeVaults.push({ x: vx, z: vz, poolItem: vaultSlot });
        this.vaultSpawnCooldown = this.runMode === 'coin_rush' ? 4 : 7;
      }
    }

    // Power-up, Key, or Jackpot pickup spawn
    this.powerUpSpawnCooldown--;
    if (!isWarmUp && this.powerUpSpawnCooldown <= 0) {
      const jackpotChance = this.runMode === 'coin_rush' ? 0.34 : 0.14;
      const r = Math.random();
      const type =
        r < jackpotChance
          ? 'jackpot'
          : r < jackpotChance + 0.18
            ? 'key'
            : POWERUP_TYPES[Math.floor(Math.random() * 4)];
      const poolItem = this._acquirePowerUp(type);
      if (poolItem) {
        // Place cleanly on open ground or above a low barrier/train roof in safeLane
        const pZ = zBack - 4.5;
        const pX = this.safeLane * LANE_WIDTH;
        const pY = 0.95;
        poolItem.group.position.set(pX, pY, pZ);
        this.activePowerUps.push({
          type,
          x: pX,
          y: pY,
          z: pZ,
          poolItem,
        });
        this.powerUpSpawnCooldown = 2 + Math.floor(Math.random() * 2);
      }
    }

    // Word Hunt daily letter spawn when letters remain uncollected
    this.wordSpawnCooldown--;
    if (!isWarmUp && this.wordSpawnCooldown <= 0 && this.wordHuntState?.word) {
      const missingIndices = [];
      const letters = this.wordHuntState.word.split('');
      for (let li = 0; li < letters.length; li++) {
        if (!this.wordHuntState.collected?.[li]) missingIndices.push(li);
      }
      if (missingIndices.length > 0) {
        const pickIdx = missingIndices[0];
        const char = letters[pickIdx];
        const poolItem = this._acquireWordLetter(char);
        if (poolItem) {
          const wZ = zFront - 3.5;
          const wX = this.safeLane * LANE_WIDTH;
          const wY = 1.0;
          poolItem.group.position.set(wX, wY, wZ);
          this.activeWordLetters.push({
            letterIndex: pickIdx,
            char,
            x: wX,
            y: wY,
            z: wZ,
            poolItem,
          });
          this.wordSpawnCooldown = 2;
        }
      }
    }
  }

  /**
   * Advances all chunks, obstacles, coins, and power-ups toward +Z and recycles passed elements.
   * @param {number} dt
   * @param {number} worldSpeed
   * @param {number} playerX
   * @param {number} playerY
   * @param {boolean} magnetActive
   * @param {boolean} jetpackActive
   */
  update(dt, worldSpeed, playerX, playerY, magnetActive, jetpackActive) {
    const moveZ = worldSpeed * dt;

    // 1. Scroll and recycle environment chunks
    let minChunkZ = Infinity;
    for (const chunk of this.chunks) {
      chunk.z += moveZ;
      if (chunk.z < minChunkZ) minChunkZ = chunk.z;
    }

    for (const chunk of this.chunks) {
      if (chunk.z - CHUNK_LENGTH * 0.5 > RECYCLE_Z) {
        chunk.z = minChunkZ - CHUNK_LENGTH;
        minChunkZ = chunk.z;
        this._populateChunk(chunk.z, false);
        this.chunksSpawned++;
      }
      chunk.group.position.z = chunk.z;
    }

    // 2. Scroll obstacles + update Flashing Mystery Gate timing state
    const gateOpen = Math.floor(performance.now() / 1200) % 2 === 0;
    for (let i = this.activeObstacles.length - 1; i >= 0; i--) {
      const obs = this.activeObstacles[i];
      obs.z += (worldSpeed + obs.extraSpeed) * dt;
      obs.poolItem.group.position.z = obs.z;

      if (obs.type === 'mysteryGate') {
        obs.isOpen = gateOpen;
        obs.poolItem.laserMesh.visible = !gateOpen;
        obs.poolItem.lightMat.color.setHex(gateOpen ? 0x22c55e : 0xf43f5e);
      }

      const tailZ = obs.z - obs.halfD;
      if (tailZ > RECYCLE_Z + 8) {
        obs.poolItem.inUse = false;
        obs.poolItem.group.visible = false;
        if (obs.poolItem.rampGroup) obs.poolItem.rampGroup.visible = false;
        this.activeObstacles.splice(i, 1);
      }
    }

    // 2b. Scroll Secret Vault Portals & Track-Side Rival Markers
    for (let i = this.activeVaults.length - 1; i >= 0; i--) {
      const v = this.activeVaults[i];
      v.z += moveZ;
      v.poolItem.group.position.z = v.z;
      v.poolItem.swirl.rotation.z -= dt * 3.2;
      if (v.z > RECYCLE_Z) {
        v.poolItem.inUse = false;
        v.poolItem.group.visible = false;
        this.activeVaults.splice(i, 1);
      }
    }
    for (let i = this.activeRivals.length - 1; i >= 0; i--) {
      const rv = this.activeRivals[i];
      rv.z += moveZ;
      rv.poolItem.group.position.z = rv.z;
      if (rv.z > RECYCLE_Z) {
        rv.poolItem.inUse = false;
        rv.poolItem.group.visible = false;
        this.activeRivals.splice(i, 1);
      }
    }

    // 2c. Secret Route Sky-Vault neon tunnel scrolling & hidden collectibles
    if (this.secretRouteRemaining > 0) {
      this.secretRouteRemaining = Math.max(0, this.secretRouteRemaining - dt);
      if (this.secretRouteGroup) {
        this.secretRouteGroup.visible = true;
        for (const seg of this.secretRouteArches) {
          seg.position.z += moveZ;
          if (seg.position.z > 14) seg.position.z -= 72;
        }
      }
      this.secretRouteCollectCooldown -= dt;
      if (this.secretRouteCollectCooldown <= 0) {
        this._spawnSecretCollectibles();
        this.secretRouteCollectCooldown = 1.25;
      }
      if (this.secretRouteRemaining <= 0 && this.secretRouteGroup) {
        this.secretRouteGroup.visible = false;
      }
    }

    // 3. Jetpack periodic coin stream
    if (jetpackActive && this.secretRouteRemaining <= 0) {
      this.jetpackCoinCooldown -= dt;
      if (this.jetpackCoinCooldown <= 0) {
        this.spawnJetpackCoins();
        this.jetpackCoinCooldown = 1.1;
      }
    } else {
      this.jetpackCoinCooldown = 0;
    }

    // 4. Scroll coins + Magnet attraction across all 3 lanes
    const now = performance.now() * 0.004;
    for (const c of this.coins) {
      if (!c.active) continue;
      c.z += moveZ;

      if (c.z > 8) {
        c.active = false;
        continue;
      }

      if (magnetActive && c.z > -26 && c.z < 3.5) {
        c.magnetized = true;
      }

      if (c.magnetized) {
        const pullSpeed = Math.max(26, worldSpeed * 1.55);
        const dx = playerX - c.x;
        const dy = playerY + 0.92 - c.y;
        const dz = 0 - c.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        const step = Math.min(dist, pullSpeed * dt);
        // Parabolic upward arc as coins swoop across lanes toward the player
        const arcLift = Math.min(1.5, dist * 0.14) * Math.sin(Math.min(1, dist / 14) * Math.PI);
        c.x += (dx / dist) * step;
        c.y += ((dy + arcLift) / dist) * step;
        c.z += (dz / dist) * step;
      }
    }
    this._syncCoinMatrices(now);

    // 5. Scroll & animate power-up pickups
    for (let i = this.activePowerUps.length - 1; i >= 0; i--) {
      const p = this.activePowerUps[i];
      p.z += moveZ;
      p.poolItem.group.position.z = p.z;
      p.poolItem.group.position.y = p.y;
      if (p.poolItem.spinGroup) {
        p.poolItem.spinGroup.position.y = Math.sin(now * 1.4 + i) * 0.14;
        p.poolItem.spinGroup.rotation.y += dt * 2.4;
      }

      if (p.z > 10) {
        p.poolItem.inUse = false;
        p.poolItem.group.visible = false;
        this.activePowerUps.splice(i, 1);
      }
    }

    // 6. Scroll & animate Word Hunt daily letter medallions
    for (let i = this.activeWordLetters.length - 1; i >= 0; i--) {
      const w = this.activeWordLetters[i];
      w.z += moveZ;
      w.poolItem.group.position.z = w.z;
      w.poolItem.group.position.y = w.y;
      w.poolItem.spinGroup.position.y = Math.sin(now * 1.7 + i) * 0.16;
      w.poolItem.spinGroup.rotation.y += dt * 2.8;

      if (w.z > 10) {
        w.poolItem.inUse = false;
        w.poolItem.group.visible = false;
        this.activeWordLetters.splice(i, 1);
      }
    }

    // 7. Distant parallax monorails & blinking trackside signals + oncoming telegraph pulse
    const minLoopZ = -(CHUNK_LENGTH * NUM_CHUNKS) + 20;
    for (const mr of this.parallaxMonorails) {
      mr.z += mr.speed * dt;
      if (mr.z > RECYCLE_Z + 12) mr.z = minLoopZ;
      else if (mr.z < minLoopZ - 12) mr.z = RECYCLE_Z;
      mr.group.position.z = mr.z;
    }

    const pulseWave = 0.55 + 0.45 * Math.sin(now * 2.6);
    this.materials.expressTelegraph.opacity = 0.35 + pulseWave * 0.52;
    const blinkPhase = Math.floor(now * 0.65) % 2;
    for (let si = 0; si < this.signalLightsGreen.length; si++) {
      const greenOn = (si + blinkPhase) % 2 === 0;
      this.signalLightsGreen[si].visible = greenOn;
      this.signalLightsRed[si].visible = !greenOn;
    }
  }

  _syncCoinMatrices(timePhase) {
    const dummy = this.coinDummy;
    for (let i = 0; i < MAX_COINS; i++) {
      const c = this.coins[i];
      if (!c.active) {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        this.coinMesh.setMatrixAt(i, dummy.matrix);
        this.coinBevelMesh.setMatrixAt(i, dummy.matrix);
        this.coinGlintMesh.setMatrixAt(i, dummy.matrix);
        continue;
      }

      const bobY = c.y + Math.sin(timePhase + c.phase) * 0.085;
      const spinY = timePhase * 1.25 + c.phase;

      dummy.position.set(c.x, bobY, c.z);
      dummy.rotation.set(0, spinY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      this.coinMesh.setMatrixAt(i, dummy.matrix);
      this.coinBevelMesh.setMatrixAt(i, dummy.matrix);

      // Twinkling 4-point star flare near top-right rim of coin
      const glintWave = Math.max(0, Math.sin(timePhase * 2.4 + c.phase * 1.9));
      const glintScale = Math.pow(glintWave, 3) * 1.05;
      if (glintScale > 0.04) {
        dummy.position.set(c.x + 0.22, bobY + 0.24, c.z + 0.14);
        dummy.rotation.set(0, 0, timePhase * 0.9 + c.phase);
        dummy.scale.set(glintScale, glintScale, 1);
      } else {
        dummy.scale.set(0, 0, 0);
      }
      dummy.updateMatrix();
      this.coinGlintMesh.setMatrixAt(i, dummy.matrix);
    }
    this.coinMesh.instanceMatrix.needsUpdate = true;
    this.coinBevelMesh.instanceMatrix.needsUpdate = true;
    this.coinGlintMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Computes ground/ramp/train-roof support elevation directly underneath (playerX, playerY).
   * @param {number} playerX
   * @param {number} playerY
   * @returns {number}
   */
  getSupportHeightAt(playerX, playerY) {
    let supportY = 0;
    const playerZ = 0;
    const marginX = 0.25;

    for (const obs of this.activeObstacles) {
      if (obs.type === 'railGrind') {
        if (Math.abs(playerX - obs.x) <= obs.halfW + 0.35) {
          const frontZ = obs.z + obs.halfD;
          const backZ = obs.z - obs.halfD;
          if (playerZ >= backZ - 0.3 && playerZ <= frontZ + 0.45 && playerY >= RAIL_GRIND_HEIGHT - 0.55) {
            supportY = Math.max(supportY, RAIL_GRIND_HEIGHT);
          }
        }
        continue;
      }

      if (obs.type !== 'stationaryTrain' && obs.type !== 'movingTrain') continue;
      if (Math.abs(playerX - obs.x) > obs.halfW + marginX) continue;

      const frontZ = obs.z + obs.halfD;
      const backZ = obs.z - obs.halfD;

      // 1. On train roof
      if (playerZ >= backZ - 0.35 && playerZ <= frontZ + 0.25) {
        if (playerY >= TRAIN_HEIGHT - 0.45) {
          supportY = Math.max(supportY, TRAIN_HEIGHT);
        }
      }

      // 2. On climbable front ramp
      if (obs.hasRamp) {
        const rampStartZ = frontZ + RAMP_LENGTH;
        if (playerZ >= frontZ - 0.2 && playerZ <= rampStartZ + 0.25) {
          const t = THREE.MathUtils.clamp((rampStartZ - playerZ) / RAMP_LENGTH, 0, 1);
          const rampY = t * TRAIN_HEIGHT;
          if (playerY >= rampY - 0.65) {
            supportY = Math.max(supportY, rampY);
          }
        }
      }
    }

    return supportY;
  }

  /**
   * Returns true while the player is actively riding atop an elevated rail grind beam.
   */
  isGrindingAt(playerX, playerY) {
    if (playerY < RAIL_GRIND_HEIGHT - 0.3 || playerY > RAIL_GRIND_HEIGHT + 0.35) return false;
    for (const obs of this.activeObstacles) {
      if (obs.type !== 'railGrind') continue;
      if (
        Math.abs(playerX - obs.x) <= obs.halfW + 0.35 &&
        0 >= obs.z - obs.halfD - 0.25 &&
        0 <= obs.z + obs.halfD + 0.35
      ) {
        return true;
      }
    }
    return false;
  }

  updateRivalMarkers(currentDist, onPassRival) {
    if (this.bestDistanceMark >= 120 && !this.bestBannerSpawned && currentDist + 85 >= this.bestDistanceMark) {
      this.bestBannerSpawned = true;
      this._spawnRivalBanner('🏆 BEST MARK', `${Math.floor(this.bestDistanceMark)}m`, this.bestDistanceMark, 'best');
    }
    if (currentDist + 85 >= this.nextRivalMark) {
      this._spawnRivalBanner('⚡ RIVAL', `${this.nextRivalMark}m`, this.nextRivalMark, 'rival');
      this.nextRivalMark += 500;
    }

    for (const rv of this.activeRivals) {
      if (!rv.passed && rv.z >= 0) {
        rv.passed = true;
        onPassRival?.(rv);
      }
    }
  }

  /**
   * Computes ground/train/ramp elevation directly underneath (playerX, playerY) for dynamic drop shadow.
   */
  getShadowSurfaceHeightAt(playerX, playerY) {
    let groundY = 0;
    const marginX = 0.25;

    for (const obs of this.activeObstacles) {
      if (obs.type !== 'stationaryTrain' && obs.type !== 'movingTrain') continue;
      if (Math.abs(playerX - obs.x) > obs.halfW + marginX) continue;

      const frontZ = obs.z + obs.halfD;
      const backZ = obs.z - obs.halfD;

      if (0 >= backZ - 0.35 && 0 <= frontZ + 0.25 && playerY >= TRAIN_HEIGHT - 0.45) {
        groundY = Math.max(groundY, TRAIN_HEIGHT);
      }
      if (obs.hasRamp) {
        const rampStartZ = frontZ + RAMP_LENGTH;
        if (0 >= frontZ - 0.2 && 0 <= rampStartZ + 0.25) {
          const t = THREE.MathUtils.clamp((rampStartZ - 0) / RAMP_LENGTH, 0, 1);
          const rampY = t * TRAIN_HEIGHT;
          if (playerY >= rampY - 0.65) {
            groundY = Math.max(groundY, rampY);
          }
        }
      }
    }
    return groundY;
  }

  /**
   * Adjusts glowing rail highlights, express train headlights, and station lamps for Neon Night.
   * @param {number} nightFactor 0 (day) -> 1 (neon night)
   */
  setNightIntensity(nightFactor, archGlowHex = 0xe0f2fe) {
    this.materials.rail.emissiveIntensity = 0.08 + nightFactor * 0.62;
    this.materials.railHighlight.opacity = Math.max(this.materials.railHighlight.opacity, 0.45 + nightFactor * 0.45);
    this.materials.expressBeam.opacity = 0.26 + nightFactor * 0.52;
    this.materials.lampGlow.color.setHex(nightFactor > 0.5 ? 0x67e8f9 : 0xfff3b0);
    this.materials.tunnelArchGlow.color.setHex(nightFactor > 0.4 ? archGlowHex : 0xfffbeb);
    this.materials.tunnelArchGlow.opacity = 0.55 + nightFactor * 0.4;
    this.materials.signalGreen.color.setHex(nightFactor > 0.4 ? 0x4ade80 : 0x22c55e);
    this.materials.signalRed.color.setHex(nightFactor > 0.4 ? 0xfb7185 : 0xf43f5e);
    if (this.skylineBackdrop) {
      this.skylineBackdrop.material.opacity = THREE.MathUtils.lerp(0.88, 0.58, nightFactor);
    }
  }

  /**
   * Detects tight dodges (lane escapes right before impact, tight jumps over low barriers,
   * or rolls underneath high barriers) and returns triggered Close Call events.
   */
  checkCloseCalls(playerBox, player) {
    const events = [];
    const recentLaneChange = player.timeSinceLaneSwitch < 0.45;

    for (const obs of this.activeObstacles) {
      if (obs.closeCallAwarded || obs.stumbled) continue;

      const obsMinX = obs.x - obs.halfW;
      const obsMaxX = obs.x + obs.halfW;
      const obsMinZ = obs.z - obs.halfD;
      const obsMaxZ = obs.z + obs.halfD;

      // 0. Open Flashing Mystery Station Gate passed cleanly!
      if (obs.type === 'mysteryGate' && obs.gateBonusPending) {
        obs.gateBonusPending = false;
        obs.closeCallAwarded = true;
        events.push({ kind: 'gateClear', obstacle: obs });
        continue;
      }

      // 1. Rolled cleanly underneath a high barrier
      if (
        obs.type === 'highBarrier' &&
        player.isRolling() &&
        obsMinZ < 0.25 &&
        obsMaxZ > -0.25 &&
        playerBox.maxX > obsMinX &&
        playerBox.minX < obsMaxX
      ) {
        obs.closeCallAwarded = true;
        events.push({ kind: 'rollUnder', obstacle: obs });
        continue;
      }

      // 2. Tight vertical jump right over a low barrier
      if (
        obs.type === 'lowBarrier' &&
        obsMinZ < 0.25 &&
        obsMaxZ > -0.25 &&
        playerBox.maxX > obsMinX &&
        playerBox.minX < obsMaxX &&
        playerBox.minY >= obs.maxY &&
        playerBox.minY < obs.maxY + 0.65
      ) {
        obs.closeCallAwarded = true;
        events.push({ kind: 'jumpTight', obstacle: obs });
        continue;
      }

      // 3. Last-millisecond lateral lane dodge out of an oncoming obstacle's path
      if (
        recentLaneChange &&
        obs.lane === player.previousLane &&
        obsMaxZ > -0.7 &&
        obsMinZ < 1.2
      ) {
        obs.closeCallAwarded = true;
        events.push({ kind: 'dodge', obstacle: obs });
      }
    }

    return events;
  }

  /**
   * Checks coin & power-up collection against player hitbox.
   */
  collectPickups(playerBox, onCoin, onPowerUp, onWordLetter, onEnterVault) {
    // Expand pickup radius slightly for responsive feel
    const minX = playerBox.minX - 0.38;
    const maxX = playerBox.maxX + 0.38;
    const minY = playerBox.minY - 0.25;
    const maxY = playerBox.maxY + 0.35;
    const minZ = playerBox.minZ - 0.55;
    const maxZ = playerBox.maxZ + 0.55;

    for (let i = this.activeVaults.length - 1; i >= 0; i--) {
      const v = this.activeVaults[i];
      if (v.triggered) continue;
      if (
        v.x >= minX - 0.55 &&
        v.x <= maxX + 0.55 &&
        v.z >= minZ - 0.45 &&
        v.z <= maxZ + 0.45 &&
        minY <= 2.35
      ) {
        v.triggered = true;
        v.poolItem.inUse = false;
        v.poolItem.group.visible = false;
        this.activeVaults.splice(i, 1);
        onEnterVault?.(v.x, 1.2, v.z);
      }
    }

    for (const c of this.coins) {
      if (!c.active) continue;
      if (c.x >= minX && c.x <= maxX && c.y >= minY && c.y <= maxY && c.z >= minZ && c.z <= maxZ) {
        c.active = false;
        c.magnetized = false;
        onCoin(c.x, c.y, c.z);
      }
    }

    for (let i = this.activeWordLetters.length - 1; i >= 0; i--) {
      const w = this.activeWordLetters[i];
      if (
        w.x >= minX - 0.28 &&
        w.x <= maxX + 0.28 &&
        w.y >= minY - 0.35 &&
        w.y <= maxY + 0.35 &&
        w.z >= minZ - 0.35 &&
        w.z <= maxZ + 0.35
      ) {
        w.poolItem.inUse = false;
        w.poolItem.group.visible = false;
        this.activeWordLetters.splice(i, 1);
        onWordLetter?.(w.char, w.letterIndex, w.x, w.y, w.z);
      }
    }

    for (let i = this.activePowerUps.length - 1; i >= 0; i--) {
      const p = this.activePowerUps[i];
      if (
        p.x >= minX - 0.25 &&
        p.x <= maxX + 0.25 &&
        p.y >= minY - 0.35 &&
        p.y <= maxY + 0.35 &&
        p.z >= minZ - 0.35 &&
        p.z <= maxZ + 0.35
      ) {
        const type = p.type;
        p.poolItem.inUse = false;
        p.poolItem.group.visible = false;
        this.activePowerUps.splice(i, 1);
        onPowerUp(type);
      }
    }
  }

  /**
   * Evaluates obstacle collisions against player AABB.
   * Returns 'none', 'stumble', or 'crash'.
   *
   * @param {{ minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number }} box
   * @param {number} playerX
   * @param {number} playerLane
   * @param {number} playerTargetX
   * @returns {{ kind: 'none' | 'stumble' | 'crash', obstacle?: any }}
   */
  checkCollision(box, playerX, playerLane, playerTargetX) {
    const isChangingLane = Math.abs(playerX - playerTargetX) > 0.12;

    for (const obs of this.activeObstacles) {
      const obsMinX = obs.x - obs.halfW;
      const obsMaxX = obs.x + obs.halfW;
      const obsMinZ = obs.z - obs.halfD;
      const obsMaxZ = obs.z + obs.halfD;
      const obsMinY = obs.minY;
      const obsMaxY = obs.maxY;

      // Check solid side wall of ramp if player switches laterally into the elevated ramp body
      if (obs.hasRamp && isChangingLane && !obs.stumbled) {
        const rampStartZ = obsMaxZ + RAMP_LENGTH;
        if (
          box.maxX > obsMinX &&
          box.minX < obsMaxX &&
          box.maxZ > obsMaxZ &&
          box.minZ < rampStartZ
        ) {
          const t = THREE.MathUtils.clamp((rampStartZ - 0) / RAMP_LENGTH, 0, 1);
          const rampY = t * TRAIN_HEIGHT;
          if (box.minY < rampY - 0.65) {
            obs.stumbled = true;
            return { kind: 'stumble', obstacle: obs };
          }
        }
      }

      // Broad AABB overlap
      if (
        box.maxX <= obsMinX ||
        box.minX >= obsMaxX ||
        box.maxY <= obsMinY ||
        box.minY >= obsMaxY ||
        box.maxZ <= obsMinZ ||
        box.minZ >= obsMaxZ
      ) {
        continue;
      }

      // Flashing Mystery Gate: harmless + bonus when OPEN, hurdle when LOCKED
      if (obs.type === 'mysteryGate') {
        if (obs.isOpen) {
          if (!obs.closeCallAwarded) {
            obs.closeCallAwarded = true;
            obs.gateBonusPending = true;
          }
          continue;
        }
      }

      // Elevated Grind Rail: safe when grinding atop or sliding underneath
      if (obs.type === 'railGrind') {
        if (box.minY >= RAIL_GRIND_HEIGHT - 0.55) continue;
      }

      // On train roof or climbing up ramp safely
      if (obs.type === 'stationaryTrain' || obs.type === 'movingTrain') {
        if (box.minY >= TRAIN_HEIGHT - 0.45) continue;
        if (obs.hasRamp && obsMaxZ - 0.35 < 0.8 && box.minY >= 0.4) {
          // Player stepping up ramp mouth — handled by support height!
          const rampStartZ = obsMaxZ + RAMP_LENGTH;
          if (0 >= obsMaxZ - 0.4 && 0 <= rampStartZ) continue;
        }
      }

      // Compute X penetration vs Z front penetration to accurately detect SIDE CLIP vs HEAD-ON!
      const overlapX = Math.min(box.maxX, obsMaxX) - Math.max(box.minX, obsMinX);
      const frontPenetration = obsMaxZ - box.minZ; // >0 once front face passed player's leading edge

      const isSideClip =
        !obs.stumbled &&
        (isChangingLane ||
          overlapX < 0.38 ||
          (obsMaxZ > 0.45 && obsMinZ < -0.25 && frontPenetration > 0.65));

      if (isSideClip) {
        obs.stumbled = true;
        return { kind: 'stumble', obstacle: obs };
      }

      return { kind: 'crash', obstacle: obs };
    }

    return { kind: 'none' };
  }
}
