import * as THREE from 'three';
import { Player, InspectorChaser, LANE_SWITCH_DURATION } from './player.js';
import { TrackManager, TRAIN_HEIGHT } from './trackManager.js';
import { applyHorizonCurve, curveUniforms } from './textures.js';
import { PowerUpManager } from './powerUpManager.js';
import { GhostRunner } from './ghostRunner.js';
import { EnvironmentManager } from './env/environmentManager.js';
import { computeDynamicDifficulty, calculateNearMissReward, NEAR_MISS_WINDOW_SEC } from './gameplay/trackRules.js';
import {
  AdaptiveQualityController,
  VALID_QUALITY_PRESETS,
  computeResponsiveCameraParams,
  detectHardwareProfile,
} from './perf/adaptiveQuality.js';

const START_SPEED = 17.5;
const MAX_SPEED = 37.5;
const STUMBLE_WINDOW = 4.0;
const PARTICLE_POOL_SIZE = 128;
const RIBBON_POINTS = 18;

const FOCUS_DURATION = 3.0;
const FOCUS_TIME_SCALE = 0.45;
const FOCUS_GAIN_PER_CLOSE_CALL = 34;

export const CAMERA_MODES = [
  { id: 'CHASE', label: 'Chase' },
  { id: 'LOW', label: 'Low Cam' },
  { id: 'FIRST_PERSON', label: '1st Person' },
];

function createCyberShowcaseWallTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, 0, 512);
  bg.addColorStop(0, '#070d1e');
  bg.addColorStop(0.65, '#0b1736');
  bg.addColorStop(1, '#081024');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= 512; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (let y = 0; y <= 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(0, 245, 212, 0.22)';
  ctx.fillRect(0, 420, 512, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Main Three.js game orchestrator: scene, day/night cycle, dynamic FOV, hit-stop,
 * camera modes, Focus slow-mo, Ghost Runner, particles, and collisions.
 */
export class Game {
  constructor(canvas, audio, callbacks) {
    this.canvas = canvas;
    this.audio = audio;
    this.callbacks = callbacks;

    this.state = 'MENU'; // 'MENU' | 'SHOWCASE' | 'PLAYING' | 'PAUSED' | 'PHOTO' | 'CRASHING' | 'GAME_OVER'
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reducedScreenFx = false;
    this.crashTimer = 0;
    this.jetpackTrailTimer = 0;
    this.grindScoreTimer = 0;
    this.wasGrinding = false;
    this.pendingGameOverData = null;

    this.runMode = 'classic';
    this.modeDuration = 0;
    this.photoCamYaw = 0.45;
    this.photoCamDist = 6.2;
    this.lastHighlightDataUrl = '';
    this.lastHighlightCaption = '';

    this.powerUps = new PowerUpManager();

    this.score = 0;
    this.runCoins = 0;
    this.runKeys = 0;
    this.distance = 0;
    this.runTime = 0;
    this.speed = START_SPEED;
    this.slowdownTimer = 0;
    this.stumbleTimer = 0;
    this.revivesUsed = 0;
    this.wasOnTrainRoof = false;

    // Game-feel & unique feature state
    this.cameraModeIndex = 0;
    this.hitStopTimer = 0;
    this.shakeIntensity = 0;
    this.shakePhase = 0;
    this.shakeDir = new THREE.Vector2(1, 0.5);

    this.focusCharge = 0;
    this.focusTimer = 0;
    this.nearMissCombo = 0;
    this.nearMissTimer = 0;
    this.runNearMisses = 0;
    this.runMaxNearMissCombo = 0;
    this.timeScale = 1.0;

    this.camPos = new THREE.Vector3(0, 4.85, 8.4);
    this.camLook = new THREE.Vector3(0, 1.35, -15);
    this._tmpTrailCol = new THREE.Color(0x00f5d4);
    this._tmpBurstColor = new THREE.Color();
    this.speedSparkCooldown = 0;
    this.cityTheme = null;
    this.hardwareProfile = detectHardwareProfile();
    this.qualityController = new AdaptiveQualityController({
      hardware: this.hardwareProfile,
      initialMode: 'auto',
    });
    const initEff = this.qualityController.getEffectiveProfile();
    this.qualityPreset = 'auto';
    this.effectiveQualityTier = initEff.tier;
    this.particleScale = initEff.particleScale;
    this._viewportParams = computeResponsiveCameraParams({
      width: window.innerWidth,
      height: window.innerHeight,
      isCoarse: this.hardwareProfile.isCoarse,
    });
    this._orientationTimer = null;
    this.fpsEstimate = 60;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this.contextLost = false;

    // 3D ME Showcase state
    this.showcaseShowBoard = true;
    this.showcaseYaw = -0.45;
    this.showcaseZoomed = false;
    this.showcaseTime = 0;

    this.lastTime = 0;
    this.rafId = null;

    this.lobbyPointerX = 0;
    this.lobbyPointerY = 0;
    this._tmpLobbyDesiredPos = new THREE.Vector3(0.32, 2.02, 4.32);
    this._tmpLobbyDesiredLook = new THREE.Vector3(0, 1.12, -2.8);

    this._initScene();
    this._initParticles();
    this._initRibbonTrail();
    this._initShowcaseStage();

    this.player = new Player();
    this.scene.add(this.player.root);

    this.chaser = new InspectorChaser();
    this.scene.add(this.chaser.root);

    const maxAniso = Math.min(4, this.renderer?.capabilities?.getMaxAnisotropy?.() || 4);
    this.track = new TrackManager(this.scene, {
      textureScale: initEff.textureScale,
      maxAnisotropy: maxAniso,
    });
    this.track.reset();

    this.envManager = new EnvironmentManager({
      scene: this.scene,
      track: this.track,
      lights: {
        sunLight: this.sunLight,
        hemiLight: this.hemiLight,
        rimLight: this.rimLight,
        skyUniforms: this.skyUniforms,
        sunDiscMat: this.sunDiscMat,
        cloudMat: this.cloudMat,
      },
      reducedMotion: this.reducedMotion,
      isCoarse: window.matchMedia('(pointer: coarse)').matches,
    });

    this._initLobbyDecor();
    this._applyLobbyAtmosphere();

    this.ghost = new GhostRunner(this.scene);

    this._bindResize();
    this._bindContextEvents();
  }

  _initScene() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x74ccf4);
    this.scene.fog = new THREE.Fog(0x90dbf4, 62, 162);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x8fd8ff);
    const sunSpot = new THREE.Mesh(
      new THREE.SphereGeometry(5, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    sunSpot.position.set(10, 14, 12);
    const fillSpot = new THREE.Mesh(
      new THREE.SphereGeometry(4, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0 })
    );
    fillSpot.position.set(-12, 8, 10);
    const goldBounce = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide })
    );
    goldBounce.rotation.x = -Math.PI / 2;
    goldBounce.position.y = -6;
    envScene.add(sunSpot, fillSpot, goldBounce);
    this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.2,
      200
    );
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    this.hemiLight = new THREE.HemisphereLight(0xeef9ff, 0x6b705c, 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff6e3, 1.65);
    this.sunLight.position.set(14, 24, 14);
    this.sunLight.castShadow = true;
    const isCoarse = window.matchMedia('(pointer: coarse)').matches;
    const mapRes = isCoarse ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(mapRes, mapRes);
    this.sunLight.shadow.camera.left = -12;
    this.sunLight.shadow.camera.right = 12;
    this.sunLight.shadow.camera.top = 18;
    this.sunLight.shadow.camera.bottom = -10;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 65;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.sunLight.target.position.set(0, 0, -10);

    // Cool rim backlight for crisp silhouette separation against the track
    this.rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.85);
    this.rimLight.position.set(-10, 9, -14);
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);
    this.rimLight.target.position.set(0, 1.2, 0);

    // Multi-stop Sky Dome gradient + drifting clouds
    this.skyUniforms = {
      uSkyTop: { value: new THREE.Color(0x1d4ed8) },
      uSkyMid: { value: new THREE.Color(0x60a5fa) },
      uSkyHorizon: { value: new THREE.Color(0xbfe9ff) },
    };
    this.skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(185, 24, 16),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: `
          varying float vDirY;
          void main() {
            vDirY = normalize(position).y;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSkyTop;
          uniform vec3 uSkyMid;
          uniform vec3 uSkyHorizon;
          varying float vDirY;
          void main() {
            float h = clamp(vDirY * 1.15 + 0.08, 0.0, 1.0);
            vec3 col = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.38, h));
            col = mix(col, uSkyTop, smoothstep(0.32, 0.92, h));
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      })
    );
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);

    this.skyDecor = new THREE.Group();
    this.sunDiscMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0, fog: false });
    this.sunDisc = new THREE.Mesh(new THREE.CircleGeometry(9, 24), this.sunDiscMat);
    this.sunDisc.position.set(34, 42, -145);
    this.skyDecor.add(this.sunDisc);

    this.cloudMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      fog: false,
    });
    this.clouds = [];
    const cloudGeo = new THREE.BoxGeometry(1, 1, 1);
    const cloudCoords = [
      [-28, 28, -110, 9, 2.5, 4, 1.4],
      [-23, 29.5, -110, 5, 2.2, 3.5, 1.4],
      [22, 32, -125, 11, 2.8, 4.5, 0.95],
      [28, 33.4, -125, 6, 2.4, 3.5, 0.95],
      [-6, 36, -138, 12, 2.5, 4, 1.15],
      [10, 26, -98, 7, 2.0, 3, 1.65],
    ];
    for (const [cx, cy, cz, sx, sy, sz, speed] of cloudCoords) {
      const c = new THREE.Mesh(cloudGeo, this.cloudMat);
      c.position.set(cx, cy, cz);
      c.scale.set(sx, sy, sz);
      this.skyDecor.add(c);
      this.clouds.push({ mesh: c, speed });
    }
    this.scene.add(this.skyDecor);
  }

  _initShowcaseStage() {
    this.showcaseGroup = new THREE.Group();
    this.showcaseGroup.position.set(0, 140, 0);
    this.showcaseGroup.visible = false;
    this.scene.add(this.showcaseGroup);

    const wallTex = createCyberShowcaseWallTexture();
    wallTex.repeat.set(6, 3);
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 22),
      new THREE.MeshBasicMaterial({ map: wallTex, fog: false })
    );
    wall.position.set(0, 3.0, -4.8);
    this.showcaseGroup.add(wall);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 22),
      new THREE.MeshBasicMaterial({ color: 0x070d1f, fog: false })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -0.02, 0);
    this.showcaseGroup.add(floor);

    // Soft radial floor spotlight & rarity glow accent under previewed board/character
    const spotCanvas = document.createElement('canvas');
    spotCanvas.width = 128;
    spotCanvas.height = 128;
    const sCtx = spotCanvas.getContext('2d');
    const sGrad = sCtx.createRadialGradient(64, 64, 6, 64, 64, 62);
    sGrad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    sGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.36)');
    sGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 128, 128);
    const spotTex = new THREE.CanvasTexture(spotCanvas);

    this.showcaseFloorGlow = new THREE.Mesh(
      new THREE.CircleGeometry(2.35, 32),
      new THREE.MeshBasicMaterial({
        map: spotTex,
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    this.showcaseFloorGlow.rotation.x = -Math.PI / 2;
    this.showcaseFloorGlow.position.set(0, 0.01, 0);
    this.showcaseGroup.add(this.showcaseFloorGlow);

    this.showcaseHalo = new THREE.Mesh(
      new THREE.TorusGeometry(1.65, 0.048, 10, 40),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    this.showcaseHalo.position.set(0, 1.35, -1.65);
    this.showcaseGroup.add(this.showcaseHalo);

    const showcaseLight = new THREE.DirectionalLight(0xffffff, 1.1);
    showcaseLight.position.set(4, 7, 6);
    showcaseLight.target.position.set(0, 1, 0);
    this.showcaseGroup.add(showcaseLight);
    this.showcaseGroup.add(showcaseLight.target);

    const showcaseRim = new THREE.DirectionalLight(0x38bdf8, 0.95);
    showcaseRim.position.set(-5, 5, -5);
    showcaseRim.target.position.set(0, 1, 0);
    this.showcaseGroup.add(showcaseRim);
    this.showcaseGroup.add(showcaseRim.target);

    this.showcaseSpotLight = new THREE.PointLight(0x00f5d4, 1.8, 9);
    this.showcaseSpotLight.position.set(0, 3.6, 1.6);
    this.showcaseGroup.add(this.showcaseSpotLight);

    this.showcasePlayer = new Player();
    this.showcasePlayer.root.position.set(0, 0, 0);
    this.showcaseGroup.add(this.showcasePlayer.root);
  }

  _initRibbonTrail() {
    this.ribbonPositions = new Float32Array(RIBBON_POINTS * 2 * 3);
    this.ribbonColors = new Float32Array(RIBBON_POINTS * 2 * 3);
    this.ribbonHistory = Array.from({ length: RIBBON_POINTS }, () => ({ x: 0, y: 0, z: 0 }));

    const indices = [];
    for (let i = 0; i < RIBBON_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.ribbonPositions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(this.ribbonColors, 3);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', colAttr);
    geo.setIndex(indices);

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ribbonMesh = new THREE.Mesh(geo, mat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.visible = false;
    this.ribbonActive = false;
    this.scene.add(this.ribbonMesh);
  }

  _resetRibbonTrail(px = 0, py = 0) {
    for (let i = 0; i < RIBBON_POINTS; i++) {
      this.ribbonHistory[i].x = px;
      this.ribbonHistory[i].y = py + 0.14;
      this.ribbonHistory[i].z = 0.55 + i * 0.15;
    }
    this.ribbonMesh.visible = false;
    this.ribbonActive = false;
  }

  _updateRibbonTrail(dt, worldSpeed, isHoverboard, px, py) {
    if (!isHoverboard || this.getCameraMode().id === 'FIRST_PERSON') {
      this.ribbonMesh.visible = false;
      this.ribbonActive = false;
      return;
    }

    if (!this.ribbonActive) {
      this._resetRibbonTrail(px, py);
      this.ribbonActive = true;
    }
    this.ribbonMesh.visible = true;

    for (let i = RIBBON_POINTS - 1; i >= 1; i--) {
      this.ribbonHistory[i].x = this.ribbonHistory[i - 1].x;
      this.ribbonHistory[i].y = this.ribbonHistory[i - 1].y;
      this.ribbonHistory[i].z = this.ribbonHistory[i - 1].z + worldSpeed * dt;
    }
    this.ribbonHistory[0].x = px;
    this.ribbonHistory[0].y = py + 0.14;
    this.ribbonHistory[0].z = 0.56;

    const r = this._tmpTrailCol.r;
    const g = this._tmpTrailCol.g;
    const b = this._tmpTrailCol.b;

    for (let i = 0; i < RIBBON_POINTS; i++) {
      const pt = this.ribbonHistory[i];
      const t = i / (RIBBON_POINTS - 1);
      const halfW = 0.34 * (1 - t * 0.88);
      const fade = (1 - t) * (1 - t);
      const idxL = i * 6;
      const idxR = idxL + 3;

      this.ribbonPositions[idxL] = pt.x - halfW;
      this.ribbonPositions[idxL + 1] = pt.y;
      this.ribbonPositions[idxL + 2] = pt.z;

      this.ribbonPositions[idxR] = pt.x + halfW;
      this.ribbonPositions[idxR + 1] = pt.y;
      this.ribbonPositions[idxR + 2] = pt.z;

      this.ribbonColors[idxL] = r * fade;
      this.ribbonColors[idxL + 1] = g * fade;
      this.ribbonColors[idxL + 2] = b * fade;
      this.ribbonColors[idxR] = r * fade;
      this.ribbonColors[idxR + 1] = g * fade;
      this.ribbonColors[idxR + 2] = b * fade;
    }
    this.ribbonMesh.geometry.attributes.position.needsUpdate = true;
    this.ribbonMesh.geometry.attributes.color.needsUpdate = true;
  }

  _initParticles() {
    const geo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(geo, mat, PARTICLE_POOL_SIZE);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;
    this.scene.add(this.particleMesh);

    // Pooled 3D expanding shockwave ring (hoverboard smash / Sneakers jump-land)
    const shockMat = new THREE.MeshBasicMaterial({
      color: 0x00f5d4,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shockwaveRing = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.95, 28),
      shockMat
    );
    this.shockwaveRing.rotation.x = -Math.PI / 2;
    this.shockwaveRing.visible = false;
    this.shockwaveState = { active: false, age: 0, maxAge: 0.42, maxRadius: 5.5 };
    this.scene.add(this.shockwaveRing);

    this.particles = [];
    this.particleDummy = new THREE.Object3D();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color(0xffffff);

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        baseScale: 1,
      });
      this.particleMesh.setMatrixAt(i, zero);
      this.particleMesh.setColorAt(i, white);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
  }

  _emitBurst(x, y, z, count, colorHex, speedScale = 1, baseScale = 1.15) {
    const scale = this.particleScale ?? 1;
    if (count <= 2 && scale < 0.45) return;
    const effectiveCount = Math.max(1, Math.round(count * scale));
    this._tmpBurstColor.setHex(colorHex);
    let spawned = 0;
    for (let i = 0; i < PARTICLE_POOL_SIZE && spawned < effectiveCount; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      const angle = Math.random() * Math.PI * 2;
      const up = 2.0 + Math.random() * 5.8;
      const out = (1.6 + Math.random() * 5.5) * speedScale;
      p.vx = Math.cos(angle) * out;
      p.vy = up * speedScale;
      p.vz = Math.sin(angle) * out;
      p.maxLife = 0.35 + Math.random() * 0.35;
      p.life = p.maxLife;
      p.baseScale = baseScale;
      this.particleMesh.setColorAt(i, this._tmpBurstColor);
      spawned++;
    }
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  _emitDirectionalBurst(x, y, z, dirX, dirY, dirZ, count, colorHex, speedScale = 1, baseScale = 1.05) {
    const scale = this.particleScale ?? 1;
    if (count <= 2 && scale < 0.45) return;
    const effectiveCount = Math.max(1, Math.round(count * scale));
    this._tmpBurstColor.setHex(colorHex);
    let spawned = 0;
    for (let i = 0; i < PARTICLE_POOL_SIZE && spawned < effectiveCount; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = (dirX * (4.0 + Math.random() * 4.5) + (Math.random() - 0.5) * 2.4) * speedScale;
      p.vy = (dirY * (2.5 + Math.random() * 3.8) + Math.random() * 2.0) * speedScale;
      p.vz = (dirZ * (3.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 2.0) * speedScale;
      p.maxLife = 0.28 + Math.random() * 0.26;
      p.life = p.maxLife;
      p.baseScale = baseScale;
      this.particleMesh.setColorAt(i, this._tmpBurstColor);
      spawned++;
    }
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  _triggerShockwave(x, y, z, colorHex, maxRadius = 5.5, duration = 0.42) {
    this.shockwaveState = { active: true, age: 0, maxAge: duration, maxRadius };
    this.shockwaveRing.material.color.setHex(colorHex);
    this.shockwaveRing.material.opacity = 0.92;
    this.shockwaveRing.position.set(x, Math.max(0.08, y), z);
    this.shockwaveRing.scale.set(0.4, 0.4, 1);
    this.shockwaveRing.visible = true;
  }

  _updateParticles(dt) {
    if (this.shockwaveState?.active) {
      this.shockwaveState.age += dt;
      const t = Math.min(1, this.shockwaveState.age / this.shockwaveState.maxAge);
      const s = THREE.MathUtils.lerp(0.45, this.shockwaveState.maxRadius, 1 - Math.pow(1 - t, 2));
      this.shockwaveRing.scale.set(s, s, 1);
      this.shockwaveRing.material.opacity = (1 - t) * 0.88;
      if (t >= 1) {
        this.shockwaveState.active = false;
        this.shockwaveRing.visible = false;
      }
    }

    const dummy = this.particleDummy;
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, dummy.matrix);
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, dummy.matrix);
        continue;
      }
      p.vy -= 20 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = Math.max(0.04, (p.life / p.maxLife) * p.baseScale);
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.life * 6, p.life * 8, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, dummy.matrix);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
  }

  setLobbyPointer(nx = 0, ny = 0) {
    this.lobbyPointerX = THREE.MathUtils.clamp(nx, -1, 1);
    this.lobbyPointerY = THREE.MathUtils.clamp(ny, -1, 1);
  }

  _createLobbySignTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#071226';
      ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#00f5d4';
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, 496, 112);
      ctx.fillStyle = '#e0f2fe';
      ctx.font = '900 36px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('METRO CENTRAL · LINE 01', 256, 62);
      ctx.fillStyle = '#38bdf8';
      ctx.font = '800 22px system-ui, sans-serif';
      ctx.fillText('EXPRESS PLATFORM   //   NEXT TRAIN: NOW', 256, 98);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _createLobbyDustTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.4, 'rgba(186, 230, 253, 0.72)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    return new THREE.CanvasTexture(canvas);
  }

  _applyLobbyAtmosphere() {
    this.envManager?.snap(0, 'MENU');
  }

  _initLobbyDecor() {
    this.lobbyGroup = new THREE.Group();
    this.scene.add(this.lobbyGroup);

    // Dual atmospheric lights framing hero & subway platform
    this.lobbyAccentLight = new THREE.PointLight(0x00f5d4, 2.5, 18);
    this.lobbyAccentLight.position.set(2.8, 3.0, 1.8);
    this.lobbyGroup.add(this.lobbyAccentLight);

    this.lobbyWarmLight = new THREE.PointLight(0xfbbf24, 1.5, 16);
    this.lobbyWarmLight.position.set(-4.2, 2.9, -2.5);
    this.lobbyGroup.add(this.lobbyWarmLight);

    // Platform slabs flanking tracks
    const platformMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ color: 0x16213c, roughness: 0.72, metalness: 0.18 })
    );
    const safetyEdgeMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0x713f12,
        emissiveIntensity: 0.35,
        roughness: 0.45,
      })
    );
    const pillarMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ color: 0x243456, roughness: 0.55, metalness: 0.42 })
    );
    const neonCyanMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0x00f5d4 }));
    const neonAmberMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));

    for (const side of [-1, 1]) {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.74, 46), platformMat);
      deck.position.set(side * 5.85, 0.37, -17);
      deck.receiveShadow = true;
      this.lobbyGroup.add(deck);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 46), safetyEdgeMat);
      trim.position.set(side * 4.24, 0.74, -17);
      this.lobbyGroup.add(trim);
    }

    // Illuminated station columns & vertical neon light tubes
    const pillarGeo = new THREE.BoxGeometry(0.54, 5.2, 0.54);
    const lightTubeGeo = new THREE.BoxGeometry(0.11, 3.6, 0.09);
    for (const zPos of [-2.5, -10.5, -18.5, -26.5]) {
      for (const side of [-1, 1]) {
        const col = new THREE.Mesh(pillarGeo, pillarMat);
        col.position.set(side * 4.85, 2.8, zPos);
        col.castShadow = true;
        this.lobbyGroup.add(col);

        const tube = new THREE.Mesh(lightTubeGeo, side > 0 ? neonCyanMat : neonAmberMat);
        tube.position.set(side * 4.55, 2.75, zPos);
        this.lobbyGroup.add(tube);
      }
    }

    // Overhead digital departure gantry & illuminated station sign
    const beam = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.42, 0.52), pillarMat);
    beam.position.set(0, 5.45, -11.5);
    this.lobbyGroup.add(beam);

    this.lobbySignTex = this._createLobbySignTexture();
    const signBoard = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 1.35),
      applyHorizonCurve(
        new THREE.MeshBasicMaterial({ map: this.lobbySignTex })
      )
    );
    signBoard.position.set(0, 4.75, -11.22);
    this.lobbyGroup.add(signBoard);

    // Subtle hero spotlight ring on track beneath center runner
    const pad = new THREE.Mesh(
      new THREE.RingGeometry(0.58, 0.92, 32),
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
      })
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(0, 0.03, 0);
    this.lobbyGroup.add(pad);
    this.lobbyHeroPad = pad;

    // Subtle drifting station bokeh/dust particles
    const dustCount = 56;
    const dustPos = new Float32Array(dustCount * 3);
    const dustCol = new Float32Array(dustCount * 3);
    this.lobbyDustState = [];
    for (let i = 0; i < dustCount; i++) {
      const x = (Math.random() - 0.5) * 9.5;
      const y = 0.25 + Math.random() * 4.2;
      const z = 2.0 - Math.random() * 24;
      dustPos[i * 3] = x;
      dustPos[i * 3 + 1] = y;
      dustPos[i * 3 + 2] = z;
      const isWarm = i % 4 === 0;
      dustCol[i * 3] = isWarm ? 1.0 : 0.25;
      dustCol[i * 3 + 1] = isWarm ? 0.85 : 0.95;
      dustCol[i * 3 + 2] = isWarm ? 0.35 : 0.96;
      this.lobbyDustState.push({
        baseX: x,
        vy: 0.16 + Math.random() * 0.22,
        phase: Math.random() * Math.PI * 2,
      });
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(dustCol, 3));
    this.lobbyDustTex = this._createLobbyDustTexture();
    this.lobbyDustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        size: 0.16,
        map: this.lobbyDustTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.lobbyDustPoints.frustumCulled = false;
    this.lobbyGroup.add(this.lobbyDustPoints);

    // Moving background express trains on outer tracks
    const sideExpressMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ map: this.track.textures.trainSideExpress, roughness: 0.42 })
    );
    const frontExpressMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ map: this.track.textures.trainFrontExpress, roughness: 0.35 })
    );
    const sideBlueMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ map: this.track.textures.trainSideBlue, roughness: 0.45 })
    );
    const frontBlueMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ map: this.track.textures.trainFrontStationary, roughness: 0.38 })
    );
    const roofMat = applyHorizonCurve(
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.2 })
    );
    const glowHeadlightMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0xfef08a }));
    const glowTailLightMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0xf43f5e }));
    const glowStripMat = applyHorizonCurve(new THREE.MeshBasicMaterial({ color: 0x00f5d4 }));

    const buildBgTrain = (sideMat, frontMat, isInbound = true) => {
      const grp = new THREE.Group();
      const bodyGeo = new THREE.BoxGeometry(2.15, 2.65, 13.5);
      const mats = [sideMat, sideMat, roofMat, roofMat, frontMat, frontMat];
      const hull = new THREE.Mesh(bodyGeo, mats);
      hull.position.y = 1.45;
      hull.castShadow = true;
      grp.add(hull);

      const hlGeo = new THREE.PlaneGeometry(0.32, 0.22);
      const lampMat = isInbound ? glowHeadlightMat : glowTailLightMat;
      const zFace = isInbound ? 6.77 : -6.77;
      const hlL = new THREE.Mesh(hlGeo, lampMat);
      hlL.position.set(-0.62, 0.92, zFace);
      const hlR = new THREE.Mesh(hlGeo, lampMat);
      hlR.position.set(0.62, 0.92, zFace);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 0.05), glowStripMat);
      strip.position.set(0, 2.52, zFace);
      if (!isInbound) {
        hlL.rotation.y = Math.PI;
        hlR.rotation.y = Math.PI;
      }
      grp.add(hlL, hlR, strip);
      grp.frustumCulled = false;
      return grp;
    };

    const inboundMesh = buildBgTrain(sideExpressMat, frontExpressMat, true);
    this.lobbyTrainBeam = new THREE.PointLight(0xfef08a, 2.8, 18);
    this.lobbyTrainBeam.position.set(0, 1.3, 8.2);
    inboundMesh.add(this.lobbyTrainBeam);

    this.lobbyTrains = [
      { mesh: inboundMesh, x: -2.75, z: -28, speed: 15.0, dir: 1 },
      { mesh: buildBgTrain(sideBlueMat, frontBlueMat, false), x: 2.75, z: -16, speed: 13.5, dir: -1 },
    ];
    for (const tr of this.lobbyTrains) {
      tr.mesh.position.set(tr.x, 0, tr.z);
      this.lobbyGroup.add(tr.mesh);
    }
  }

  _bindResize() {
    this._onResize = () => {
      const w = window.innerWidth;
      const h = Math.max(1, window.innerHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      this._viewportParams = computeResponsiveCameraParams({
        width: w,
        height: h,
        isCoarse: this.hardwareProfile?.isCoarse,
      });
      this._applyPixelRatio();
    };
    this._onOrientationChange = () => {
      this._onResize();
      clearTimeout(this._orientationTimer);
      this._orientationTimer = setTimeout(() => this._onResize(), 150);
    };
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onOrientationChange);
  }

  _bindContextEvents() {
    this._onContextLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
    };
    this._onContextRestored = () => {
      this.contextLost = false;
      this.lastTime = performance.now();
    };
    this.canvas.addEventListener('webglcontextlost', this._onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this._onContextRestored);
  }

  _applyPixelRatio() {
    const rawDpr = window.devicePixelRatio || 1;
    const eff = this.qualityController?.getEffectiveProfile?.();
    const cap = eff?.dprCap || 2.0;
    this.renderer.setPixelRatio(Math.min(rawDpr, cap));
  }

  _applyEffectiveQuality(profile) {
    if (!profile) return;
    this.effectiveQualityTier = profile.tier;
    this.particleScale = profile.particleScale;
    this._applyPixelRatio();
    this.renderer.shadowMap.enabled = profile.shadows;
    if (this.sunLight) this.sunLight.castShadow = profile.shadows;
    this.envManager?.setQualityPreset(profile.tier);
  }

  setQualityPreset(preset) {
    this.qualityPreset = VALID_QUALITY_PRESETS.includes(preset) ? preset : 'auto';
    const eff = this.qualityController.setMode(this.qualityPreset);
    this._applyEffectiveQuality(eff);
  }

  dispose() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    clearTimeout(this._orientationTimer);
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onOrientationChange);
    this.canvas.removeEventListener('webglcontextlost', this._onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this._onContextRestored);
    this.lobbySignTex?.dispose?.();
    this.lobbyDustTex?.dispose?.();
    this.scene?.environment?.dispose?.();
    this.track?.dispose?.();
    this.envManager?.dispose?.();
    this.scene?.traverse?.((obj) => {
      obj.geometry?.dispose?.();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m?.dispose?.());
      } else {
        obj.material?.dispose?.();
      }
    });
    this.audio?.dispose?.();
    this.renderer?.dispose?.();
  }

  _vibrate(pattern = 30) {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore blocked vibration calls
      }
    }
  }

  _triggerShake(intensity, dirX = 0, dirY = 1) {
    const scale = this.reducedScreenFx ? 0.15 : this.reducedMotion ? 0.25 : 1.0;
    this.shakeIntensity = intensity * scale;
    this.shakePhase = 0;
    const len = Math.hypot(dirX, dirY) || 1;
    this.shakeDir.set(dirX / len, dirY / len);
  }

  setReducedScreenFx(enabled) {
    this.reducedScreenFx = Boolean(enabled);
    this.player?.setReducedMotion?.(this.reducedMotion || this.reducedScreenFx);
  }

  setCityTheme(cityCfg) {
    this.cityTheme = cityCfg || null;
    if (cityCfg) {
      this.envManager?.setCity(cityCfg.id || cityCfg, this.state !== 'PLAYING');
      if (this.state === 'MENU') {
        this._applyLobbyAtmosphere();
      }
    }
  }

  setWeatherMode(mode) {
    this.envManager?.setWeather(mode);
    if (this.state !== 'PLAYING') {
      this.envManager?.snap(0, this.state === 'MENU' ? 'MENU' : null);
    }
  }

  setTimeMode(mode) {
    this.envManager?.setTimeMode(mode);
    if (this.state !== 'PLAYING') {
      this.envManager?.snap(0, this.state === 'MENU' ? 'MENU' : null);
    }
  }

  enterPhotoMode() {
    if (this.state !== 'PLAYING' && this.state !== 'PAUSED') return false;
    this.state = 'PHOTO';
    this.photoCamYaw = 0.55;
    this.photoCamDist = 5.6;
    return true;
  }

  exitPhotoMode() {
    if (this.state !== 'PHOTO') return;
    this.lastTime = performance.now();
    this.state = 'PAUSED';
  }

  rotatePhotoCamera(deltaYaw) {
    this.photoCamYaw += deltaYaw;
  }

  captureCanvasDataUrl() {
    try {
      this.renderer.render(this.scene, this.camera);
      return this.canvas.toDataURL('image/png');
    } catch {
      return '';
    }
  }

  _captureHighlightMoment(caption) {
    const shot = this.captureCanvasDataUrl();
    if (shot) {
      this.lastHighlightDataUrl = shot;
      this.lastHighlightCaption = caption;
    }
  }

  startRenderLoop() {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    const tick = (now) => {
      this.rafId = requestAnimationFrame(tick);
      if (this.contextLost) return;
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(rawDt, 0.05);
      this._fpsAccum += rawDt;
      this._fpsFrames += 1;
      if (this._fpsAccum >= 0.5) {
        this.fpsEstimate = Math.round(this._fpsFrames / this._fpsAccum);
        if (this.state === 'PLAYING' && this.qualityController?.recordFpsSample?.(this.fpsEstimate, this._fpsAccum)) {
          this._applyEffectiveQuality(this.qualityController.getEffectiveProfile());
        }
        this._fpsAccum = 0;
        this._fpsFrames = 0;
      }
      this._step(dt);
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  applyEquipment(
    characterCfg,
    boardCfg,
    baseMultiplier = 1,
    unlockedBoardPowers = [],
    runOpts = {}
  ) {
    this.player.setCharacterAppearance(characterCfg);
    this.player.setBoardAppearance(boardCfg);
    this.showcasePlayer.setCharacterAppearance(characterCfg);
    this.showcasePlayer.setBoardAppearance(boardCfg);
    this.powerUps.configureRun(baseMultiplier, unlockedBoardPowers, runOpts);
    if (boardCfg?.trailColor) {
      this._tmpTrailCol.set(boardCfg.trailColor);
    }
  }

  setShowcaseMode(active, characterCfg, boardCfg, showBoard = true) {
    this.showcaseShowBoard = showBoard;
    if (characterCfg) this.showcasePlayer.setCharacterAppearance(characterCfg);
    if (boardCfg) this.showcasePlayer.setBoardAppearance(boardCfg);

    const glowColor = showBoard ? boardCfg?.trailColor || '#00f5d4' : characterCfg?.jacketColor || '#38bdf8';
    this.showcaseFloorGlow.material.color.set(glowColor);
    this.showcaseHalo.material.color.set(glowColor);
    this.showcaseSpotLight.color.set(glowColor);

    if (active) {
      this.state = 'SHOWCASE';
      this.audio?.setSceneState?.('SHOWCASE');
      if (this.lobbyGroup) this.lobbyGroup.visible = false;
      this.showcaseGroup.visible = true;
      if (this.skyDome) this.skyDome.visible = false;
      this.scene.background.setHex(0x070d1e);
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
    } else {
      this.showcaseGroup.visible = false;
      if (this.skyDome) this.skyDome.visible = true;
      if (this.state === 'SHOWCASE') {
        this.state = 'MENU';
      }
      this.audio?.setSceneState?.(this.state);
      if (this.state === 'MENU') {
        this._applyLobbyAtmosphere();
      } else {
        this.envManager?.snap(this.distance);
      }
    }
  }

  rotateShowcase(deltaYaw) {
    this.showcaseYaw += deltaYaw;
  }

  toggleShowcaseAngle() {
    this.showcaseZoomed = !this.showcaseZoomed;
    this.showcaseYaw = this.showcaseZoomed ? 0.45 : -0.45;
  }

  getCameraMode() {
    return CAMERA_MODES[this.cameraModeIndex];
  }

  cycleCameraMode() {
    this.cameraModeIndex = (this.cameraModeIndex + 1) % CAMERA_MODES.length;
    this.audio.playClick();
    return this.getCameraMode();
  }

  activateFocus() {
    if (this.state !== 'PLAYING') return false;
    if (this.focusCharge < 100 || this.focusTimer > 0) return false;
    this.focusTimer = FOCUS_DURATION;
    this.audio.playFocusStart();
    this._emitBurst(this.player.x, this.player.y + 1.1, 0, 22, 0x38bdf8, 1.25);
    this.callbacks.onHudUpdate?.(this.getHudSnapshot());
    return true;
  }

  clearGhostData() {
    this.ghost.clearSavedPath();
  }

  setGhostEnabled(enabled) {
    this.ghost.setEnabled(enabled);
  }

  setWordHuntState(wordHunt) {
    this.track.setWordHuntState(wordHunt);
  }

  startNewRun(
    upgradeLevels,
    baseMultiplier,
    unlockedBoardPowers,
    characterCfg,
    boardCfg,
    wordHunt = null,
    options = {}
  ) {
    const fromLobby = this.state === 'MENU';
    this.showcaseGroup.visible = false;
    if (this.lobbyGroup) this.lobbyGroup.visible = false;
    if (options.cityCfg) this.setCityTheme(options.cityCfg);
    if (options.weatherMode) this.setWeatherMode(options.weatherMode);
    if (options.timeMode) this.setTimeMode(options.timeMode);
    this.envManager?.snap(0);

    this.runMode = options.modeCfg?.id || 'classic';
    this.modeDuration = options.modeCfg?.durationSec || 0;
    this.lastHighlightDataUrl = '';
    this.lastHighlightCaption = '';

    this.powerUps.setUpgradeLevels(upgradeLevels);
    this.powerUps.resetRun();
    this.powerUps.configureRun(baseMultiplier, unlockedBoardPowers, {
      extraCrewBonus: options.extraCrewBonus || 0,
      modeMultiplier: options.modeCfg?.modeMultiplier || 1,
      boardAllowed: options.modeCfg?.boardAllowed !== false,
    });
    this.player.setCharacterAppearance(characterCfg);
    this.player.setBoardAppearance(boardCfg);
    this.player.reset(fromLobby);
    this.chaser.reset();
    if (wordHunt) this.track.setWordHuntState(wordHunt);
    this.track.setRunMode(this.runMode);
    this.track.setBestMarkerDistance(options.bestDistanceMark || 0);
    this.track.reset();
    this.ghost.startRun();

    for (const p of this.particles) p.active = false;
    this._resetRibbonTrail(0, 0);
    if (this.skyDome) this.skyDome.visible = true;
    if (this.shockwaveRing) {
      this.shockwaveRing.visible = false;
      this.shockwaveState.active = false;
    }

    this.score = 0;
    this.runCoins = 0;
    this.runKeys = 0;
    this.distance = 0;
    this.runTime = 0;
    this.speed = this.runMode === 'coin_rush' ? START_SPEED + 3.0 : START_SPEED;
    this.slowdownTimer = 0;
    this.stumbleTimer = 0;
    this.crashTimer = 0;
    this.jetpackTrailTimer = 0;
    this.grindScoreTimer = 0;
    this.wasGrinding = false;
    this.revivesUsed = 0;
    this.wasOnTrainRoof = false;

    this.hitStopTimer = 0;
    this.shakeIntensity = 0;
    this.focusCharge = 0;
    this.focusTimer = 0;
    this.nearMissCombo = 0;
    this.nearMissTimer = 0;
    this.runNearMisses = 0;
    this.runMaxNearMissCombo = 0;
    this.timeScale = 1.0;

    if (!fromLobby) {
      this.camPos.set(0, 4.85, 8.4);
      this.camLook.set(0, 1.35, -15);
    }

    this.state = 'PLAYING';
    this.audio?.setSceneState?.('PLAYING');
    this.callbacks.onHudUpdate?.(this.getHudSnapshot());
  }

  pause() {
    if (this.state !== 'PLAYING') return;
    this.state = 'PAUSED';
    this.audio?.setSceneState?.('PAUSED');
  }

  resume() {
    if (this.state !== 'PAUSED') return;
    this.lastTime = performance.now();
    this.state = 'PLAYING';
    this.audio?.setSceneState?.('PLAYING');
  }

  returnToMenu() {
    this.showcaseGroup.visible = false;
    if (this.lobbyGroup) this.lobbyGroup.visible = true;
    if (this.skyDome) this.skyDome.visible = true;
    this.audio?.setSceneState?.('MENU');
    this.player.hiddenByCamera = false;
    this.ghost.hide();
    this._resetRibbonTrail(0, 0);
    if (this.shockwaveRing) {
      this.shockwaveRing.visible = false;
      this.shockwaveState.active = false;
    }
    this.state = 'MENU';
    this._applyLobbyAtmosphere();
    this.powerUps.resetRun();
    this.player.reset();
    this.chaser.reset();
    this.track.reset();
    this.stumbleTimer = 0;
    this.crashTimer = 0;
    this.hitStopTimer = 0;
    this.shakeIntensity = 0;
    this.focusCharge = 0;
    this.focusTimer = 0;
    this.nearMissCombo = 0;
    this.nearMissTimer = 0;
    this.runNearMisses = 0;
    this.runMaxNearMissCombo = 0;
    this.timeScale = 1.0;
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    this.camPos.set(0.32, 2.02, 4.32);
    this.camLook.set(0, 1.12, -2.8);
  }

  reviveRun() {
    if (this.state !== 'GAME_OVER') return;
    this.revivesUsed++;
    this.track.clearObstaclesNear(34);
    this.stumbleTimer = 0;
    this.slowdownTimer = 0;
    this.nearMissCombo = 0;
    this.nearMissTimer = 0;
    this.hitStopTimer = 0;
    this.shakeIntensity = 0;
    this.player.y = 0;
    this.player.velocityY = 0;
    this.player.isGrounded = true;
    this.player.x = this.player.laneTargetX;
    this.player.laneElapsed = LANE_SWITCH_DURATION;
    this.player.rollTimer = 0;
    this.player.pendingRoll = false;
    this.powerUps.grantInvincibility(2.5);
    this.chaser.reset();
    this.state = 'PLAYING';
    this.audio?.setSceneState?.('PLAYING');
    this.audio.playHoverboardActivate();
    this._emitBurst(this.player.x, 1.2, 0, 24, 0x38ef7d, 1.2);
  }

  activateHeadstart() {
    if (this.state !== 'PLAYING' || this.runTime > 5.5) return false;
    if (!this.callbacks.consumeBoosterFromInventory?.('headstarts')) return false;
    this.powerUps.activate('jetpack', 5.5);
    this.track.spawnJetpackCoins();
    this.audio.playPowerUp();
    this._emitBurst(this.player.x, this.player.y + 1, 0, 22, 0xff9f1c, 1.3);
    this.callbacks.onRunEvent?.('powerups', 1);
    return true;
  }

  activateScoreBooster() {
    if (this.state !== 'PLAYING' || this.runTime > 5.5) return false;
    if (this.powerUps.scoreBoosterCount >= 3) return false;
    if (!this.callbacks.consumeBoosterFromInventory?.('scoreBoosters')) return false;
    this.powerUps.activateScoreBooster();
    this.audio.playReward();
    this._emitBurst(this.player.x, this.player.y + 1.5, 0, 18, 0x38bdf8, 1.1);
    return true;
  }

  moveLeft() {
    if (this.state !== 'PLAYING') return;
    const fastZap = this.powerUps.hasBoardPower('zapSideways');
    if (this.player.changeLane(-1, fastZap)) {
      this.audio.playLaneSwitch();
      if (this.powerUps.hasHoverboard() && !this.player.isGrounded) {
        this.player.triggerTrick('kickflip');
      }
      if (this.powerUps.hasHoverboard() || this.speed > 26) {
        this._emitDirectionalBurst(this.player.x, this.player.y + 0.25, 0.2, 1, 0.35, 0.6, 5, 0x00f5d4, 0.75, 0.8);
      }
    }
  }

  moveRight() {
    if (this.state !== 'PLAYING') return;
    const fastZap = this.powerUps.hasBoardPower('zapSideways');
    if (this.player.changeLane(1, fastZap)) {
      this.audio.playLaneSwitch();
      if (this.powerUps.hasHoverboard() && !this.player.isGrounded) {
        this.player.triggerTrick('kickflip');
      }
      if (this.powerUps.hasHoverboard() || this.speed > 26) {
        this._emitDirectionalBurst(this.player.x, this.player.y + 0.25, 0.2, -1, 0.35, 0.6, 5, 0x00f5d4, 0.75, 0.8);
      }
    }
  }

  jump() {
    if (this.state !== 'PLAYING') return;
    if (this.powerUps.isJetpackActive()) return;
    this.player.requestJump();
  }

  rollOrSlam() {
    if (this.state !== 'PLAYING') return;
    const action = this.player.requestRollOrSlam(this.powerUps.isJetpackActive());
    if (action === 'roll') {
      this.audio.playRoll(false);
      this.callbacks.onRunEvent?.('rolls', 1);
      this._emitBurst(this.player.x, this.player.y + 0.25, 0, 7, 0xffb703, 0.7);
    } else if (action === 'slam') {
      this.audio.playRoll(true);
      this.callbacks.onRunEvent?.('rolls', 1);
    }
  }

  activateHoverboard() {
    if (this.state !== 'PLAYING') return false;
    if (this.powerUps.isJetpackActive() || this.powerUps.hasHoverboard()) return false;
    const owned = this.callbacks.consumeHoverboardFromInventory?.();
    if (!owned) return false;
    if (this.powerUps.activateHoverboard()) {
      this.audio.playHoverboardActivate();
      this._emitBurst(this.player.x, this.player.y + 0.3, 0, 18, 0x00f5d4, 0.95);
      this._triggerShockwave(this.player.x, this.player.y + 0.12, 0, 0x00f5d4, 2.8, 0.34);
      this.callbacks.onRunEvent?.('boards', 1);
      this.callbacks.onHudUpdate?.(this.getHudSnapshot());
      return true;
    }
    return false;
  }

  getHudSnapshot() {
    const speedRatio = THREE.MathUtils.clamp(
      (this.speed - START_SPEED) / (MAX_SPEED - START_SPEED),
      0,
      1
    );
    const modeRemaining =
      this.modeDuration > 0 ? Math.max(0, this.modeDuration - this.runTime) : 0;
    return {
      score: Math.floor(this.score),
      coins: this.runCoins,
      keys: this.runKeys,
      distance: Math.floor(this.distance),
      multiplier: this.powerUps.getScoreMultiplier(),
      speed: Math.round(this.speed),
      speedRatio: this.reducedScreenFx ? 0 : speedRatio,
      reducedScreenFx: this.reducedScreenFx,
      isJetpack: this.powerUps.isJetpackActive(),
      isJackpot: this.powerUps.isJackpotActive(),
      secretRouteRemaining: this.track.secretRouteRemaining || 0,
      nearMissCombo: this.nearMissCombo,
      runMode: this.runMode,
      modeDuration: this.modeDuration,
      modeRemaining,
      runTime: this.runTime,
      scoreBoosterCount: this.powerUps.scoreBoosterCount,
      stumbleDanger: this.stumbleTimer > 0,
      stumbleTimer: this.stumbleTimer,
      stumbleWindow: STUMBLE_WINDOW,
      focusCharge: this.focusCharge,
      focusActive: this.focusTimer > 0,
      cameraModeLabel: this.getCameraMode().label,
      powerUps: this.powerUps.getActiveHudItems(),
      ghostDeltaMeters: this.ghost.getDeltaMeters(),
      fps: this.fpsEstimate,
      qualityTier: this.effectiveQualityTier,
      qualityMode: this.qualityPreset,
      viewportClass: this._viewportParams?.viewportClass || 'desktop',
    };
  }

  /**
   * Delegates atmosphere/time progression to EnvironmentManager.
   */
  _applyDayNightCycle(dist) {
    this.envManager?.snap(dist);
  }

  _updateClouds(dt) {
    if (!this.clouds) return;
    for (const c of this.clouds) {
      c.mesh.position.x += c.speed * dt;
      if (c.mesh.position.x > 72) c.mesh.position.x = -72;
    }
  }

  _step(dt) {
    if (this.state === 'SHOWCASE') {
      if (this.envManager?.weatherPoints) this.envManager.weatherPoints.visible = false;
      this.audio?.stopAmbient?.();
      this._updateParticles(dt);
      this.showcaseTime += dt;
      this.showcasePlayer.poseShowcase(this.showcaseShowBoard, this.showcaseYaw, this.showcaseTime);
      this.showcaseFloorGlow.scale.setScalar(0.95 + Math.sin(this.showcaseTime * 2.5) * 0.06);
      this.showcaseHalo.rotation.z = this.showcaseTime * 0.35;
      const camZ = this.showcaseZoomed ? 5.1 : 6.45;
      const camY = this.showcaseShowBoard ? 140.72 : 140.82;
      const lookY = this.showcaseZoomed ? 139.95 : 139.75;
      this.camera.position.set(0, camY, camZ);
      this.camera.lookAt(0, lookY, 0);
      return;
    }

    if (this.state === 'MENU') {
      this._updateParticles(dt);
      this._updateClouds(dt);
      this.envManager?.update(dt, { distance: 0, worldSpeed: 10, playerX: 0, overrideMode: 'MENU' });
      this.audio?.stopAmbient?.();
      const t = performance.now() * 0.0014;
      if (this.lobbyGroup) {
        this.lobbyGroup.visible = true;
        if (this.lobbyAccentLight) {
          this.lobbyAccentLight.intensity = 2.2 + Math.sin(t * 2.1) * 0.65;
        }
        if (this.lobbyWarmLight) {
          this.lobbyWarmLight.intensity = 1.35 + Math.cos(t * 1.7) * 0.35;
        }
        if (this.lobbyHeroPad) {
          const padScale = 1 + Math.sin(t * 2.6) * 0.06;
          this.lobbyHeroPad.scale.set(padScale, padScale, 1);
          this.lobbyHeroPad.material.opacity = 0.34 + Math.sin(t * 2.6) * 0.1;
        }
        if (this.lobbyDustPoints && !this.reducedMotion) {
          const posAttr = this.lobbyDustPoints.geometry.getAttribute('position');
          const arr = posAttr.array;
          for (let i = 0; i < this.lobbyDustState.length; i++) {
            const st = this.lobbyDustState[i];
            arr[i * 3 + 1] += st.vy * dt;
            arr[i * 3] = st.baseX + Math.sin(t * 1.1 + st.phase) * 0.25;
            if (arr[i * 3 + 1] > 4.5) arr[i * 3 + 1] = 0.25;
          }
          posAttr.needsUpdate = true;
        }
        if (this.lobbyTrains) {
          for (const tr of this.lobbyTrains) {
            tr.z += tr.speed * tr.dir * dt;
            if (tr.dir > 0 && tr.z > 22) tr.z = -95 - Math.random() * 20;
            if (tr.dir < 0 && tr.z < -110) tr.z = 16 + Math.random() * 14;
            tr.mesh.position.set(tr.x, Math.sin(t * 6 + tr.x) * 0.014, tr.z);
          }
        }
      }
      this.player.hiddenByCamera = false;
      this.player.poseLobby(t);
      this.chaser.poseLobby(t);

      // Smooth damped cinematic camera drift & subtle cursor parallax around centered character
      const px = this.reducedMotion ? 0 : this.lobbyPointerX * 0.36;
      const py = this.reducedMotion ? 0 : this.lobbyPointerY * 0.14;
      const driftX = this.reducedMotion ? 0 : Math.sin(t * 0.44) * 0.32;
      const driftY = this.reducedMotion ? 0 : Math.cos(t * 0.35) * 0.07;
      const driftZ = this.reducedMotion ? 0 : Math.sin(t * 0.28) * 0.16;

      this._tmpLobbyDesiredPos.set(0.32 + driftX + px, 2.02 + driftY - py, 4.35 + driftZ);
      this._tmpLobbyDesiredLook.set(px * 0.18, 1.14 - py * 0.12, -2.8);
      const camLerp = 1 - Math.exp(-3.6 * dt);
      this.camPos.lerp(this._tmpLobbyDesiredPos, camLerp);
      this.camLook.lerp(this._tmpLobbyDesiredLook, camLerp);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      curveUniforms.uCurveOriginZ.value = this.camera.position.z - 11.5;
      return;
    }

    if (this.state === 'PAUSED') {
      return;
    }

    if (this.state === 'PHOTO') {
      const targetX = this.player.x + Math.sin(this.photoCamYaw) * this.photoCamDist;
      const targetZ = Math.cos(this.photoCamYaw) * this.photoCamDist;
      this.camera.position.set(targetX, this.player.y + 1.9, targetZ);
      this.camera.lookAt(this.player.x, this.player.y + 1.0, 0);
      return;
    }

    // ~40ms micro-freeze hit-stop while still letting directional camera shake kick!
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      this._updateCamera(dt, this.state === 'GAME_OVER' || this.state === 'CRASHING');
      return;
    }

    if (this.state === 'CRASHING') {
      this.audio?.stopAmbient?.();
      this.crashTimer = Math.max(0, this.crashTimer - dt);
      const progress = 1 - this.crashTimer / 0.86;
      this._updateParticles(dt * 0.35);
      this.player.poseCrashing(progress);
      this.chaser.update(dt * 0.85, 0, this.player.x, this.player.y, 0, this.runTime, true);
      this._updateCamera(dt, true);
      if (this.crashTimer <= 0) {
        this.state = 'GAME_OVER';
        this.audio?.setSceneState?.('GAME_OVER');
        const data = this.pendingGameOverData;
        this.pendingGameOverData = null;
        if (data) this.callbacks.onGameOver?.(data);
      }
      return;
    }

    if (this.state === 'GAME_OVER') {
      this._updateParticles(dt);
      this.player.hiddenByCamera = false;
      this.chaser.update(dt, 0, this.player.x, this.player.y, 0, this.runTime, true);
      this._updateCamera(dt, true);
      return;
    }

    // --- PLAYING ---
    // Focus Slow-Motion timer runs in real time while scaling simulation dt!
    if (this.focusTimer > 0) {
      this.focusTimer = Math.max(0, this.focusTimer - dt);
      this.focusCharge = (this.focusTimer / FOCUS_DURATION) * 100;
    }
    const targetScale = this.focusTimer > 0 ? FOCUS_TIME_SCALE : 1.0;
    this.timeScale += (targetScale - this.timeScale) * Math.min(1, dt * 12);
    const worldDt = dt * this.timeScale;

    this._updateParticles(worldDt);
    this._updateClouds(worldDt);

    const wasJetpack = this.powerUps.isJetpackActive();
    const wasSecretRoute = (this.track.secretRouteRemaining || 0) > 0;
    this.runTime += worldDt;
    this.powerUps.update(worldDt);
    if (wasJetpack && !this.powerUps.isJetpackActive()) {
      this.powerUps.grantInvincibility(1.15);
    }

    if (this.nearMissTimer > 0) {
      this.nearMissTimer = Math.max(0, this.nearMissTimer - worldDt);
      if (this.nearMissTimer === 0) {
        this.nearMissCombo = 0;
      }
    }

    if (this.stumbleTimer > 0) this.stumbleTimer = Math.max(0, this.stumbleTimer - worldDt);
    if (this.slowdownTimer > 0) this.slowdownTimer = Math.max(0, this.slowdownTimer - worldDt);

    const diffState = computeDynamicDifficulty({
      distance: this.distance,
      runTime: this.runTime,
      runMode: this.runMode,
      hasJetpack: this.powerUps.isJetpackActive(),
      hasBoardSpeed: this.powerUps.hasBoardPower('speedUp'),
      hasSlowdown: this.slowdownTimer > 0,
    });
    this.speed = diffState.speed;
    this.track.setDifficulty(diffState);

    const deltaDist = this.speed * worldDt;
    this.distance += deltaDist;
    const mult = this.powerUps.getScoreMultiplier();
    const boardScoreBonus = this.powerUps.hasBoardPower('speedUp') ? 1.2 : 1.0;
    this.score += deltaDist * 1.25 * mult * boardScoreBonus;

    this.envManager?.update(worldDt, {
      distance: this.distance,
      worldSpeed: this.speed,
      playerX: this.player.x,
    });
    if (this.envManager) {
      const sum = this.envManager.getActiveSummary();
      this.audio?.setAmbientEnvironment?.({
        ambientType: sum.weatherCfg.ambientType,
        ambientHz: sum.weatherCfg.ambientHz + (sum.timeId === 'night' ? -28 : 0),
        ambientGain: sum.weatherCfg.ambientGain,
        active: true,
      });
    }

    this.track.update(
      worldDt,
      this.speed,
      this.player.x,
      this.player.y,
      this.powerUps.isMagnetActive(),
      this.powerUps.isJetpackActive()
    );
    if (wasSecretRoute && (this.track.secretRouteRemaining || 0) <= 0) {
      this.powerUps.grantInvincibility(1.25);
      this.track.clearObstaclesNear(20);
    }

    // Check Timed Run Mode completion (e.g. 60s Coin Rush)
    if (this.modeDuration > 0 && this.runTime >= this.modeDuration) {
      this._finishTimedMode();
      return;
    }

    const supportY = this.powerUps.isJetpackActive()
      ? 0
      : this.track.getSupportHeightAt(this.player.x, this.player.y);
    const shadowSupportY = this.track.getShadowSurfaceHeightAt(this.player.x, this.player.y);
    const isGrinding =
      !this.powerUps.isJetpackActive() && this.track.isGrindingAt(this.player.x, this.player.y);

    if (isGrinding && !this.wasGrinding) {
      this.callbacks.onUnlockSticker?.('stk_grind');
      this.callbacks.onCloseCall?.({
        label: '⚡ RAIL GRIND!',
        bonus: 80 * mult,
        focusReady: this.focusCharge >= 100,
      });
    }
    this.wasGrinding = isGrinding;

    const isOnRoof = supportY >= TRAIN_HEIGHT - 0.1;
    if (isOnRoof && !this.wasOnTrainRoof) {
      this.callbacks.onRunEvent?.('roofs', 1);
    }
    this.wasOnTrainRoof = isOnRoof;

    this.player.hiddenByCamera = this.getCameraMode().id === 'FIRST_PERSON';

    this.player.update(
      worldDt,
      this.speed,
      supportY,
      {
        shadowSupportY,
        isGrinding,
        onTrainRoof: isOnRoof,
        runTime: this.runTime,
        magnet: this.powerUps.isMagnetActive(),
        jetpack: this.powerUps.isJetpackActive(),
        sneakers: this.powerUps.isSneakersActive(),
        hoverboard: this.powerUps.hasHoverboard(),
        invincible: this.powerUps.isInvincible(),
        doubleJump: this.powerUps.hasBoardPower('doubleJump'),
        smoothDrift: this.powerUps.hasBoardPower('smoothDrift'),
        stayLow: this.powerUps.hasBoardPower('stayLow'),
      },
      {
        onFootstep: (surface) => {
          this.audio.playFootstep?.(surface);
        },
        onJump: (isSuper) => {
          this.audio.playJump(isSuper);
          if (this.powerUps.hasHoverboard()) {
            this.player.triggerTrick(isSuper ? 'spin360' : 'kickflip');
          }
          this.callbacks.onRunEvent?.('jumps', 1);
          this._emitBurst(
            this.player.x,
            this.player.y + 0.15,
            0,
            isSuper ? 14 : 6,
            isSuper ? 0x38ef7d : 0xe2e8f0,
            isSuper ? 0.95 : 0.7,
            isSuper ? 1.15 : 0.9
          );
          if (isSuper) {
            this._triggerShockwave(this.player.x, this.player.y + 0.08, 0, 0x38ef7d, 2.4, 0.30);
          }
        },
        onLandRoll: () => {
          this.audio.playRoll(true);
          this._emitBurst(this.player.x, this.player.y + 0.2, 0, 12, 0xffb703, 0.85, 1.0);
          if (this.powerUps.isSneakersActive()) {
            this._triggerShockwave(this.player.x, this.player.y + 0.08, 0, 0x38ef7d, 2.2, 0.28);
          }
        },
        onBufferedLane: () => {
          this.audio.playLaneSwitch();
        },
        onBufferedRoll: () => {
          this.audio.playRoll(false);
          this.callbacks.onRunEvent?.('rolls', 1);
          this._emitBurst(this.player.x, this.player.y + 0.25, 0, 7, 0xffb703, 0.7);
        },
        onDustStep: (px, py) => {
          if (this.getCameraMode().id !== 'FIRST_PERSON') {
            this._emitBurst(px, py + 0.08, 0.25, 2, 0xd6cfc2, 0.35, 0.75);
          }
        },
        onGrindStep: (px, py) => {
          const hasSparkPerk = this.powerUps.hasBoardPower('railGrind');
          this.score += (hasSparkPerk ? 18 : 10) * mult;
          if (this.getCameraMode().id !== 'FIRST_PERSON') {
            this._emitDirectionalBurst(
              px,
              py + 0.08,
              0.3,
              0,
              0.4,
              1,
              hasSparkPerk ? 5 : 3,
              hasSparkPerk ? 0x00f5d4 : 0xfacc15,
              0.8,
              0.85
            );
          }
        },
      }
    );

    // Subtle board sparks when surfing on hoverboard
    if (this.powerUps.hasHoverboard() && !this.powerUps.isJetpackActive() && Math.random() < 0.35) {
      this._emitBurst(this.player.x, this.player.y + 0.12, 0.45, 1, 0x00f5d4, 0.35, 0.75);
    }

    // Continuous twin Jetpack exhaust trails during flight
    if (this.powerUps.isJetpackActive()) {
      this.jetpackTrailTimer -= worldDt;
      if (this.jetpackTrailTimer <= 0) {
        this.jetpackTrailTimer = 0.045;
        this._emitBurst(this.player.x - 0.14, this.player.y + 0.72, 0.48, 2, 0xff9f1c, 0.45, 1.05);
        this._emitBurst(this.player.x + 0.14, this.player.y + 0.72, 0.48, 2, 0xfef08a, 0.4, 0.85);
      }
    }

    // Hoverboard dynamic ribbon trail & kinetic speed sparks on active boosts
    this._updateRibbonTrail(
      worldDt,
      this.speed,
      this.powerUps.hasHoverboard() && !this.powerUps.isJetpackActive(),
      this.player.x,
      this.player.y
    );
    const boostTrailActive =
      this.powerUps.hasBoardPower('speedUp') || this.focusTimer > 0;
    if (boostTrailActive && this.getCameraMode().id !== 'FIRST_PERSON') {
      this.speedSparkCooldown -= worldDt;
      if (this.speedSparkCooldown <= 0) {
        this.speedSparkCooldown = 0.085;
        this._emitDirectionalBurst(this.player.x, this.player.y + 0.55, 0.3, 0, 0.25, 1, 2, 0x00f5d4, 0.6, 0.72);
      }
    }

    this.chaser.update(
      worldDt,
      this.speed,
      this.player.x,
      this.player.y,
      this.stumbleTimer,
      this.runTime,
      false
    );

    this.ghost.update(
      worldDt,
      this.runTime,
      this.distance,
      this.player.x,
      this.player.y,
      this.player.isRolling()
    );

    this.track.updateRivalMarkers(this.distance, (rv) => {
      this.score += 200 * mult;
      this.audio.playReward();
      this._emitBurst(this.player.x, this.player.y + 1.4, 0, 20, 0x00f5d4, 1.1);
      this.callbacks.onCloseCall?.({
        label: rv.kind === 'best' ? '🏆 PASSED BEST MARK!' : `⚡ PASSED ${rv.sub} RIVAL!`,
        bonus: 200 * mult,
        focusReady: this.focusCharge >= 100,
      });
      this._captureHighlightMoment(`Passed ${rv.sub} Marker!`);
    });

    const playerBox = this.player.getHitbox();
    this.track.collectPickups(
      playerBox,
      (cx, cy, cz) => {
        const coinWorth = this.powerUps.isJackpotActive() ? 2 : 1;
        this.runCoins += coinWorth;
        this.score += 10 * mult * coinWorth;
        this.audio.playCoin();
        this._emitBurst(cx, cy, cz, 6, 0xffd100, 0.65);
        this._emitBurst(cx, cy + 0.1, cz, 3, 0xffffff, 0.55);
        this.callbacks.onRunEvent?.('coins', coinWorth);
      },
      (type) => {
        if (type === 'key') {
          this.runKeys += 1;
          this.audio.playKey();
          this._emitBurst(this.player.x, this.player.y + 1.0, 0, 18, 0x38bdf8, 1.1);
          this.callbacks.onKeyCollected?.(1);
          return;
        }
        if (type === 'jackpot') {
          this.runCoins += 150;
          this.powerUps.activateJackpot(6.0);
          this.audio.playReward();
          this._triggerShockwave(this.player.x, this.player.y + 0.15, 0, 0xc084fc, 5.2, 0.42);
          this._emitBurst(this.player.x, this.player.y + 1.2, 0, 28, 0xfde047, 1.3);
          this.callbacks.onUnlockSticker?.('stk_jackpot');
          this.callbacks.onCloseCall?.({
            label: '💎 JACKPOT +150 🪙 · 2X!',
            bonus: 250 * mult,
            focusReady: this.focusCharge >= 100,
          });
          return;
        }
        this.powerUps.activate(type);
        this.audio.playPowerUp();
        this.player.triggerReaction('pickup', 0.42);
        this.callbacks.onRunEvent?.('powerups', 1);
        const color =
          type === 'magnet'
            ? 0xff4d6d
            : type === 'jetpack'
              ? 0xff9f1c
              : type === 'sneakers'
                ? 0x38ef7d
                : 0x38bdf8;
        this._emitBurst(this.player.x, this.player.y + 1.0, 0, 18, color, 1.05);
        if (type === 'jetpack') {
          this.track.spawnJetpackCoins();
        }
      },
      (char, letterIndex, wx, wy, wz) => {
        this.audio.playReward();
        this.score += 120 * mult;
        this._emitBurst(wx, wy, wz, 20, 0xc084fc, 1.15);
        this._emitBurst(wx, wy + 0.2, wz, 10, 0xfde047, 0.9);
        const updated = this.callbacks.onWordLetterCollected?.(char, letterIndex);
        if (updated) this.track.setWordHuntState(updated);
      },
      (vx, vy, vz) => {
        this.audio.playPowerUp();
        this.score += 200 * mult;
        this.track.activateSecretRoute(5.5);
        this.powerUps.activate('jetpack', 5.5);
        this._triggerShockwave(vx, vy, vz, 0x00f5d4, 6.4, 0.45);
        this._emitBurst(vx, vy, vz, 30, 0x00f5d4, 1.35);
        this.callbacks.onRunEvent?.('secretRoute', 1);
        this.callbacks.onUnlockSticker?.('stk_vault');
        this.callbacks.onCloseCall?.({
          label: '🌀 SECRET ROUTE!',
          bonus: 200 * mult,
          focusReady: this.focusCharge >= 100,
        });
        this._captureHighlightMoment('Entered Secret Route!');
      }
    );

    // Close Calls / Near-Miss Combo System + Collisions
    if (!this.powerUps.isJetpackActive() && !this.powerUps.isInvincible()) {
      const closeCalls = this.track.checkCloseCalls(playerBox, this.player);
      for (const cc of closeCalls) {
        this.nearMissCombo = Math.min(8, this.nearMissCombo + 1);
        this.nearMissTimer = NEAR_MISS_WINDOW_SEC;
        this.runNearMisses += 1;
        this.runMaxNearMissCombo = Math.max(this.runMaxNearMissCombo || 0, this.nearMissCombo);
        const reward = calculateNearMissReward({
          baseBonus: 150,
          combo: this.nearMissCombo,
          multiplier: mult,
        });
        this.score += reward.scoreBonus;
        if (this.focusTimer <= 0) {
          this.focusCharge = Math.min(100, this.focusCharge + reward.focusGain);
        }
        this.audio.playCloseCall(reward.combo);
        const dodgeDir = Math.sign(this.player.lane - this.player.previousLane) || 1;
        this.player.triggerReaction('nearMiss', 0.45, dodgeDir);
        const baseLabel =
          cc.kind === 'rollUnder'
            ? 'BARRIER SLIDE!'
            : cc.kind === 'gateClear'
              ? '⚡ GATE PASS!'
              : 'NEAR MISS!';
        const label = reward.combo > 1 ? `🔥 ${baseLabel} x${reward.combo}` : baseLabel;
        this.callbacks.onCloseCall?.({
          label,
          bonus: reward.scoreBonus,
          combo: reward.combo,
          focusReady: this.focusCharge >= 100,
        });
        if (cc.kind === 'rollUnder') {
          this._emitDirectionalBurst(this.player.x, this.player.y + 0.6, -0.1, 0, 0.6, 1, 10, 0xffbe0b, 0.95, 0.95);
        } else {
          this._emitDirectionalBurst(
            this.player.x,
            this.player.y + 0.9,
            0,
            this.player.lane - this.player.previousLane,
            0.4,
            0.8,
            8,
            0x38bdf8,
            0.9,
            0.85
          );
        }
      }

      const collision = this.track.checkCollision(
        playerBox,
        this.player.x,
        this.player.lane,
        this.player.laneTargetX
      );

      if (collision.kind === 'stumble') {
        this.nearMissCombo = 0;
        this.nearMissTimer = 0;
        if (this.stumbleTimer > 0) {
          this._handleFatalCollision(0, -1);
        } else {
          this.stumbleTimer = STUMBLE_WINDOW;
          this.slowdownTimer = 0.85;
          this.hitStopTimer = 0.04;
          const dirX = Math.sign(this.player.previousLane - this.player.lane) || 1;
          this._triggerShake(0.42, dirX, 0.45);
          this._vibrate(30);
          this.player.bounceBackToPreviousLane();
          this.player.triggerReaction('stumble', 0.65, dirX);
          this.audio.playStumble();
          this._emitDirectionalBurst(this.player.x, this.player.y + 0.9, 0, dirX, 0.7, 0.8, 16, 0xffbe0b, 1.0);
        }
      } else if (collision.kind === 'crash') {
        this._handleFatalCollision(0, -1);
      }
    }

    this._updateCamera(dt, false);
    this.callbacks.onHudUpdate?.(this.getHudSnapshot());
  }

  _handleFatalCollision(shakeDirX = 0, shakeDirY = -1) {
    if (this.powerUps.consumeHoverboardOnHit()) {
      this.track.clearObstaclesNear(28);
      this.stumbleTimer = 0;
      this.slowdownTimer = 0;
      this.hitStopTimer = 0.042;
      this._triggerShake(0.48, shakeDirX, shakeDirY);
      this._vibrate([30, 25, 30]);
      this.audio.playHoverboardBreak();
      this._emitBurst(this.player.x, this.player.y + 0.6, 0, 34, 0x00f5d4, 1.45);
      this._emitBurst(this.player.x, this.player.y + 0.8, 0, 18, 0xffbe0b, 1.2);
      this._triggerShockwave(this.player.x, this.player.y + 0.18, 0, 0x00f5d4, 6.2, 0.45);
      return;
    }

    this.state = 'CRASHING';
    this.audio?.setSceneState?.('CRASHING');
    this.crashTimer = 0.86;
    this.player.hiddenByCamera = false;
    this.hitStopTimer = 0.045;
    this._triggerShake(0.68, shakeDirX, shakeDirY);
    this._vibrate(30);
    this.audio.playCrash();
    this._emitBurst(this.player.x, this.player.y + 1.0, 0, 30, 0xff4d6d, 1.3);

    const finalScore = Math.floor(this.score);
    const prevBest = this.callbacks.getHighScore?.() ?? 0;
    this.ghost.commitIfNewBest(finalScore > prevBest);
    if (!this.lastHighlightDataUrl) {
      this._captureHighlightMoment(`${Math.floor(this.distance)}m Crash Moment!`);
    }

    this.pendingGameOverData = {
      score: finalScore,
      coins: this.runCoins,
      keys: this.runKeys,
      distance: Math.floor(this.distance),
      revivesUsed: this.revivesUsed,
      nearMisses: this.runNearMisses || 0,
      maxNearMissCombo: this.runMaxNearMissCombo || 0,
      durationSec: Math.max(0, Math.round(this.runTime || 0)),
      modeId: this.runMode,
      timedComplete: false,
      highlightDataUrl: this.lastHighlightDataUrl,
      highlightCaption: this.lastHighlightCaption,
    };
  }

  _finishTimedMode() {
    this.state = 'GAME_OVER';
    this.audio?.setSceneState?.('GAME_OVER');
    this.player.hiddenByCamera = false;
    this.player.triggerVictory(3.0);
    this.audio.playVictory();
    this._emitBurst(this.player.x, this.player.y + 1.2, 0, 32, 0xfde047, 1.3);
    const finalScore = Math.floor(this.score);
    const prevBest = this.callbacks.getHighScore?.() ?? 0;
    this.ghost.commitIfNewBest(finalScore > prevBest);
    if (!this.lastHighlightDataUrl) {
      this._captureHighlightMoment(`Completed ${this.runMode} Mode!`);
    }
    this.callbacks.onGameOver?.({
      score: finalScore,
      coins: this.runCoins,
      keys: this.runKeys,
      distance: Math.floor(this.distance),
      revivesUsed: this.revivesUsed,
      nearMisses: this.runNearMisses || 0,
      maxNearMissCombo: this.runMaxNearMissCombo || 0,
      durationSec: Math.max(0, Math.round(this.runTime || 0)),
      modeId: this.runMode,
      timedComplete: true,
      highlightDataUrl: this.lastHighlightDataUrl,
      highlightCaption: this.lastHighlightCaption,
    });
  }

  _updateCamera(dt, isGameOver) {
    const isJetpack = this.powerUps.isJetpackActive();
    const isBoardSpeed = this.powerUps.hasBoardPower('speedUp');
    const mode = isGameOver ? 'CHASE' : this.getCameraMode().id;
    const vp = computeResponsiveCameraParams({
      width: window.innerWidth,
      height: Math.max(1, window.innerHeight),
      mode,
      isCoarse: this.hardwareProfile?.isCoarse,
    });
    this._viewportParams = vp;

    // Dynamic FOV (Speed Warp: 62 -> 76 + responsive narrow portrait FOV boost)
    const speedRatio = THREE.MathUtils.clamp(
      (this.speed - START_SPEED) / (MAX_SPEED - START_SPEED),
      0,
      1
    );
    const targetFov =
      isGameOver || this.reducedScreenFx
        ? 62 + vp.fovOffset
        : THREE.MathUtils.clamp(
            62 +
              vp.fovOffset +
              speedRatio * 8 +
              (isJetpack ? 6 : 0) +
              (isBoardSpeed ? 4 : 0) -
              (this.slowdownTimer > 0 ? 4 : 0),
            59,
            82
          );
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 5.5);
      this.camera.updateProjectionMatrix();
    }

    let targetCamX = this.player.x * 0.50;
    let targetCamY = isGameOver ? 3.85 + vp.camYOffset : 4.85 + vp.camYOffset + this.player.y * 0.56 + (isJetpack ? 0.72 : 0);
    let targetCamZ = isGameOver
      ? 8.8 + vp.camZOffset
      : 8.35 + vp.camZOffset + (isJetpack ? 1.65 : 0) + (this.stumbleTimer > 0 ? 0.4 : 0);
    let targetLookX = this.player.x * 0.40;
    let targetLookY = this.player.y * 0.48 + 1.35;
    let targetLookZ = -15;

    if (mode === 'LOW') {
      targetCamX = this.player.x * 0.68;
      targetCamY = 2.25 + vp.camYOffset * 0.5 + this.player.y * 0.65 + (isJetpack ? 0.6 : 0);
      targetCamZ = 5.1 + vp.camZOffset * 0.8 + (isJetpack ? 1.2 : 0);
      targetLookX = this.player.x * 0.48;
      targetLookY = this.player.y * 0.55 + 1.38;
      targetLookZ = -18;
    } else if (mode === 'FIRST_PERSON') {
      const rolling = this.player.isRolling();
      targetCamX = this.player.x;
      targetCamY = this.player.y + (rolling ? 0.58 : 1.54);
      targetCamZ = -0.18;
      targetLookX = this.player.x * 0.92;
      targetLookY = this.player.y + (rolling ? 0.46 : 1.34);
      targetLookZ = -24;
    }

    const smooth = mode === 'FIRST_PERSON' ? Math.min(1, dt * 22) : Math.min(1, dt * 8.5);
    this.camPos.x += (targetCamX - this.camPos.x) * smooth;
    this.camPos.y += (targetCamY - this.camPos.y) * smooth;
    this.camPos.z += (targetCamZ - this.camPos.z) * smooth;

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeIntensity > 0) {
      this.shakePhase += dt * 58;
      const wave = Math.sin(this.shakePhase) * this.shakeIntensity;
      shakeX = this.shakeDir.x * wave + (Math.random() - 0.5) * this.shakeIntensity * 0.25;
      shakeY = this.shakeDir.y * Math.abs(wave) * 0.85 + (Math.random() - 0.5) * this.shakeIntensity * 0.2;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.9);
    }

    this.camera.position.set(this.camPos.x + shakeX, this.camPos.y + shakeY, this.camPos.z);

    const lookSmooth = mode === 'FIRST_PERSON' ? Math.min(1, dt * 22) : Math.min(1, dt * 10);
    this.camLook.x += (targetLookX - this.camLook.x) * lookSmooth;
    this.camLook.y += (targetLookY - this.camLook.y) * lookSmooth;
    this.camLook.z += (targetLookZ - this.camLook.z) * lookSmooth;
    this.camera.lookAt(this.camLook.x, this.camLook.y, this.camLook.z);

    this.sunLight.position.set(this.player.x + 14, this.sunLight.position.y, 14);
    this.sunLight.target.position.set(this.player.x, 0, -10);
    if (this.rimLight) {
      this.rimLight.position.set(this.player.x - 10, 9, -14);
      this.rimLight.target.position.set(this.player.x, this.player.y + 1.2, 0);
    }

    curveUniforms.uCurveOriginZ.value = this.camera.position.z - 11.5;
  }
}
