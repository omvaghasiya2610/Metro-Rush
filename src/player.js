import * as THREE from 'three';
import { BOARDS, CHARACTERS } from './catalog.js';
import { CharacterAnimationManager } from './animation/animationManager.js';

export const LANE_WIDTH = 2.6;
export const GRAVITY = -46.0;
export const JUMP_VELOCITY = 14.2;
export const SUPER_JUMP_VELOCITY = 19.2;
export const FAST_FALL_VELOCITY = -36.0;
export const JETPACK_CRUISE_Y = 6.2;
export const LANE_SWITCH_DURATION = 0.12;

export const PLAYER_HALF_W = 0.36;
export const PLAYER_HALF_D = 0.28;
export const PLAYER_STAND_HEIGHT = 1.76;
export const PLAYER_ROLL_HEIGHT = 0.75;

function damp(current, target, lambda, dt) {
  return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));
}

function createSoftShadowTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(6, 10, 20, 0.78)');
  grad.addColorStop(0.55, 'rgba(6, 10, 20, 0.36)');
  grad.addColorStop(1, 'rgba(6, 10, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Stylized cartoon low-poly runner with anatomically accurate articulated elbows/knees,
 * center-of-mass tuck roll, expressive face, streetwear hoodie, and customizable boards/outfits.
 */
export class Player {
  constructor() {
    this.root = new THREE.Group();
    this.visual = new THREE.Group();
    this.root.add(this.visual);

    // Center-of-mass pivot used for smooth forward tuck rolls without squashing
    this.rollPivot = new THREE.Group();
    this.rollPivot.position.set(0, 0.56, 0);
    this.bodyRig = new THREE.Group();
    this.bodyRig.position.set(0, -0.56, 0);
    this.rollPivot.add(this.bodyRig);
    this.visual.add(this.rollPivot);

    this.lane = 0;
    this.previousLane = 0;
    this.x = 0;
    this.laneStartX = 0;
    this.laneTargetX = 0;
    this.laneElapsed = LANE_SWITCH_DURATION;
    this.currentSwitchDuration = LANE_SWITCH_DURATION;

    this.y = 0;
    this.velocityY = 0;
    this.isGrounded = true;
    this.supportY = 0;
    this.midAirJumpsUsed = 0;

    this.rollTimer = 0;
    this.pendingRoll = false;
    this.isSlamming = false;
    this.stayLowActive = false;
    this.squashY = 1;
    this.squashXZ = 1;

    this.jumpBufferTimer = 0;
    this.coyoteTimer = 0;
    this.rollBufferTimer = 0;
    this.queuedLaneDir = 0;
    this.laneBufferTimer = 0;
    this.timeSinceLaneSwitch = 99;
    this.fastZapPreferred = false;

    this.runCycle = 0;
    this.dustTimer = 0;
    this.grindSparkTimer = 0;
    this.stumbleWobble = 0;
    this.jetpackBlend = 0;
    this.startTurnTimer = 0;
    this.hiddenByCamera = false;
    this.idleStyle = 'hero';
    this.animManager = new CharacterAnimationManager();

    this._buildCharacterMesh();
    this.setCharacterAppearance(CHARACTERS[0]);
    this.setBoardAppearance(BOARDS[0]);
  }

  _buildCharacterMesh() {
    this.mats = {
      skin: new THREE.MeshStandardMaterial({ color: 0xffc69e, roughness: 0.62 }),
      cheek: new THREE.MeshStandardMaterial({ color: 0xf4847a, roughness: 0.7 }),
      jacket: new THREE.MeshStandardMaterial({
        color: 0xff3b5c,
        emissive: 0x3b0d18,
        emissiveIntensity: 0.16,
        roughness: 0.44,
      }),
      trim: new THREE.MeshStandardMaterial({ color: 0x1b263b, roughness: 0.48 }),
      pants: new THREE.MeshStandardMaterial({ color: 0x264653, roughness: 0.66 }),
      shoe: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x334155,
        emissiveIntensity: 0.1,
        roughness: 0.38,
      }),
      shoeAccent: new THREE.MeshStandardMaterial({ color: 0x00d2ff, roughness: 0.35 }),
      hat: new THREE.MeshStandardMaterial({ color: 0x00b4d8, roughness: 0.42 }),
      hatAccent: new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.35 }),
      hair: new THREE.MeshStandardMaterial({ color: 0x2b1e16, roughness: 0.72 }),
      pack: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.46 }),
      sclera: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 }),
      pupil: new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.2 }),
      strap: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.48 }),
      visorTint: new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        emissive: 0x0284c7,
        emissiveIntensity: 0.42,
        roughness: 0.2,
      }),

      boardDeck: new THREE.MeshStandardMaterial({ color: 0x4cc936, roughness: 0.28, metalness: 0.22 }),
      boardTrim: new THREE.MeshStandardMaterial({
        color: 0xffd100,
        emissive: 0x00bbf9,
        emissiveIntensity: 0.56,
        roughness: 0.22,
      }),
      boardAccent: new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.3 }),
      hoverGlow: new THREE.MeshBasicMaterial({
        color: 0x80ed99,
        transparent: true,
        opacity: 0.46,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    };

    // --- Pelvis / Hips ---
    this.hipsGroup = new THREE.Group();
    this.hipsGroup.position.set(0, 0.84, 0);
    this.bodyRig.add(this.hipsGroup);

    const pelvis = new THREE.Mesh(
      new THREE.CylinderGeometry(0.20, 0.21, 0.18, 12),
      this.mats.pants
    );
    pelvis.scale.set(1.12, 1, 0.82);
    pelvis.position.y = -0.02;
    pelvis.castShadow = true;
    this.hipsGroup.add(pelvis);

    const belt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.215, 0.215, 0.06, 12),
      this.mats.trim
    );
    belt.scale.set(1.12, 1, 0.84);
    belt.position.y = 0.05;
    this.hipsGroup.add(belt);

    // --- Torso / Streetwear Hoodie ---
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 0.88, 0);
    this.bodyRig.add(this.torsoGroup);

    const torso = new THREE.Mesh(
      new THREE.CylinderGeometry(0.225, 0.245, 0.50, 14),
      this.mats.jacket
    );
    torso.scale.set(1.12, 1, 0.78);
    torso.position.y = 0.26;
    torso.castShadow = true;
    this.torsoGroup.add(torso);

    const hoodieHem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.252, 0.248, 0.10, 14),
      this.mats.trim
    );
    hoodieHem.scale.set(1.13, 1, 0.80);
    hoodieHem.position.y = 0.04;
    this.torsoGroup.add(hoodieHem);

    const chestBadge = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.085, 0),
      this.mats.hatAccent
    );
    chestBadge.scale.set(1.1, 1.1, 0.35);
    chestBadge.position.set(0.09, 0.34, -0.185);
    this.torsoGroup.add(chestBadge);

    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.155, 0.048, 8, 16),
      this.mats.jacket
    );
    collar.rotation.x = Math.PI / 2 + 0.18;
    collar.position.set(0, 0.51, 0.02);
    this.torsoGroup.add(collar);

    const backHood = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 10),
      this.mats.trim
    );
    backHood.scale.set(1.08, 0.68, 0.92);
    backHood.position.set(0, 0.48, 0.14);
    this.torsoGroup.add(backHood);

    const cordGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.17, 6);
    const cordL = new THREE.Mesh(cordGeo, this.mats.strap);
    cordL.position.set(-0.055, 0.40, -0.185);
    cordL.rotation.z = 0.08;
    const cordR = new THREE.Mesh(cordGeo, this.mats.strap);
    cordR.position.set(0.055, 0.40, -0.185);
    cordR.rotation.z = -0.08;
    this.torsoGroup.add(cordL, cordR);

    // Backpack + Spray Cans
    this.backpackMesh = new THREE.Group();
    this.backpackMesh.position.set(0, 0.25, 0.21);
    const packBody = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.15, 0.20, 6, 12),
      this.mats.pack
    );
    packBody.scale.set(1.15, 1, 0.62);
    packBody.castShadow = true;
    const packPocket = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.10, 0.08, 4, 10),
      this.mats.trim
    );
    packPocket.scale.set(1.15, 1, 0.5);
    packPocket.position.set(0, -0.06, 0.07);

    const canGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.16, 10);
    const canL = new THREE.Mesh(
      canGeo,
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35 })
    );
    canL.position.set(-0.08, 0.18, 0.02);
    canL.rotation.z = 0.18;
    const canR = new THREE.Mesh(
      canGeo,
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 })
    );
    canR.position.set(0.08, 0.18, 0.02);
    canR.rotation.z = -0.18;
    const nozzleGeo = new THREE.CylinderGeometry(0.016, 0.02, 0.04, 8);
    const nozL = new THREE.Mesh(nozzleGeo, this.mats.strap);
    nozL.position.set(-0.095, 0.27, 0.02);
    const nozR = new THREE.Mesh(nozzleGeo, this.mats.strap);
    nozR.position.set(0.095, 0.27, 0.02);
    this.backpackMesh.add(packBody, packPocket, canL, canR, nozL, nozR);
    this.torsoGroup.add(this.backpackMesh);

    // Jetpack
    this.jetpackGroup = new THREE.Group();
    this.jetpackGroup.position.set(0, 0.28, 0.24);
    this.jetpackGroup.visible = false;
    this.torsoGroup.add(this.jetpackGroup);

    const tankGeo = new THREE.CylinderGeometry(0.085, 0.095, 0.46, 12);
    const matTank = new THREE.MeshStandardMaterial({ color: 0xff9f1c, metalness: 0.35, roughness: 0.28 });
    const leftTank = new THREE.Mesh(tankGeo, matTank);
    leftTank.position.x = -0.11;
    const rightTank = new THREE.Mesh(tankGeo, matTank);
    rightTank.position.x = 0.11;
    const capConeGeo = new THREE.ConeGeometry(0.088, 0.12, 12);
    const capL = new THREE.Mesh(capConeGeo, this.mats.jacket);
    capL.position.set(-0.11, 0.29, 0);
    const capR = new THREE.Mesh(capConeGeo, this.mats.jacket);
    capR.position.set(0.11, 0.29, 0);
    this.jetpackGroup.add(leftTank, rightTank, capL, capR);

    const flameGeo = new THREE.ConeGeometry(0.09, 0.48, 10);
    flameGeo.rotateX(Math.PI);
    const matFlame = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    this.leftFlame = new THREE.Mesh(flameGeo, matFlame);
    this.leftFlame.position.set(-0.11, -0.40, 0);
    this.rightFlame = new THREE.Mesh(flameGeo, matFlame);
    this.rightFlame.position.set(0.11, -0.40, 0);
    this.jetpackGroup.add(this.leftFlame, this.rightFlame);

    // --- Expressive Cartoon Head ---
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.56, 0);
    this.torsoGroup.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.10, 10), this.mats.skin);
    neck.position.y = 0.03;
    this.headGroup.add(neck);

    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.215, 18, 14), this.mats.skin);
    headMesh.scale.set(1.0, 1.08, 0.96);
    headMesh.position.y = 0.23;
    headMesh.castShadow = true;
    this.headGroup.add(headMesh);

    const earGeo = new THREE.SphereGeometry(0.052, 8, 8);
    const earL = new THREE.Mesh(earGeo, this.mats.skin);
    earL.position.set(-0.205, 0.22, 0.01);
    const earR = new THREE.Mesh(earGeo, this.mats.skin);
    earR.position.set(0.205, 0.22, 0.01);
    this.headGroup.add(earL, earR);

    const eyeGeo = new THREE.SphereGeometry(0.044, 10, 10);
    const eyeL = new THREE.Mesh(eyeGeo, this.mats.sclera);
    eyeL.scale.set(0.95, 1.25, 0.55);
    eyeL.position.set(-0.075, 0.255, -0.185);
    const eyeR = new THREE.Mesh(eyeGeo, this.mats.sclera);
    eyeR.scale.set(0.95, 1.25, 0.55);
    eyeR.position.set(0.075, 0.255, -0.185);

    const pupilGeo = new THREE.SphereGeometry(0.025, 8, 8);
    const pupL = new THREE.Mesh(pupilGeo, this.mats.pupil);
    pupL.scale.set(0.9, 1.15, 0.6);
    pupL.position.set(-0.073, 0.255, -0.205);
    const pupR = new THREE.Mesh(pupilGeo, this.mats.pupil);
    pupR.scale.set(0.9, 1.15, 0.6);
    pupR.position.set(0.073, 0.255, -0.205);

    const browGeo = new THREE.CapsuleGeometry(0.014, 0.05, 4, 6);
    browGeo.rotateZ(Math.PI / 2);
    const browL = new THREE.Mesh(browGeo, this.mats.hair);
    browL.position.set(-0.078, 0.32, -0.19);
    browL.rotation.z = 0.14;
    const browR = new THREE.Mesh(browGeo, this.mats.hair);
    browR.position.set(0.078, 0.32, -0.19);
    browR.rotation.z = -0.14;

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), this.mats.cheek);
    nose.scale.set(1.05, 0.85, 0.9);
    nose.position.set(0, 0.20, -0.21);

    const smile = new THREE.Mesh(
      new THREE.TorusGeometry(0.048, 0.011, 6, 12, Math.PI * 0.78),
      this.mats.pupil
    );
    smile.rotation.z = Math.PI * 1.11;
    smile.position.set(0, 0.155, -0.195);

    this.headGroup.add(eyeL, eyeR, pupL, pupR, browL, browR, nose, smile);

    const hairBack = new THREE.Mesh(
      new THREE.SphereGeometry(0.222, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      this.mats.hair
    );
    hairBack.position.set(0, 0.25, 0.01);
    hairBack.rotation.x = 0.25;
    this.headGroup.add(hairBack);

    this.headgear = {};

    // 1. Cap
    const capGroup = new THREE.Group();
    const capDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.228, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      this.mats.hat
    );
    capDome.position.set(0, 0.265, 0.01);
    capDome.castShadow = true;
    const capBrim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.22, 0.035, 14, 1, false, -Math.PI * 0.42, Math.PI * 0.84),
      this.mats.hatAccent
    );
    capBrim.position.set(0, 0.28, 0.08);
    capBrim.rotation.y = Math.PI;
    const capLogo = new THREE.Mesh(new THREE.CircleGeometry(0.055, 10), this.mats.hatAccent);
    capLogo.position.set(0, 0.36, -0.195);
    capLogo.rotation.y = Math.PI;
    for (const bx of [-0.09, -0.02, 0.06, 0.12]) {
      const curl = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), this.mats.hair);
      curl.position.set(bx, 0.36, -0.16);
      capGroup.add(curl);
    }
    capGroup.add(capDome, capBrim, capLogo);
    this.headGroup.add(capGroup);
    this.headgear.cap = capGroup;

    // 2. Beanie
    const beanieGroup = new THREE.Group();
    const beanieCrown = new THREE.Mesh(
      new THREE.SphereGeometry(0.23, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
      this.mats.hat
    );
    beanieCrown.position.set(0, 0.275, 0.01);
    const beanieRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.20, 0.048, 8, 18),
      this.mats.hatAccent
    );
    beanieRim.rotation.x = Math.PI / 2;
    beanieRim.position.set(0, 0.31, 0);
    const puffGeo = new THREE.SphereGeometry(0.105, 10, 10);
    const puffL = new THREE.Mesh(puffGeo, this.mats.hair);
    puffL.position.set(-0.22, 0.23, 0.07);
    const puffR = new THREE.Mesh(puffGeo, this.mats.hair);
    puffR.position.set(0.22, 0.23, 0.07);
    beanieGroup.add(beanieCrown, beanieRim, puffL, puffR);
    this.headGroup.add(beanieGroup);
    this.headgear.beanie = beanieGroup;

    // 3. Visor
    const visorGroup = new THREE.Group();
    const hiTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.20, 0.18, 0.22, 14),
      this.mats.hair
    );
    hiTop.position.set(0, 0.42, 0.01);
    const shades = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.048, 0.22, 6, 10),
      this.mats.visorTint
    );
    shades.rotation.z = Math.PI / 2;
    shades.scale.set(1, 1, 0.55);
    shades.position.set(0, 0.255, -0.20);
    visorGroup.add(hiTop, shades);
    this.headGroup.add(visorGroup);
    this.headgear.visor = visorGroup;

    // 4. Mohawk
    const mohawkGroup = new THREE.Group();
    for (let m = 0; m < 4; m++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.24, 8), this.mats.hat);
      spike.position.set(0, 0.46 - m * 0.015, -0.10 + m * 0.09);
      spike.rotation.x = -0.25 + m * 0.22;
      mohawkGroup.add(spike);
    }
    this.headGroup.add(mohawkGroup);
    this.headgear.mohawk = mohawkGroup;

    // 5. Cyber Goggles
    const gogglesGroup = new THREE.Group();
    const techHood = new THREE.Mesh(
      new THREE.SphereGeometry(0.238, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6),
      this.mats.hat
    );
    techHood.position.set(0, 0.26, 0.01);
    const gogFrame = new THREE.Mesh(
      new THREE.TorusGeometry(0.062, 0.016, 8, 14),
      this.mats.hatAccent
    );
    const gogL = gogFrame.clone();
    gogL.position.set(-0.08, 0.26, -0.205);
    const gogR = gogFrame.clone();
    gogR.position.set(0.08, 0.26, -0.205);
    const lensGeo = new THREE.CircleGeometry(0.052, 12);
    const lensL = new THREE.Mesh(lensGeo, this.mats.visorTint);
    lensL.rotation.y = Math.PI;
    lensL.position.set(-0.08, 0.26, -0.21);
    const lensR = new THREE.Mesh(lensGeo, this.mats.visorTint);
    lensR.rotation.y = Math.PI;
    lensR.position.set(0.08, 0.26, -0.21);
    gogglesGroup.add(techHood, gogL, gogR, lensL, lensR);
    this.headGroup.add(gogglesGroup);
    this.headgear.goggles = gogglesGroup;

    // 6. Royal Crown
    const crownGroup = new THREE.Group();
    const crownBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.19, 0.11, 14),
      this.mats.hat
    );
    crownBand.position.set(0, 0.42, 0);
    for (let k = 0; k < 5; k++) {
      const ang = (k / 5) * Math.PI * 2;
      const pt = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.13, 6), this.mats.hatAccent);
      pt.position.set(Math.sin(ang) * 0.17, 0.52, Math.cos(ang) * 0.17);
      crownGroup.add(pt);
    }
    crownGroup.add(crownBand);
    this.headGroup.add(crownGroup);
    this.headgear.crown = crownGroup;

    // --- Articulated Arms (elbow.rotation.x > 0 bends forearm FORWARD toward -Z!) ---
    const buildArm = (side) => {
      const shoulderPivot = new THREE.Group();
      shoulderPivot.position.set(side * 0.30, 0.44, 0);

      const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.082, 10, 8), this.mats.jacket);
      shoulderPivot.add(shoulderCap);

      const upperArm = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.064, 0.13, 4, 10),
        this.mats.jacket
      );
      upperArm.position.y = -0.11;
      upperArm.castShadow = true;
      shoulderPivot.add(upperArm);

      const elbowPivot = new THREE.Group();
      elbowPivot.position.set(0, -0.22, 0);
      shoulderPivot.add(elbowPivot);

      const forearm = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.054, 0.12, 4, 10),
        this.mats.jacket
      );
      forearm.position.y = -0.10;
      forearm.castShadow = true;
      const wristband = new THREE.Mesh(
        new THREE.CylinderGeometry(0.058, 0.058, 0.045, 10),
        this.mats.hatAccent
      );
      wristband.position.y = -0.18;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.066, 10, 8), this.mats.skin);
      hand.position.y = -0.24;
      hand.castShadow = true;

      elbowPivot.add(forearm, wristband, hand);
      this.torsoGroup.add(shoulderPivot);
      return { shoulderPivot, elbowPivot };
    };

    const leftArmRig = buildArm(-1);
    this.leftArmPivot = leftArmRig.shoulderPivot;
    this.leftElbowPivot = leftArmRig.elbowPivot;

    const rightArmRig = buildArm(1);
    this.rightArmPivot = rightArmRig.shoulderPivot;
    this.rightElbowPivot = rightArmRig.elbowPivot;

    // --- Articulated Legs (knee.rotation.x < 0 bends shin BACKWARD toward +Z!) ---
    const matSuperSole = new THREE.MeshStandardMaterial({
      color: 0x38ef7d,
      emissive: 0x10b981,
      emissiveIntensity: 0.55,
      roughness: 0.3,
    });

    const buildLeg = (side) => {
      const hipPivot = new THREE.Group();
      hipPivot.position.set(side * 0.135, 0.80, 0);

      const thigh = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.088, 0.18, 4, 10),
        this.mats.pants
      );
      thigh.position.y = -0.15;
      thigh.castShadow = true;
      hipPivot.add(thigh);

      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -0.32, 0);
      hipPivot.add(kneePivot);

      const shin = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.075, 0.18, 4, 10),
        this.mats.pants
      );
      shin.position.y = -0.15;
      shin.castShadow = true;

      const cuff = new THREE.Mesh(
        new THREE.CylinderGeometry(0.082, 0.076, 0.055, 10),
        this.mats.trim
      );
      cuff.position.y = -0.28;

      const sneakerGroup = new THREE.Group();
      sneakerGroup.position.set(0, -0.39, -0.04);

      const upperShoe = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.095, 0.13, 6, 10),
        this.mats.shoe
      );
      upperShoe.rotation.x = Math.PI / 2;
      upperShoe.scale.set(1.05, 1, 0.82);
      upperShoe.position.y = 0.02;
      upperShoe.castShadow = true;

      const tongue = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.10, 0.09),
        this.mats.shoeAccent
      );
      tongue.position.set(0, 0.09, -0.03);
      tongue.rotation.x = -0.28;

      const outsole = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.104, 0.14, 6, 10),
        this.mats.shoeAccent
      );
      outsole.rotation.x = Math.PI / 2;
      outsole.scale.set(1.08, 1, 0.38);
      outsole.position.y = -0.05;

      const superSole = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.128, 0.18, 6, 10),
        matSuperSole
      );
      superSole.rotation.x = Math.PI / 2;
      superSole.scale.set(1.12, 1, 0.55);
      superSole.position.y = -0.045;
      superSole.visible = false;

      sneakerGroup.add(upperShoe, tongue, outsole, superSole);
      kneePivot.add(shin, cuff, sneakerGroup);
      this.bodyRig.add(hipPivot);
      return { hipPivot, kneePivot, superSole };
    };

    const leftLegRig = buildLeg(-1);
    this.leftLegPivot = leftLegRig.hipPivot;
    this.leftKneePivot = leftLegRig.kneePivot;
    this.leftSuperSole = leftLegRig.superSole;

    const rightLegRig = buildLeg(1);
    this.rightLegPivot = rightLegRig.hipPivot;
    this.rightKneePivot = rightLegRig.kneePivot;
    this.rightSuperSole = rightLegRig.superSole;

    // --- Customizable Hoverboard Deck ---
    this.hoverboardGroup = new THREE.Group();
    this.hoverboardGroup.visible = false;

    const boardDeck = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.30, 0.96, 6, 14),
      this.mats.boardDeck
    );
    boardDeck.rotation.x = Math.PI / 2;
    boardDeck.scale.set(1.12, 1, 0.18);
    boardDeck.position.y = 0.09;
    boardDeck.castShadow = true;

    const boardTrim = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.34, 0.88, 6, 14),
      this.mats.boardTrim
    );
    boardTrim.rotation.x = Math.PI / 2;
    boardTrim.scale.set(1.15, 1, 0.10);
    boardTrim.position.y = 0.085;

    const boardStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.11, 1.05),
      this.mats.boardAccent
    );
    boardStripe.position.y = 0.095;

    this.boardRocketGroup = new THREE.Group();
    const thrusterGeo = new THREE.CylinderGeometry(0.08, 0.11, 0.34, 10);
    thrusterGeo.rotateX(Math.PI / 2);
    const thrL = new THREE.Mesh(thrusterGeo, this.mats.boardAccent);
    thrL.position.set(-0.22, 0.12, 0.72);
    const thrR = new THREE.Mesh(thrusterGeo, this.mats.boardAccent);
    thrR.position.set(0.22, 0.12, 0.72);
    this.boardRocketGroup.add(thrL, thrR);

    this.boardWingGroup = new THREE.Group();
    const wingGeo = new THREE.BoxGeometry(0.22, 0.05, 0.42);
    const wingL = new THREE.Mesh(wingGeo, this.mats.boardTrim);
    wingL.position.set(-0.42, 0.09, 0.35);
    wingL.rotation.y = 0.3;
    const wingR = new THREE.Mesh(wingGeo, this.mats.boardTrim);
    wingR.position.set(0.42, 0.09, 0.35);
    wingR.rotation.y = -0.3;
    this.boardWingGroup.add(wingL, wingR);

    const boardUnderGlowGeo = new THREE.CircleGeometry(0.74, 24);
    boardUnderGlowGeo.rotateX(-Math.PI / 2);
    this.hoverGlowDisc = new THREE.Mesh(boardUnderGlowGeo, this.mats.hoverGlow);
    this.hoverGlowDisc.scale.set(0.88, 1, 1.58);
    this.hoverGlowDisc.position.set(0, 0.015, 0);

    this.hoverboardGroup.add(
      boardDeck,
      boardTrim,
      boardStripe,
      this.boardRocketGroup,
      this.boardWingGroup,
      this.hoverGlowDisc
    );
    this.visual.add(this.hoverboardGroup);

    // Real U-Shaped Horseshoe Magnet aura floating above player
    this.magnetVisual = new THREE.Group();
    this.magnetVisual.position.set(0, 2.08, 0);
    this.magnetVisual.visible = false;
    const matMagRed = new THREE.MeshStandardMaterial({
      color: 0xef233c,
      emissive: 0x9b1224,
      emissiveIntensity: 0.35,
      roughness: 0.3,
    });
    const matMagWhite = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 });
    const matMagTip = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      metalness: 0.85,
      roughness: 0.16,
    });
    const magArch = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.052, 10, 18, Math.PI), matMagRed);
    magArch.rotation.z = Math.PI;
    magArch.position.y = -0.02;
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.12, 10), matMagRed);
    legL.position.set(-0.15, 0.04, 0);
    const legR = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.12, 10), matMagRed);
    legR.position.set(0.15, 0.04, 0);
    const colL = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.03, 10), matMagWhite);
    colL.position.set(-0.15, 0.11, 0);
    const colR = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.03, 10), matMagWhite);
    colR.position.set(0.15, 0.11, 0);
    const tipL = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.054, 0.09, 10), matMagTip);
    tipL.position.set(-0.15, 0.17, 0);
    const tipR = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.054, 0.09, 10), matMagTip);
    tipR.position.set(0.15, 0.17, 0);
    this.magnetVisual.add(magArch, legL, legR, colL, colR, tipL, tipR);
    this.root.add(this.magnetVisual);

    // Soft dynamic drop shadow projected onto ground or train roof below
    const blobGeo = new THREE.CircleGeometry(0.62, 20);
    blobGeo.rotateX(-Math.PI / 2);
    const shadowTex = createSoftShadowTexture();
    const blobMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      color: shadowTex ? 0xffffff : 0x090d16,
      transparent: true,
      opacity: shadowTex ? 0.85 : 0.38,
      depthWrite: false,
    });
    this.shadowBlob = new THREE.Mesh(blobGeo, blobMat);
    this.shadowBlob.position.y = 0.025;
    this.root.add(this.shadowBlob);
  }

  setCharacterAppearance(charCfg) {
    if (!charCfg) return;
    this.idleStyle = charCfg.idleStyle || 'hero';
    this.mats.jacket.color.set(charCfg.jacketColor);
    this.mats.jacket.emissive.set(charCfg.jacketColor).multiplyScalar(0.18);
    this.mats.trim.color.set(charCfg.trimColor);
    this.mats.pants.color.set(charCfg.pantsColor);
    this.mats.skin.color.set(charCfg.skinColor);
    this.mats.hair.color.set(charCfg.hairColor);
    this.mats.hat.color.set(charCfg.hatColor);
    this.mats.hatAccent.color.set(charCfg.hatAccent);
    this.mats.shoe.color.set(charCfg.shoeColor);
    this.mats.shoeAccent.color.set(charCfg.shoeAccent);

    for (const [style, grp] of Object.entries(this.headgear)) {
      grp.visible = style === charCfg.hatStyle;
    }
  }

  setBoardAppearance(boardCfg) {
    if (!boardCfg) return;
    this.mats.boardDeck.color.set(boardCfg.deckColor);
    this.mats.boardTrim.color.set(boardCfg.trimColor);
    this.mats.boardTrim.emissive.set(boardCfg.trailColor);
    this.mats.boardAccent.color.set(boardCfg.accentColor);
    this.mats.hoverGlow?.color.set(boardCfg.trailColor);

    this.boardRocketGroup.visible = boardCfg.shape === 'rocket' || boardCfg.shape === 'flame';
    this.boardWingGroup.visible = boardCfg.shape === 'wing' || boardCfg.shape === 'twin';
    const scaleX = boardCfg.shape === 'cruiser' ? 1.18 : 1.0;
    this.hoverboardGroup.scale.set(scaleX, 1, 1);
  }

  setReducedMotion(enabled) {
    this.animManager?.setReducedMotion(enabled);
  }

  triggerVictory(duration = 2.6) {
    this.animManager?.triggerVictory(duration);
  }

  triggerTrick(kind = 'kickflip') {
    this.animManager?.triggerHoverboardTrick(kind);
  }

  triggerReaction(kind, duration = 0.45, dir = 1) {
    this.animManager?.triggerReaction(kind, duration, dir);
  }

  /**
   * Expressive hero stance on the Home Lobby screen (3/4 toward camera with natural knees/elbows).
   */
  poseLobby(bobTime) {
    this.visual.visible = true;
    this.hoverboardGroup.visible = false;
    this.hoverboardGroup.rotation.set(0, 0, 0);
    this.jetpackGroup.visible = false;
    this.backpackMesh.visible = true;
    this.leftSuperSole.visible = false;
    this.rightSuperSole.visible = false;
    this.magnetVisual.visible = false;

    const motionScale = this.animManager?.reducedMotion ? 0.25 : 1.0;
    if (this.animManager && this.animManager.victoryTimer > 0) {
      this.animManager.step(0.016, { victory: true });
      const p = this.animManager.pose;
      this.rollPivot.position.set(0, p.rollPivotY, 0);
      this.rollPivot.rotation.set(0, 0, 0);
      this.bodyRig.rotation.y = p.bodyYaw;
      this.visual.scale.set(1, 1, 1);
      this.visual.position.set(0, p.yOffset, 0);
      this.visual.rotation.set(0, Math.PI - 0.34, 0);
      this.torsoGroup.rotation.set(p.torsoX, p.torsoY, p.torsoZ);
      this.headGroup.rotation.set(p.headX, p.headY, 0);
      this.leftLegPivot.rotation.set(p.leftLegX, 0, -0.06);
      this.leftKneePivot.rotation.set(p.leftKneeX, 0, 0);
      this.rightLegPivot.rotation.set(p.rightLegX, 0, 0.06);
      this.rightKneePivot.rotation.set(p.rightKneeX, 0, 0);
      this.leftArmPivot.rotation.set(p.leftArmX, 0, p.leftArmZ);
      this.leftElbowPivot.rotation.set(p.leftElbowX, 0, 0);
      this.rightArmPivot.rotation.set(p.rightArmX, 0, p.rightArmZ);
      this.rightElbowPivot.rotation.set(p.rightElbowX, 0, 0);
      return;
    }

    const breathe = Math.sin(bobTime * 2.3) * motionScale;
    const sway = Math.sin(bobTime * 0.9) * motionScale;
    const trainGlance = Math.sin(bobTime * 0.55) * 0.14 * motionScale;
    this.rollPivot.position.set(0, 0.56, 0);
    this.rollPivot.rotation.set(0, 0, 0);
    this.bodyRig.rotation.set(0, 0, 0);
    this.visual.scale.set(1, 1, 1);
    this.visual.position.set(sway * 0.022, Math.abs(breathe) * 0.024, 0);
    this.visual.rotation.set(0, Math.PI - 0.34 + sway * 0.08, sway * 0.018);

    // Expressive hero stance: breathing torso + glance toward passing express trains
    this.torsoGroup.rotation.set(-0.04 + breathe * 0.025, -0.14 + sway * 0.04, sway * 0.02);
    this.headGroup.rotation.set(0.03 + breathe * 0.015, 0.2 + trainGlance, Math.sin(bobTime * 1.15) * 0.045);

    // Balanced athletic stance with subtle knee bounce and foot tap
    const tap = Math.max(0, Math.sin(bobTime * 3.1)) * 0.08;
    this.leftLegPivot.rotation.set(0.18 + tap * 0.4, 0.09, -0.07);
    this.leftKneePivot.rotation.set(-0.32 - tap * 0.6, 0, 0);
    this.rightLegPivot.rotation.set(-0.14, -0.09, 0.07);
    this.rightKneePivot.rotation.set(-0.18, 0, 0);

    // Natural bent elbows (+ bends forearm forward)
    this.leftArmPivot.rotation.set(-0.16 - sway * 0.04, 0, -0.24);
    this.leftElbowPivot.rotation.set(0.68, 0, 0);
    this.rightArmPivot.rotation.set(0.34 + breathe * 0.07, 0, 0.26);
    this.rightElbowPivot.rotation.set(0.95, 0, 0);

    // Outfit-specific idle personalities on Lobby & Showcase
    if (this.idleStyle === 'groove') {
      const groove = Math.sin(bobTime * 4.2);
      this.torsoGroup.rotation.set(-0.04, groove * 0.16, groove * 0.05);
      this.headGroup.rotation.set(0.06 + Math.abs(groove) * 0.08, 0.18 - groove * 0.12, 0);
      this.leftArmPivot.rotation.set(0.3 + groove * 0.22, 0, -0.35);
      this.leftElbowPivot.rotation.set(1.1, 0, 0);
      this.rightArmPivot.rotation.set(0.45 - groove * 0.22, 0, 0.35);
      this.rightElbowPivot.rotation.set(1.1, 0, 0);
    } else if (this.idleStyle === 'cool') {
      this.torsoGroup.rotation.set(-0.06, -0.22, 0.04);
      this.headGroup.rotation.set(0.04, 0.26 + trainGlance * 0.5, -0.05);
      this.leftArmPivot.rotation.set(0.38, 0.32, -0.14);
      this.leftElbowPivot.rotation.set(1.35, 0, 0);
      this.rightArmPivot.rotation.set(0.38, -0.32, 0.14);
      this.rightElbowPivot.rotation.set(1.35, 0, 0);
    } else if (this.idleStyle === 'royal') {
      this.torsoGroup.rotation.set(0.04, -0.12, 0);
      this.headGroup.rotation.set(-0.04, 0.15 + trainGlance * 0.4, 0);
      this.leftArmPivot.rotation.set(-0.22, 0, -0.45);
      this.leftElbowPivot.rotation.set(0.45, 0, 0);
      this.rightArmPivot.rotation.set(0.65 + breathe * 0.08, 0, 0.38);
      this.rightElbowPivot.rotation.set(0.85, 0, 0);
    }

    this.shadowBlob.position.y = 0.025;
    this.shadowBlob.scale.set(1.05, 1.05, 1);
    this.shadowBlob.material.opacity = 0.34;
  }

  /**
   * Poses the character + board for the 3D Garage/Showcase stage.
   */
  poseShowcase(showBoard, yaw, bobTime) {
    this.visual.visible = true;
    this.hoverboardGroup.visible = showBoard;
    this.jetpackGroup.visible = false;
    this.backpackMesh.visible = true;
    this.leftSuperSole.visible = false;
    this.rightSuperSole.visible = false;
    this.magnetVisual.visible = false;

    const breathe = Math.sin(bobTime * 2.4);
    this.rollPivot.position.set(0, 0.56, 0);
    this.rollPivot.rotation.set(0, 0, 0);
    this.bodyRig.rotation.set(0, 0, 0);
    this.visual.scale.set(1, 1, 1);
    this.visual.position.set(
      0,
      showBoard ? 0.16 + Math.sin(bobTime * 2.8) * 0.065 : Math.abs(breathe) * 0.018,
      0
    );
    this.visual.rotation.set(
      showBoard ? Math.cos(bobTime * 1.7) * 0.045 : 0,
      yaw,
      showBoard ? Math.sin(bobTime * 1.9) * 0.06 : 0
    );
    if (showBoard && this.mats.hoverGlow) {
      this.mats.hoverGlow.opacity = 0.42 + Math.sin(bobTime * 3.8) * 0.16;
    }

    if (showBoard) {
      // Sideways surf stance on board with properly bent knees (-) and forward-bent elbows (+)
      this.bodyRig.rotation.y = 0.45;
      this.torsoGroup.rotation.set(-0.08 + breathe * 0.02, 0.12, 0);
      this.headGroup.rotation.set(0.03, -0.45, 0);
      this.leftLegPivot.rotation.set(0.24, 0, -0.08);
      this.leftKneePivot.rotation.set(-0.46, 0, 0);
      this.rightLegPivot.rotation.set(-0.22, 0, 0.08);
      this.rightKneePivot.rotation.set(-0.36, 0, 0);
      this.leftArmPivot.rotation.set(-0.12, 0, -0.68);
      this.leftElbowPivot.rotation.set(0.55, 0, 0);
      this.rightArmPivot.rotation.set(0.14, 0, 0.68);
      this.rightElbowPivot.rotation.set(0.55, 0, 0);
    } else {
      const idle = Math.sin(bobTime * 2.4) * 0.08;
      if (this.idleStyle === 'groove') {
        const g = Math.sin(bobTime * 4.2);
        this.torsoGroup.rotation.set(-0.05, g * 0.18, g * 0.05);
        this.headGroup.rotation.set(0.05 + Math.abs(g) * 0.07, -g * 0.12, 0);
        this.leftArmPivot.rotation.set(0.35 + g * 0.25, 0, -0.34);
        this.leftElbowPivot.rotation.set(1.05, 0, 0);
        this.rightArmPivot.rotation.set(0.45 - g * 0.25, 0, 0.34);
        this.rightElbowPivot.rotation.set(1.05, 0, 0);
      } else if (this.idleStyle === 'cool') {
        this.torsoGroup.rotation.set(-0.05, -0.22, 0.04);
        this.headGroup.rotation.set(0.04, 0.24, 0);
        this.leftArmPivot.rotation.set(0.36, 0.28, -0.14);
        this.leftElbowPivot.rotation.set(1.32, 0, 0);
        this.rightArmPivot.rotation.set(0.36, -0.28, 0.14);
        this.rightElbowPivot.rotation.set(1.32, 0, 0);
      } else if (this.idleStyle === 'royal') {
        this.torsoGroup.rotation.set(0.04, -0.10, 0);
        this.headGroup.rotation.set(-0.04, 0.14, 0);
        this.leftArmPivot.rotation.set(-0.18, 0, -0.38);
        this.leftElbowPivot.rotation.set(0.55, 0, 0);
        this.rightArmPivot.rotation.set(0.62 + breathe * 0.08, 0, 0.36);
        this.rightElbowPivot.rotation.set(0.85, 0, 0);
      } else {
        this.torsoGroup.rotation.set(-0.04 + breathe * 0.02, -0.10, 0);
        this.headGroup.rotation.set(0.02, 0.12, 0);
        this.leftArmPivot.rotation.set(idle - 0.12, 0, -0.20);
        this.leftElbowPivot.rotation.set(0.58, 0, 0);
        this.rightArmPivot.rotation.set(-idle + 0.25, 0, 0.22);
        this.rightElbowPivot.rotation.set(0.75, 0, 0);
      }
      this.leftLegPivot.rotation.set(idle + 0.12, 0, -0.05);
      this.leftKneePivot.rotation.set(-0.26, 0, 0);
      this.rightLegPivot.rotation.set(-idle - 0.10, 0, 0.05);
      this.rightKneePivot.rotation.set(-0.18, 0, 0);
    }
    this.shadowBlob.position.y = 0.025;
    const shScale = showBoard ? 1.15 : 1.05;
    this.shadowBlob.scale.set(shScale, shScale, 1);
    this.shadowBlob.material.opacity = showBoard ? 0.42 : 0.34;
  }

  /**
   * Dramatic slow-mo stumble-fall animation during the Crash-to-GameOver transition.
   */
  poseCrashing(progress) {
    this.hiddenByCamera = false;
    this.visual.visible = true;
    this.hoverboardGroup.visible = false;
    this.jetpackGroup.visible = false;
    this.magnetVisual.visible = false;

    const p = THREE.MathUtils.clamp(progress, 0, 1);
    const ease = 1 - Math.pow(1 - p, 2);
    this.rollPivot.position.set(0, 0.56 - ease * 0.24, 0);
    this.rollPivot.rotation.set(ease * 0.92, ease * 0.32, Math.sin(p * 18) * 0.14);
    this.bodyRig.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0.35 * ease, 0, 0);
    this.headGroup.rotation.set(-0.35 * ease, 0.25 * ease, 0);
    this.leftArmPivot.rotation.set(1.65 * ease, 0, -0.65);
    this.leftElbowPivot.rotation.set(0.45, 0, 0);
    this.rightArmPivot.rotation.set(1.55 * ease, 0, 0.65);
    this.rightElbowPivot.rotation.set(0.45, 0, 0);
    this.leftLegPivot.rotation.set(-0.45 * ease, 0, 0);
    this.rightLegPivot.rotation.set(0.25 * ease, 0, 0);
  }

  /**
   * Resets player for a fresh run, optionally starting from the Lobby 3/4 facing angle
   * so the character smoothly spins forward into the sprint!
   */
  reset(withIntroTurn = false) {
    this.lane = 0;
    this.previousLane = 0;
    this.x = 0;
    this.laneStartX = 0;
    this.laneTargetX = 0;
    this.laneElapsed = LANE_SWITCH_DURATION;
    this.currentSwitchDuration = LANE_SWITCH_DURATION;

    this.y = 0;
    this.velocityY = 0;
    this.isGrounded = true;
    this.supportY = 0;
    this.midAirJumpsUsed = 0;

    this.rollTimer = 0;
    this.pendingRoll = false;
    this.isSlamming = false;
    this.stayLowActive = false;
    this.squashY = 1;
    this.squashXZ = 1;
    this.bodyRig.scale.set(1, 1, 1);
    this.jumpBufferTimer = 0;
    this.coyoteTimer = 0;
    this.rollBufferTimer = 0;
    this.queuedLaneDir = 0;
    this.laneBufferTimer = 0;
    this.timeSinceLaneSwitch = 99;
    this.fastZapPreferred = false;

    this.runCycle = 0;
    this.dustTimer = 0;
    this.stumbleWobble = 0;
    this.jetpackBlend = 0;
    this.startTurnTimer = withIntroTurn ? 0.45 : 0;
    this.hiddenByCamera = false;
    this.animManager?.reset();
    this.hoverboardGroup.rotation.set(0, 0, 0);

    this.root.position.set(0, 0, 0);
    this.visual.visible = true;
    this.visual.position.set(0, 0, 0);
    this.visual.rotation.set(0, withIntroTurn ? Math.PI - 0.48 : 0, 0);
    this.visual.scale.set(1, 1, 1);
    this.rollPivot.position.set(0, 0.56, 0);
    this.rollPivot.rotation.set(0, 0, 0);
    this.bodyRig.rotation.set(0, 0, 0);
    this.headGroup.rotation.set(0, 0, 0);
  }

  changeLane(delta, fastZap = false) {
    this.fastZapPreferred = fastZap;
    const isMidShift = this.laneElapsed < this.currentSwitchDuration * 0.72;
    const activeDir = this.lane - this.previousLane;
    if (isMidShift && delta === activeDir) {
      this.queuedLaneDir = delta;
      this.laneBufferTimer = 0.18;
      return false;
    }

    const nextLane = Math.max(-1, Math.min(1, this.lane + delta));
    if (nextLane === this.lane) {
      // Queue in case player is sliding/transitioning
      if (isMidShift) {
        this.queuedLaneDir = delta;
        this.laneBufferTimer = 0.18;
      }
      return false;
    }
    this.previousLane = this.lane;
    this.lane = nextLane;
    this.laneStartX = this.x;
    this.laneTargetX = this.lane * LANE_WIDTH;
    this.currentSwitchDuration = fastZap ? 0.048 : LANE_SWITCH_DURATION;
    this.laneElapsed = 0;
    this.timeSinceLaneSwitch = 0;
    return true;
  }

  bounceBackToPreviousLane() {
    this.queuedLaneDir = 0;
    this.laneBufferTimer = 0;
    if (this.previousLane !== this.lane) {
      this.lane = this.previousLane;
      this.laneStartX = this.x;
      this.laneTargetX = this.lane * LANE_WIDTH;
      this.currentSwitchDuration = LANE_SWITCH_DURATION;
      this.laneElapsed = 0;
    }
    this.stumbleWobble = 0.5;
  }

  requestJump() {
    this.jumpBufferTimer = 0.16;
  }

  requestRollOrSlam(isJetpackActive) {
    if (isJetpackActive) {
      this.rollBufferTimer = 0.16;
      return 'none';
    }
    if (this.rollTimer > 0.18) {
      this.rollBufferTimer = 0.16;
      return 'none';
    }
    if (this.isGrounded || this.y <= this.supportY + 0.08) {
      this._startRoll();
      return 'roll';
    }
    this.velocityY = Math.min(this.velocityY, FAST_FALL_VELOCITY);
    this.isSlamming = true;
    this.pendingRoll = true;
    return 'slam';
  }

  _startRoll() {
    this.rollTimer = 0.62;
    this.pendingRoll = false;
    this.isSlamming = false;
    this.squashY = 0.84;
    this.squashXZ = 1.1;
  }

  isRolling() {
    return this.rollTimer > 0 || this.stayLowActive;
  }

  update(dt, speed, supportY, powerState, callbacks = {}) {
    this.supportY = supportY;
    this.stayLowActive = Boolean(powerState.stayLow && powerState.hoverboard && this.isGrounded);
    this.timeSinceLaneSwitch += dt;

    if (this.laneBufferTimer > 0) {
      this.laneBufferTimer = Math.max(0, this.laneBufferTimer - dt);
      if (this.laneElapsed >= this.currentSwitchDuration && this.queuedLaneDir !== 0) {
        const dir = this.queuedLaneDir;
        this.queuedLaneDir = 0;
        this.laneBufferTimer = 0;
        if (this.changeLane(dir, this.fastZapPreferred)) {
          callbacks.onBufferedLane?.();
        }
      }
    } else {
      this.queuedLaneDir = 0;
    }

    if (this.laneElapsed < this.currentSwitchDuration) {
      this.laneElapsed = Math.min(this.currentSwitchDuration, this.laneElapsed + dt);
      const t = this.laneElapsed / this.currentSwitchDuration;
      const eased = 1 - Math.pow(1 - t, 3);
      this.x = this.laneStartX + (this.laneTargetX - this.laneStartX) * eased;
    } else {
      this.x = this.laneTargetX;
    }

    if (powerState.jetpack) {
      this.jetpackBlend = Math.min(1, this.jetpackBlend + dt * 5);
      this.y += (JETPACK_CRUISE_Y - this.y) * Math.min(1, dt * 6.5);
      this.velocityY = 0;
      this.isGrounded = false;
      this.midAirJumpsUsed = 0;
      this.rollTimer = 0;
      this.pendingRoll = false;
      this.isSlamming = false;
      this.jumpBufferTimer = 0;
    } else {
      this.jetpackBlend = Math.max(0, this.jetpackBlend - dt * 5);

      if (this.isGrounded) {
        this.coyoteTimer = 0.08;
        this.midAirJumpsUsed = 0;
      } else {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
      }

      if (this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
        const canDoubleJump =
          !this.isGrounded &&
          this.coyoteTimer <= 0 &&
          powerState.doubleJump &&
          this.midAirJumpsUsed < 1;
        if (this.coyoteTimer > 0 || canDoubleJump) {
          if (canDoubleJump) this.midAirJumpsUsed += 1;
          const isSuper = powerState.sneakers;
          this.velocityY = isSuper ? SUPER_JUMP_VELOCITY : JUMP_VELOCITY;
          this.isGrounded = false;
          this.coyoteTimer = 0;
          this.jumpBufferTimer = 0;
          this.rollTimer = 0;
          this.pendingRoll = false;
          this.isSlamming = false;
          this.squashY = isSuper ? 1.24 : 1.18;
          this.squashXZ = isSuper ? 0.84 : 0.88;
          callbacks.onJump?.(isSuper);
        }
      }

      const grav =
        powerState.smoothDrift && powerState.hoverboard && this.velocityY < 0 && !this.isSlamming
          ? GRAVITY * 0.42
          : GRAVITY;
      this.velocityY += grav * dt;
      this.y += this.velocityY * dt;

      if (this.y <= supportY) {
        this.y = supportY;
        this.velocityY = 0;
        if (!this.isGrounded) {
          this.isGrounded = true;
          this.midAirJumpsUsed = 0;
          const landSquash = this.isSlamming ? 0.72 : 0.82;
          this.squashY = landSquash;
          this.squashXZ = 1 + (1 - landSquash) * 0.65;
          if (this.pendingRoll) {
            this._startRoll();
            callbacks.onLandRoll?.();
          }
        }
      } else if (this.y > supportY + 0.08) {
        this.isGrounded = false;
      }
    }

    this.squashY = damp(this.squashY, 1, 14, dt);
    this.squashXZ = damp(this.squashXZ, 1, 14, dt);
    this.bodyRig.scale.set(this.squashXZ, this.squashY, this.squashXZ);

    if (this.rollTimer > 0) this.rollTimer = Math.max(0, this.rollTimer - dt);
    if (this.rollBufferTimer > 0) {
      this.rollBufferTimer = Math.max(0, this.rollBufferTimer - dt);
      if (!powerState.jetpack && this.rollTimer === 0 && (this.isGrounded || this.y <= supportY + 0.08)) {
        this._startRoll();
        this.rollBufferTimer = 0;
        callbacks.onBufferedRoll?.();
      }
    }
    if (this.stumbleWobble > 0) this.stumbleWobble = Math.max(0, this.stumbleWobble - dt);
    if (this.startTurnTimer > 0) this.startTurnTimer = Math.max(0, this.startTurnTimer - dt);

    // Running dust puff & Rail Grind sparks cadence
    if (powerState.isGrinding && !powerState.jetpack && this.rollTimer === 0) {
      this.grindSparkTimer -= dt;
      if (this.grindSparkTimer <= 0) {
        this.grindSparkTimer = 0.055;
        callbacks.onGrindStep?.(this.x, this.y);
      }
    } else if (this.isGrounded && !powerState.jetpack && !powerState.hoverboard && this.rollTimer === 0) {
      this.dustTimer -= dt;
      if (this.dustTimer <= 0) {
        this.dustTimer = 0.16;
        callbacks.onDustStep?.(this.x, this.y);
      }
    }

    this.root.position.set(this.x, 0, 0);
    const shadowY = powerState.shadowSupportY ?? supportY;
    this.shadowBlob.position.y = shadowY + 0.025;
    const airGap = Math.max(0, this.y - shadowY);
    const shadowScale = Math.max(0.32, 1 - airGap * 0.14);
    this.shadowBlob.scale.set(shadowScale, shadowScale, 1);
    const baseShadowOpacity = this.shadowBlob.material.map ? 0.88 : 0.42;
    this.shadowBlob.material.opacity = Math.max(0.14, baseShadowOpacity - airGap * 0.11);

    this._animateCharacter(dt, speed, powerState, callbacks);
  }

  _animateCharacter(dt, speed, powerState, callbacks = {}) {
    if (this.hiddenByCamera) {
      this.visual.visible = false;
    } else if (powerState.invincible) {
      this.visual.visible = Math.floor(performance.now() / 70) % 2 === 0;
    } else {
      this.visual.visible = true;
    }

    this.hoverboardGroup.visible = powerState.hoverboard && !powerState.jetpack;
    this.jetpackGroup.visible = powerState.jetpack;
    this.backpackMesh.visible = !powerState.jetpack;
    this.leftSuperSole.visible = powerState.sneakers;
    this.rightSuperSole.visible = powerState.sneakers;
    this.magnetVisual.visible = powerState.magnet;

    if (powerState.magnet) {
      this.magnetVisual.position.y =
        this.y + (this.isRolling() ? 1.1 : 2.1) + Math.sin(performance.now() * 0.008) * 0.08;
      this.magnetVisual.rotation.y += dt * 3.5;
    }

    if (powerState.jetpack) {
      const flicker = 0.85 + Math.sin(performance.now() * 0.04) * 0.25;
      this.leftFlame.scale.set(1, flicker, 1);
      this.rightFlame.scale.set(1, flicker, 1);
    }

    const laneVelocity = this.laneTargetX - this.x;
    const targetTilt = THREE.MathUtils.clamp(-laneVelocity * 0.175, -0.34, 0.34);
    const wobble = this.stumbleWobble > 0 ? Math.sin(this.stumbleWobble * 32) * 0.28 : 0;

    // Smooth turn from lobby 3/4 stance to forward sprint during run start
    const introYaw =
      this.startTurnTimer > 0
        ? (Math.PI - 0.48) * Math.pow(this.startTurnTimer / 0.45, 2)
        : 0;

    // 1. Gymnastic forward tuck roll around center of mass (rollPivot)
    if (this.rollTimer > 0) {
      const rollProgress = 1 - this.rollTimer / 0.62;
      this.visual.scale.set(1, 1, 1);
      this.visual.position.y = this.y;
      this.visual.rotation.set(0, introYaw, targetTilt + wobble);

      this.bodyRig.rotation.y = 0;
      this.rollPivot.position.y = 0.39;
      this.rollPivot.rotation.x = -Math.PI * 2 * rollProgress;

      this.torsoGroup.rotation.set(-0.78, 0, 0);
      this.headGroup.rotation.set(-0.25, 0, 0);
      this.leftLegPivot.rotation.set(1.25, 0, 0);
      this.leftKneePivot.rotation.set(-1.95, 0, 0);
      this.rightLegPivot.rotation.set(1.15, 0, 0);
      this.rightKneePivot.rotation.set(-1.95, 0, 0);
      this.leftArmPivot.rotation.set(1.05, 0, -0.15);
      this.leftElbowPivot.rotation.set(1.55, 0, 0);
      this.rightArmPivot.rotation.set(1.05, 0, 0.15);
      this.rightElbowPivot.rotation.set(1.55, 0, 0);
      return;
    }

    this.rollPivot.position.y = damp(this.rollPivot.position.y, 0.56, 22, dt);
    this.rollPivot.rotation.x = 0;
    this.visual.scale.set(1, 1, 1);

    // 2. Stay-Low Hoverboard crouch
    if (this.stayLowActive) {
      this.visual.position.y = this.y + 0.08;
      this.visual.rotation.set(0, introYaw, targetTilt * 1.4 + wobble);
      this.bodyRig.rotation.y = damp(this.bodyRig.rotation.y, 0.45, 18, dt);

      this.torsoGroup.rotation.set(-0.62, 0, 0);
      this.headGroup.rotation.set(0.35, -0.42, 0);
      this.leftLegPivot.rotation.set(0.75, 0, -0.06);
      this.leftKneePivot.rotation.set(-1.45, 0, 0);
      this.rightLegPivot.rotation.set(0.45, 0, 0.06);
      this.rightKneePivot.rotation.set(-1.15, 0, 0);
      this.leftArmPivot.rotation.set(0.45, 0, -0.42);
      this.leftElbowPivot.rotation.set(0.85, 0, 0);
      this.rightArmPivot.rotation.set(0.45, 0, 0.42);
      this.rightElbowPivot.rotation.set(0.85, 0, 0);
      return;
    }

    // 3. Jetpack Superman Flight
    if (powerState.jetpack) {
      this.visual.position.y = this.y;
      this.visual.rotation.set(-0.42, introYaw, targetTilt * 1.3);
      this.bodyRig.rotation.y = damp(this.bodyRig.rotation.y, 0, 18, dt);

      this.torsoGroup.rotation.set(-0.22, 0, 0);
      this.headGroup.rotation.set(0.34, 0, 0);
      this.leftLegPivot.rotation.set(-0.12, 0, 0);
      this.leftKneePivot.rotation.set(-0.28, 0, 0);
      this.rightLegPivot.rotation.set(-0.26, 0, 0);
      this.rightKneePivot.rotation.set(-0.48, 0, 0);
      this.leftArmPivot.rotation.set(2.35, 0, -0.18);
      this.leftElbowPivot.rotation.set(0.22, 0, 0);
      this.rightArmPivot.rotation.set(2.35, 0, 0.18);
      this.rightElbowPivot.rotation.set(0.22, 0, 0);
      return;
    }

    // 4. Hoverboard Surf & Trick Stances
    if (powerState.hoverboard) {
      if (this.animManager && this.animManager.trickTimer > 0) {
        this.animManager.step(dt, { hoverboard: true, velocityY: this.velocityY });
        const p = this.animManager.pose;
        this.hoverboardGroup.rotation.set(0, p.boardSpinY, p.boardSpinZ);
        this.visual.position.y = this.y + 0.14 + p.yOffset;
        this.visual.rotation.set(0, introYaw, targetTilt * 1.4 + wobble);
        this.bodyRig.rotation.y = damp(this.bodyRig.rotation.y, 0.48, 18, dt);
        this.torsoGroup.rotation.set(p.torsoX, p.torsoY, 0);
        this.headGroup.rotation.set(p.headX, p.headY, 0);
        this.leftLegPivot.rotation.set(p.leftLegX, 0, -0.06);
        this.leftKneePivot.rotation.set(p.leftKneeX, 0, 0);
        this.rightLegPivot.rotation.set(p.rightLegX, 0, 0.06);
        this.rightKneePivot.rotation.set(p.rightKneeX, 0, 0);
        this.leftArmPivot.rotation.set(p.leftArmX, 0, p.leftArmZ);
        this.leftElbowPivot.rotation.set(p.leftElbowX, 0, 0);
        this.rightArmPivot.rotation.set(p.rightArmX, 0, p.rightArmZ);
        this.rightElbowPivot.rotation.set(p.rightElbowX, 0, 0);
        return;
      }

      this.hoverboardGroup.rotation.set(
        0,
        damp(this.hoverboardGroup.rotation.y, 0, 18, dt),
        damp(this.hoverboardGroup.rotation.z, 0, 18, dt)
      );
      this.visual.position.y = this.y + 0.14 + Math.sin(performance.now() * 0.01) * 0.03;
      this.visual.rotation.set(0, introYaw, targetTilt * 1.4 + wobble);
      this.bodyRig.rotation.y = damp(this.bodyRig.rotation.y, 0.48, 18, dt);

      this.torsoGroup.rotation.set(-0.10, 0.12, 0);
      this.headGroup.rotation.set(0.06, -0.48, 0);
      this.leftLegPivot.rotation.set(0.26, 0, -0.06);
      this.leftKneePivot.rotation.set(-0.48, 0, 0);
      this.rightLegPivot.rotation.set(-0.24, 0, 0.06);
      this.rightKneePivot.rotation.set(-0.38, 0, 0);
      this.leftArmPivot.rotation.set(-0.10, 0, -0.72);
      this.leftElbowPivot.rotation.set(0.45, 0, 0);
      this.rightArmPivot.rotation.set(0.10, 0, 0.72);
      this.rightElbowPivot.rotation.set(0.45, 0, 0);
      return;
    }
    this.hoverboardGroup.rotation.set(0, 0, 0);

    // 4.5. Elevated Rail Grind Surf Balance Stance
    if (powerState.isGrinding && !powerState.hoverboard) {
      this.visual.position.y = this.y + 0.04;
      this.visual.rotation.set(0, introYaw, targetTilt * 1.5 + wobble);
      this.bodyRig.rotation.y = damp(this.bodyRig.rotation.y, 0.72, 20, dt);

      this.torsoGroup.rotation.set(-0.18, -0.2, 0.08);
      this.headGroup.rotation.set(0.08, -0.68, 0);
      this.leftLegPivot.rotation.set(0.32, 0, -0.08);
      this.leftKneePivot.rotation.set(-0.56, 0, 0);
      this.rightLegPivot.rotation.set(-0.28, 0, 0.08);
      this.rightKneePivot.rotation.set(-0.46, 0, 0);
      this.leftArmPivot.rotation.set(-0.08, 0, -1.05);
      this.leftElbowPivot.rotation.set(0.32, 0, 0);
      this.rightArmPivot.rotation.set(0.08, 0, 1.05);
      this.rightElbowPivot.rotation.set(0.32, 0, 0);
      return;
    }

    this.bodyRig.rotation.y = damp(this.bodyRig.rotation.y, 0, 18, dt);
    this.visual.rotation.set(0, introYaw, targetTilt + wobble);

    // 5. Airborne Jump & Falling Pose
    if (!this.isGrounded) {
      this.visual.position.y = this.y;
      if (this.velocityY < -3.2 && this.animManager) {
        this.animManager.step(dt, {
          isGrounded: false,
          velocityY: this.velocityY,
          runTime: powerState.runTime || 0,
        });
        const p = this.animManager.pose;
        this.torsoGroup.rotation.set(p.torsoX, p.torsoY, 0);
        this.headGroup.rotation.set(p.headX, 0, 0);
        this.leftLegPivot.rotation.set(p.leftLegX, 0, 0);
        this.leftKneePivot.rotation.set(p.leftKneeX, 0, 0);
        this.rightLegPivot.rotation.set(p.rightLegX, 0, 0);
        this.rightKneePivot.rotation.set(p.rightKneeX, 0, 0);
        this.leftArmPivot.rotation.set(p.leftArmX, 0, p.leftArmZ);
        this.leftElbowPivot.rotation.set(p.leftElbowX, 0, 0);
        this.rightArmPivot.rotation.set(p.rightArmX, 0, p.rightArmZ);
        this.rightElbowPivot.rotation.set(p.rightElbowX, 0, 0);
        return;
      }

      const rising = this.velocityY > 0;
      const targetTorsoX = rising ? -0.16 : -0.26;
      this.torsoGroup.rotation.set(damp(this.torsoGroup.rotation.x, targetTorsoX, 16, dt), 0, 0);
      this.headGroup.rotation.set(rising ? 0.10 : 0.18, 0, 0);

      // Lead knee tucked up, trailing leg bent gracefully back
      this.leftLegPivot.rotation.set(damp(this.leftLegPivot.rotation.x, 0.85, 16, dt), 0, 0);
      this.leftKneePivot.rotation.set(damp(this.leftKneePivot.rotation.x, -1.25, 16, dt), 0, 0);
      this.rightLegPivot.rotation.set(damp(this.rightLegPivot.rotation.x, -0.35, 16, dt), 0, 0);
      this.rightKneePivot.rotation.set(damp(this.rightKneePivot.rotation.x, -0.65, 16, dt), 0, 0);

      this.leftArmPivot.rotation.set(damp(this.leftArmPivot.rotation.x, 1.15, 16, dt), 0, -0.28);
      this.leftElbowPivot.rotation.set(0.75, 0, 0);
      this.rightArmPivot.rotation.set(damp(this.rightArmPivot.rotation.x, -0.55, 16, dt), 0, 0.28);
      this.rightElbowPivot.rotation.set(0.95, 0, 0);
      return;
    }

    // 6. Ground Running Cycle synced with CharacterAnimationManager footsteps & reactions
    if (this.animManager) {
      this.animManager.step(
        dt,
        {
          speed,
          isGrounded: true,
          onTrainRoof: Boolean(powerState.onTrainRoof),
          runTime: powerState.runTime || 0,
        },
        callbacks?.onFootstep
      );
      this.runCycle = this.animManager.runCycle;
      const p = this.animManager.pose;
      this.visual.position.y = damp(this.visual.position.y, this.y + p.yOffset, 28, dt);
      this.torsoGroup.rotation.set(p.torsoX, p.torsoY, p.torsoZ);
      this.headGroup.rotation.set(p.headX, p.headY, 0);
      this.leftLegPivot.rotation.set(p.leftLegX, 0, 0);
      this.leftKneePivot.rotation.set(p.leftKneeX, 0, 0);
      this.rightLegPivot.rotation.set(p.rightLegX, 0, 0);
      this.rightKneePivot.rotation.set(p.rightKneeX, 0, 0);
      this.leftArmPivot.rotation.set(p.leftArmX, 0, p.leftArmZ);
      this.leftElbowPivot.rotation.set(p.leftElbowX, 0, 0);
      this.rightArmPivot.rotation.set(p.rightArmX, 0, p.rightArmZ);
      this.rightElbowPivot.rotation.set(p.rightElbowX, 0, 0);
      return;
    }
  }

  getHitbox() {
    const h = this.isRolling() ? PLAYER_ROLL_HEIGHT : PLAYER_STAND_HEIGHT;
    return {
      minX: this.x - PLAYER_HALF_W,
      maxX: this.x + PLAYER_HALF_W,
      minY: this.y,
      maxY: this.y + h,
      minZ: -PLAYER_HALF_D,
      maxZ: PLAYER_HALF_D,
    };
  }
}

/**
 * Stylized cartoon Subway Inspector + Guard Pup pursuing behind the player.
 */
export class InspectorChaser {
  constructor() {
    this.root = new THREE.Group();
    this.zOffset = 1.9;
    this.x = 0;
    this.runCycle = 0;
    this._buildMesh();
  }

  _buildMesh() {
    const matUniform = new THREE.MeshStandardMaterial({ color: 0x1d3557, roughness: 0.62 });
    const matVest = new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.38 });
    const matSkin = new THREE.MeshStandardMaterial({ color: 0xf4b692, roughness: 0.62 });
    const matCap = new THREE.MeshStandardMaterial({ color: 0x14213d, roughness: 0.48 });
    const matGold = new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.32 });
    const matBoot = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.65 });
    const matHair = new THREE.MeshStandardMaterial({ color: 0x582f0e, roughness: 0.78 });
    const matDog = new THREE.MeshStandardMaterial({ color: 0x9c6644, roughness: 0.72 });
    const matDogEar = new THREE.MeshStandardMaterial({ color: 0x4a2511, roughness: 0.8 });

    this.inspectorGroup = new THREE.Group();
    this.root.add(this.inspectorGroup);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.34, 6, 12), matUniform);
    torso.scale.set(1.18, 1, 0.92);
    torso.position.y = 1.18;
    torso.castShadow = true;
    const vest = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.33, 0.24, 12), matVest);
    vest.scale.set(1.06, 1, 0.86);
    vest.position.y = 1.14;
    this.inspectorGroup.add(torso, vest);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.23, 14, 12), matSkin);
    head.position.y = 1.72;
    head.castShadow = true;
    const mustache = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.14, 4, 8), matHair);
    mustache.rotation.z = Math.PI / 2;
    mustache.position.set(0, 1.65, -0.20);
    const capDome = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.21, 0.16, 14),
      matCap
    );
    capDome.position.set(0, 1.92, 0);
    const badge = new THREE.Mesh(new THREE.CircleGeometry(0.045, 8), matGold);
    badge.rotation.y = Math.PI;
    badge.position.set(0, 1.92, -0.235);
    const brim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.23, 0.03, 12, 1, false, -Math.PI * 0.4, Math.PI * 0.8),
      matBoot
    );
    brim.rotation.y = Math.PI;
    brim.position.set(0, 1.85, -0.04);
    this.inspectorGroup.add(head, mustache, capDome, badge, brim);

    const buildInspectorArm = (side, withWhistle) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.38, 1.44, 0);
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.16, 4, 8), matUniform);
      upper.position.y = -0.12;
      const elbow = new THREE.Group();
      elbow.position.y = -0.24;
      const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.14, 4, 8), matUniform);
      fore.position.y = -0.10;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), matSkin);
      hand.position.y = -0.22;
      elbow.add(fore, hand);
      if (withWhistle) {
        const whistle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.22, 8), matGold);
        whistle.rotation.x = Math.PI / 2;
        whistle.position.set(0, -0.22, -0.12);
        elbow.add(whistle);
      }
      shoulder.add(upper, elbow);
      this.inspectorGroup.add(shoulder);
      return { shoulder, elbow };
    };

    const lArm = buildInspectorArm(-1, false);
    this.leftArm = lArm.shoulder;
    this.leftElbow = lArm.elbow;
    const rArm = buildInspectorArm(1, true);
    this.rightArm = rArm.shoulder;
    this.rightElbow = rArm.elbow;

    const buildInspectorLeg = (side) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.16, 0.84, 0);
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.18, 4, 10), matUniform);
      thigh.position.y = -0.14;
      const knee = new THREE.Group();
      knee.position.y = -0.32;
      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.18, 4, 10), matUniform);
      shin.position.y = -0.14;
      const boot = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.14, 4, 10), matBoot);
      boot.rotation.x = Math.PI / 2;
      boot.position.set(0, -0.36, -0.05);
      knee.add(shin, boot);
      hip.add(thigh, knee);
      this.inspectorGroup.add(hip);
      return { hip, knee };
    };

    const lLeg = buildInspectorLeg(-1);
    this.leftLeg = lLeg.hip;
    this.leftKnee = lLeg.knee;
    const rLeg = buildInspectorLeg(1);
    this.rightLeg = rLeg.hip;
    this.rightKnee = rLeg.knee;

    this.dogGroup = new THREE.Group();
    this.dogGroup.position.set(0.68, 0, -0.22);
    const dogBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.28, 6, 10), matDog);
    dogBody.rotation.x = Math.PI / 2;
    dogBody.position.y = 0.34;
    dogBody.castShadow = true;
    const dogHead = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), matDog);
    dogHead.position.set(0, 0.48, -0.22);
    const dogSnout = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), matDog);
    dogSnout.position.set(0, 0.44, -0.34);
    const dogEarL = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.09, 4, 6), matDogEar);
    dogEarL.position.set(-0.12, 0.48, -0.20);
    dogEarL.rotation.z = 0.28;
    const dogEarR = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.09, 4, 6), matDogEar);
    dogEarR.position.set(0.12, 0.48, -0.20);
    dogEarR.rotation.z = -0.28;
    this.dogTail = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.12, 4, 6), matDog);
    this.dogTail.position.set(0, 0.44, 0.24);
    this.dogTail.rotation.x = 0.65;
    this.dogGroup.add(dogBody, dogHead, dogSnout, dogEarL, dogEarR, this.dogTail);
    this.root.add(this.dogGroup);

    // Dynamic ground contact shadows under Inspector & guard pup
    const guardShadowTex = createSoftShadowTexture();
    const guardShadowGeo = new THREE.CircleGeometry(0.68, 18);
    guardShadowGeo.rotateX(-Math.PI / 2);
    const guardShadowMat = new THREE.MeshBasicMaterial({
      map: guardShadowTex,
      color: guardShadowTex ? 0xffffff : 0x090d16,
      transparent: true,
      opacity: guardShadowTex ? 0.8 : 0.38,
      depthWrite: false,
    });
    this.shadowBlob = new THREE.Mesh(guardShadowGeo, guardShadowMat);
    this.shadowBlob.position.set(0, 0.024, 0);

    const dogShadowGeo = new THREE.CircleGeometry(0.38, 14);
    dogShadowGeo.rotateX(-Math.PI / 2);
    this.dogShadowBlob = new THREE.Mesh(dogShadowGeo, guardShadowMat.clone());
    this.dogShadowBlob.position.set(0.68, 0.024, -0.22);
    this.root.add(this.shadowBlob, this.dogShadowBlob);
  }

  poseLobby(bobTime) {
    // Keep inspector monitoring from the background platform so center stage stays clean
    this.root.position.set(-2.1, 0, -7.8);
    this.root.rotation.set(0, -0.22, 0);
    this.shadowBlob.position.y = 0.024;
    this.dogShadowBlob.position.y = 0.024;
    this.inspectorGroup.position.y = Math.abs(Math.sin(bobTime * 2)) * 0.02;
    this.leftLeg.rotation.x = 0.1;
    this.leftKnee.rotation.x = -0.2;
    this.rightLeg.rotation.x = -0.1;
    this.rightKnee.rotation.x = -0.15;
    this.leftArm.rotation.x = 0.15;
    this.leftElbow.rotation.x = 0.5;
    this.rightArm.rotation.x = 0.75 + Math.sin(bobTime * 3) * 0.12;
    this.rightElbow.rotation.x = 1.05;
    this.dogGroup.position.y = Math.abs(Math.sin(bobTime * 4)) * 0.04;
    this.dogTail.rotation.z = Math.sin(bobTime * 9) * 0.35;
  }

  reset() {
    this.zOffset = 1.82;
    this.x = 0;
    this.runCycle = 0;
    this.root.position.set(0, 0, this.zOffset);
    this.root.rotation.set(0, 0, 0);
    this.root.visible = true;
  }

  update(dt, speed, playerX, playerY, stumbleTimer, runTime, caught) {
    let targetZ = 4.65;
    let sideOffset = 0;

    if (caught) {
      targetZ = 0.72;
      sideOffset = 0.18;
    } else if (stumbleTimer > 0) {
      const dangerRatio = stumbleTimer / 4.0;
      targetZ = THREE.MathUtils.lerp(3.75, 1.48, dangerRatio);
      sideOffset = (1 - dangerRatio) * 0.25;
    } else if (runTime < 2.8) {
      const introProgress = Math.min(1, runTime / 2.8);
      targetZ = THREE.MathUtils.lerp(1.82, 4.65, introProgress);
      const preferredSide = playerX > 0.6 ? -0.92 : -0.88;
      sideOffset = introProgress * preferredSide;
    } else {
      // Patrol dynamically offset to the side with subtle chase bobbing so center lanes stay clear
      const sideSign = playerX > 1.2 ? -1 : playerX < -1.2 ? 1 : -1;
      sideOffset = sideSign * 0.92 + Math.sin(runTime * 1.6) * 0.24;
    }

    this.zOffset += (targetZ - this.zOffset) * Math.min(1, dt * (caught ? 12 : 5.2));
    const targetX = playerX + sideOffset;
    this.x += (targetX - this.x) * Math.min(1, dt * 7.5);
    const followY = Math.min(playerY * 0.35, 1.5);

    this.root.position.set(this.x, followY, this.zOffset);
    this.root.rotation.set(0, 0, Math.sin(runTime * 2.4) * (caught ? 0 : 0.03));

    const groundRelY = -followY + 0.024;
    this.shadowBlob.position.y = groundRelY;
    this.dogShadowBlob.position.y = groundRelY;
    this.shadowBlob.material.opacity = Math.max(0.25, 0.78 - followY * 0.25);
    this.dogShadowBlob.material.opacity = Math.max(0.2, 0.72 - followY * 0.25);

    if (caught) {
      this.leftLeg.rotation.x = 0.15;
      this.leftKnee.rotation.x = -0.25;
      this.rightLeg.rotation.x = -0.15;
      this.rightKnee.rotation.x = -0.25;
      this.leftArm.rotation.x = 1.9;
      this.leftElbow.rotation.x = 0.3;
      this.rightArm.rotation.x = 2.1;
      this.rightElbow.rotation.x = 0.3;
      this.dogGroup.position.y = Math.abs(Math.sin(performance.now() * 0.015)) * 0.16;
      return;
    }

    this.runCycle += dt * (speed * 0.74);
    const swing = Math.sin(this.runCycle) * 0.88;
    this.leftLeg.rotation.x = swing;
    this.leftKnee.rotation.x = -0.2 - Math.max(0, -swing) * 0.9;
    this.rightLeg.rotation.x = -swing;
    this.rightKnee.rotation.x = -0.2 - Math.max(0, swing) * 0.9;

    this.leftArm.rotation.x = -swing * 0.85;
    this.leftElbow.rotation.x = 0.85;
    this.rightArm.rotation.x = stumbleTimer > 0 ? 1.45 + Math.sin(this.runCycle * 2) * 0.35 : swing * 0.85;
    this.rightElbow.rotation.x = 0.95;

    this.inspectorGroup.position.y = Math.abs(Math.cos(this.runCycle)) * 0.06;
    this.dogGroup.position.y = Math.abs(Math.sin(this.runCycle * 1.4)) * 0.12;
    this.dogTail.rotation.z = Math.sin(this.runCycle * 2.5) * 0.35;
  }
}
