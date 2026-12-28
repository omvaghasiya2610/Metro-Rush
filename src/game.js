import * as THREE from 'three';
import { Player, InspectorChaser, LANE_SWITCH_DURATION } from './player.js';
import { TrackManager, TRAIN_HEIGHT } from './trackManager.js';
import { curveUniforms } from './textures.js';
import { PowerUpManager } from './powerUpManager.js';
import { GhostRunner } from './ghostRunner.js';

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

function createWhiteBrickTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e7eef6';
  ctx.fillRect(0, 0, 512, 512);

  const rows = 14;
  const cols = 6;
  const bw = 512 / cols;
  const bh = 512 / rows;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (bw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const shade = 240 + ((r * 7 + c * 13) % 12);
      ctx.fillStyle = `rgb(${shade}, ${shade + 4}, ${Math.min(255, shade + 9)})`;
      ctx.fillRect(c * bw + offset + 3, r * bh + 3, bw - 6, bh - 6);
    }
  }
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
    this.timeScale = 1.0;

    this.camPos = new THREE.Vector3(0, 4.85, 8.4);
    this.camLook = new THREE.Vector3(0, 1.35, -15);

    // Pre-allocated Day/Night colors (zero per-frame GC)
    this.dayColors = {
      day: {
        sky: new THREE.Color(0x74ccf4),
        skyTop: new THREE.Color(0x1d4ed8),
        skyMid: new THREE.Color(0x60a5fa),
        skyHorizon: new THREE.Color(0xbfe9ff),
        fog: new THREE.Color(0x90dbf4),
        sun: new THREE.Color(0xfff6e3),
        rim: new THREE.Color(0x7dd3fc),
        hemiSky: new THREE.Color(0xeef9ff),
        hemiGround: new THREE.Color(0x6b705c),
        sunInt: 1.72,
        hemiInt: 1.18,
        rimInt: 0.9,
        sunY: 24,
        night: 0,
      },
      sunset: {
        sky: new THREE.Color(0xf9735b),
        skyTop: new THREE.Color(0x4c1d95),
        skyMid: new THREE.Color(0xea580c),
        skyHorizon: new THREE.Color(0xfde047),
        fog: new THREE.Color(0xffb085),
        sun: new THREE.Color(0xffb703),
        rim: new THREE.Color(0xfdba74),
        hemiSky: new THREE.Color(0xffd6a5),
        hemiGround: new THREE.Color(0x6d597a),
        sunInt: 1.5,
        hemiInt: 1.08,
        rimInt: 1.05,
        sunY: 14,
        night: 0.25,
      },
      night: {
        sky: new THREE.Color(0x0b122b),
        skyTop: new THREE.Color(0x020617),
        skyMid: new THREE.Color(0x0f172a),
        skyHorizon: new THREE.Color(0x1e3a8a),
        fog: new THREE.Color(0x162044),
        sun: new THREE.Color(0x93c5fd),
        rim: new THREE.Color(0x38bdf8),
        hemiSky: new THREE.Color(0x64748b),
        hemiGround: new THREE.Color(0x1e1b4b),
        sunInt: 0.98,
        hemiInt: 0.76,
        rimInt: 1.25,
        sunY: 22,
        night: 1.0,
      },
    };
    this._tmpSky = new THREE.Color();
    this._tmpSkyTop = new THREE.Color();
    this._tmpSkyMid = new THREE.Color();
    this._tmpSkyHorizon = new THREE.Color();
    this._tmpFog = new THREE.Color();
    this._tmpSun = new THREE.Color();
    this._tmpRim = new THREE.Color();
    this._tmpHemiSky = new THREE.Color();
    this._tmpHemiGround = new THREE.Color();
    this._tmpTrailCol = new THREE.Color(0x00f5d4);
    this.speedSparkCooldown = 0;
    this.cityTheme = null;

    // 3D ME Showcase state
    this.showcaseShowBoard = true;
    this.showcaseYaw = -0.45;
    this.showcaseZoomed = false;
    this.showcaseTime = 0;

    this.lastTime = 0;
    this.rafId = null;

    this._initScene();
    this._initParticles();
    this._initRibbonTrail();
    this._initShowcaseStage();

    this.player = new Player();
    this.scene.add(this.player.root);

    this.chaser = new InspectorChaser();
    this.scene.add(this.chaser.root);

    this.track = new TrackManager(this.scene);
    this.track.reset();

    this.ghost = new GhostRunner(this.scene);

    this._bindResize();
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

    const wallTex = createWhiteBrickTexture();
    wallTex.repeat.set(6, 3);
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 22),
      new THREE.MeshBasicMaterial({ map: wallTex, fog: false })
    );
    wall.position.set(0, 3.0, -4.8);
    this.showcaseGroup.add(wall);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 22),
      new THREE.MeshBasicMaterial({ color: 0xe6edf5, fog: false })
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
    const col = new THREE.Color(colorHex);
    let spawned = 0;
    for (let i = 0; i < PARTICLE_POOL_SIZE && spawned < count; i++) {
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
      this.particleMesh.setColorAt(i, col);
      spawned++;
    }
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  _emitDirectionalBurst(x, y, z, dirX, dirY, dirZ, count, colorHex, speedScale = 1, baseScale = 1.05) {
    const col = new THREE.Color(colorHex);
    let spawned = 0;
    for (let i = 0; i < PARTICLE_POOL_SIZE && spawned < count; i++) {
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
      this.particleMesh.setColorAt(i, col);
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

  _bindResize() {
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = Math.max(1, window.innerHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    });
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
  }

  setCityTheme(cityCfg) {
    this.cityTheme = cityCfg || null;
    if (cityCfg) {
      this.dayColors.day.sky.setHex(cityCfg.skyDay ?? 0x74ccf4);
      this.dayColors.day.skyTop.setHex(cityCfg.skyTop ?? 0x1d4ed8);
      this.dayColors.day.skyMid.setHex(cityCfg.skyMid ?? 0x60a5fa);
      this.dayColors.day.skyHorizon.setHex(cityCfg.skyHorizon ?? 0xbfe9ff);
      this.dayColors.day.fog.setHex(cityCfg.fogDay ?? 0x90dbf4);
      this.track.setCityTheme(cityCfg);
      if (this.state !== 'SHOWCASE') {
        this._applyDayNightCycle(this.distance);
      }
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
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(rawDt, 0.05);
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
      this.showcaseGroup.visible = true;
      if (this.skyDome) this.skyDome.visible = false;
      this.scene.background.setHex(0xeaf1f8);
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
    } else {
      this.showcaseGroup.visible = false;
      if (this.skyDome) this.skyDome.visible = true;
      this._applyDayNightCycle(0);
      if (this.state === 'SHOWCASE') {
        this.state = 'MENU';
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
    if (options.cityCfg) this.setCityTheme(options.cityCfg);
    this._applyDayNightCycle(0);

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
    this.timeScale = 1.0;

    if (!fromLobby) {
      this.camPos.set(0, 4.85, 8.4);
      this.camLook.set(0, 1.35, -15);
    }

    this.state = 'PLAYING';
    this.callbacks.onHudUpdate?.(this.getHudSnapshot());
  }

  pause() {
    if (this.state !== 'PLAYING') return;
    this.state = 'PAUSED';
  }

  resume() {
    if (this.state !== 'PAUSED') return;
    this.lastTime = performance.now();
    this.state = 'PLAYING';
  }

  returnToMenu() {
    this.showcaseGroup.visible = false;
    if (this.skyDome) this.skyDome.visible = true;
    this.player.hiddenByCamera = false;
    this.ghost.hide();
    this._resetRibbonTrail(0, 0);
    if (this.shockwaveRing) {
      this.shockwaveRing.visible = false;
      this.shockwaveState.active = false;
    }
    this._applyDayNightCycle(0);
    this.state = 'MENU';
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
    this.timeScale = 1.0;
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    this.camPos.set(0, 4.85, 8.4);
    this.camLook.set(0, 1.35, -15);
  }

  reviveRun() {
    if (this.state !== 'GAME_OVER') return;
    this.revivesUsed++;
    this.track.clearObstaclesNear(34);
    this.stumbleTimer = 0;
    this.slowdownTimer = 0;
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
    };
  }

  /**
   * Smoothly transitions Bright Day -> Golden Sunset -> Neon Night every 1,000 meters.
   */
  _applyDayNightCycle(dist) {
    const cyclePos = (dist % 3000) / 1000; // 0..3
    const { day, sunset, night } = this.dayColors;

    let from = day;
    let to = day;
    let alpha = 0;

    if (cyclePos < 0.75) {
      from = day;
      to = day;
      alpha = 0;
    } else if (cyclePos < 1.0) {
      from = day;
      to = sunset;
      alpha = (cyclePos - 0.75) / 0.25;
    } else if (cyclePos < 1.75) {
      from = sunset;
      to = sunset;
      alpha = 0;
    } else if (cyclePos < 2.0) {
      from = sunset;
      to = night;
      alpha = (cyclePos - 1.75) / 0.25;
    } else if (cyclePos < 2.75) {
      from = night;
      to = night;
      alpha = 0;
    } else {
      from = night;
      to = day;
      alpha = (cyclePos - 2.75) / 0.25;
    }

    this._tmpSky.copy(from.sky).lerp(to.sky, alpha);
    this._tmpSkyTop.copy(from.skyTop).lerp(to.skyTop, alpha);
    this._tmpSkyMid.copy(from.skyMid).lerp(to.skyMid, alpha);
    this._tmpSkyHorizon.copy(from.skyHorizon).lerp(to.skyHorizon, alpha);
    this._tmpFog.copy(from.fog).lerp(to.fog, alpha);
    this._tmpSun.copy(from.sun).lerp(to.sun, alpha);
    this._tmpRim.copy(from.rim).lerp(to.rim, alpha);
    this._tmpHemiSky.copy(from.hemiSky).lerp(to.hemiSky, alpha);
    this._tmpHemiGround.copy(from.hemiGround).lerp(to.hemiGround, alpha);

    this.scene.background.copy(this._tmpSky);
    if (this.skyUniforms) {
      this.skyUniforms.uSkyTop.value.copy(this._tmpSkyTop);
      this.skyUniforms.uSkyMid.value.copy(this._tmpSkyMid);
      this.skyUniforms.uSkyHorizon.value.copy(this._tmpSkyHorizon);
    }
    this.scene.fog.color.copy(this._tmpFog);
    this.sunLight.color.copy(this._tmpSun);
    this.sunLight.intensity = THREE.MathUtils.lerp(from.sunInt, to.sunInt, alpha);
    this.sunLight.position.y = THREE.MathUtils.lerp(from.sunY, to.sunY, alpha);

    if (this.rimLight) {
      this.rimLight.color.copy(this._tmpRim);
      this.rimLight.intensity = THREE.MathUtils.lerp(from.rimInt, to.rimInt, alpha);
    }

    this.hemiLight.color.copy(this._tmpHemiSky);
    this.hemiLight.groundColor.copy(this._tmpHemiGround);
    this.hemiLight.intensity = THREE.MathUtils.lerp(from.hemiInt, to.hemiInt, alpha);

    const nightFactor = THREE.MathUtils.lerp(from.night, to.night, alpha);
    this.track.setNightIntensity(nightFactor);
    this.sunDiscMat.color.setHex(nightFactor > 0.5 ? 0xe0f2fe : 0xfff3b0);
    this.cloudMat.opacity = Math.max(0.18, 0.9 - nightFactor * 0.65);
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
      const t = performance.now() * 0.0015;
      this.player.hiddenByCamera = false;
      this.player.poseLobby(t);
      this.chaser.poseLobby(t);
      this.camPos.set(0.65 + Math.sin(t * 0.5) * 0.22, 2.25, 4.35);
      this.camLook.set(0, 1.05, -2.5);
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
      this.crashTimer = Math.max(0, this.crashTimer - dt);
      const progress = 1 - this.crashTimer / 0.86;
      this._updateParticles(dt * 0.35);
      this.player.poseCrashing(progress);
      this.chaser.update(dt * 0.85, 0, this.player.x, this.player.y, 0, this.runTime, true);
      this._updateCamera(dt, true);
      if (this.crashTimer <= 0) {
        this.state = 'GAME_OVER';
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
    this.runTime += worldDt;
    this.powerUps.update(worldDt);
    if (wasJetpack && !this.powerUps.isJetpackActive()) {
      this.powerUps.grantInvincibility(1.15);
    }

    if (this.stumbleTimer > 0) this.stumbleTimer = Math.max(0, this.stumbleTimer - worldDt);
    if (this.slowdownTimer > 0) this.slowdownTimer = Math.max(0, this.slowdownTimer - worldDt);

    const targetSpeed =
      START_SPEED + (MAX_SPEED - START_SPEED) * (1 - Math.exp(-this.distance / 780));
    const jetpackBoost = this.powerUps.isJetpackActive() ? 1.34 : 1.0;
    const boardSpeedBoost = this.powerUps.hasBoardPower('speedUp') ? 1.22 : 1.0;
    const stumblePenalty = this.slowdownTimer > 0 ? 0.68 : 1.0;
    this.speed = targetSpeed * jetpackBoost * boardSpeedBoost * stumblePenalty;

    const deltaDist = this.speed * worldDt;
    this.distance += deltaDist;
    const mult = this.powerUps.getScoreMultiplier();
    const boardScoreBonus = this.powerUps.hasBoardPower('speedUp') ? 1.2 : 1.0;
    this.score += deltaDist * 1.25 * mult * boardScoreBonus;

    this._applyDayNightCycle(this.distance);

    this.track.update(
      worldDt,
      this.speed,
      this.player.x,
      this.player.y,
      this.powerUps.isMagnetActive(),
      this.powerUps.isJetpackActive()
    );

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
        onJump: (isSuper) => {
          this.audio.playJump(isSuper);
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
        this.powerUps.activate('jetpack', 4.5);
        this.track.spawnJetpackCoins();
        this._triggerShockwave(vx, vy, vz, 0x00f5d4, 6.4, 0.45);
        this._emitBurst(vx, vy, vz, 30, 0x00f5d4, 1.35);
        this.callbacks.onUnlockSticker?.('stk_vault');
        this.callbacks.onCloseCall?.({
          label: '🌀 SECRET VAULT FLIGHT!',
          bonus: 200 * mult,
          focusReady: this.focusCharge >= 100,
        });
        this._captureHighlightMoment('Entered Secret Vault!');
      }
    );

    // Close Calls + Collisions
    if (!this.powerUps.isJetpackActive() && !this.powerUps.isInvincible()) {
      const closeCalls = this.track.checkCloseCalls(playerBox, this.player);
      for (const cc of closeCalls) {
        const bonus = 150 * mult;
        this.score += bonus;
        if (this.focusTimer <= 0) {
          this.focusCharge = Math.min(100, this.focusCharge + FOCUS_GAIN_PER_CLOSE_CALL);
        }
        this.audio.playCloseCall();
        const label =
          cc.kind === 'rollUnder'
            ? 'BARRIER SLIDE!'
            : cc.kind === 'gateClear'
              ? '⚡ GATE PASS!'
              : 'CLOSE CALL!';
        this.callbacks.onCloseCall?.({
          label,
          bonus,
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
      modeId: this.runMode,
      timedComplete: false,
      highlightDataUrl: this.lastHighlightDataUrl,
      highlightCaption: this.lastHighlightCaption,
    };
  }

  _finishTimedMode() {
    this.state = 'GAME_OVER';
    this.player.hiddenByCamera = false;
    this.audio.playReward();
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

    // Dynamic FOV (Speed Warp: 62 -> 76, clamped cleanly if Reduced Screen FX is ON)
    const speedRatio = THREE.MathUtils.clamp(
      (this.speed - START_SPEED) / (MAX_SPEED - START_SPEED),
      0,
      1
    );
    const targetFov =
      isGameOver || this.reducedScreenFx
        ? 62
        : THREE.MathUtils.clamp(
            62 +
              speedRatio * 8 +
              (isJetpack ? 6 : 0) +
              (isBoardSpeed ? 4 : 0) -
              (this.slowdownTimer > 0 ? 4 : 0),
            59,
            76
          );
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 5.5);
      this.camera.updateProjectionMatrix();
    }

    let targetCamX = this.player.x * 0.50;
    let targetCamY = isGameOver ? 3.85 : 4.85 + this.player.y * 0.56 + (isJetpack ? 0.72 : 0);
    let targetCamZ = isGameOver
      ? 8.8
      : 8.35 + (isJetpack ? 1.65 : 0) + (this.stumbleTimer > 0 ? 0.4 : 0);
    let targetLookX = this.player.x * 0.40;
    let targetLookY = this.player.y * 0.48 + 1.35;
    let targetLookZ = -15;

    if (mode === 'LOW') {
      targetCamX = this.player.x * 0.68;
      targetCamY = 2.25 + this.player.y * 0.65 + (isJetpack ? 0.6 : 0);
      targetCamZ = 5.1 + (isJetpack ? 1.2 : 0);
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
