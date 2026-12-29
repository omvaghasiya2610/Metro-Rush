import * as THREE from 'three';

/**
 * Shared shader uniforms for the gentle horizon curve effect.
 * Updated each frame by Game so world meshes bend smoothly downward
 * as Z distance ahead of the camera increases.
 */
export const curveUniforms = {
  uCurveOriginZ: { value: -4.0 },
  uCurveStrength: { value: 0.00125 },
};

/**
 * Injects the horizon curvature transform into any Three.js standard/basic/lambert material.
 * Uses customProgramCacheKey so Three.js shares compiled programs cleanly.
 *
 * @template {THREE.Material} T
 * @param {T} material
 * @returns {T}
 */
export function applyHorizonCurve(material) {
  material.customProgramCacheKey = () => 'horizon-curve-v1';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCurveOriginZ = curveUniforms.uCurveOriginZ;
    shader.uniforms.uCurveStrength = curveUniforms.uCurveStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uCurveOriginZ;
uniform float uCurveStrength;`
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
vec4 curvedWorldPos = modelMatrix * mvPosition;
float curveDistZ = max( 0.0, uCurveOriginZ - curvedWorldPos.z );
curvedWorldPos.y -= curveDistZ * curveDistZ * uCurveStrength;
mvPosition = viewMatrix * curvedWorldPos;
gl_Position = projectionMatrix * mvPosition;`
      );
  };
  return material;
}

/**
 * Creates a crisp CanvasTexture with anisotropic filtering and sRGB encoding.
 *
 * @param {number} width
 * @param {number} height
 * @param {(ctx: CanvasRenderingContext2D, w: number, h: number) => void} drawFn
 * @param {{ repeatX?: number, repeatY?: number, srgb?: boolean }} [options]
 * @returns {THREE.CanvasTexture}
 */
let _defaultTexScale = 1;
let _defaultAnisotropy = 4;

function makeCanvasTexture(width, height, drawFn, options = {}) {
  const scale = Number.isFinite(options.scale) ? Math.max(0.25, Math.min(1, options.scale)) : _defaultTexScale;
  const targetW = Math.max(32, Math.round(width * scale));
  const targetH = Math.max(32, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.save();
    if (scale !== 1) ctx.scale(targetW / width, targetH / height);
    drawFn(ctx, width, height);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
  tex.colorSpace = options.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.generateMipmaps = options.mipmaps !== false;
  tex.minFilter = tex.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.anisotropy = Math.min(4, Number(options.anisotropy) || _defaultAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Disposes all GPU textures inside a texture dictionary safely.
 * @param {Record<string, THREE.Texture> | null | undefined} texMap
 */
export function disposeWorldTextures(texMap) {
  if (!texMap || typeof texMap !== 'object') return;
  for (const val of Object.values(texMap)) {
    val?.dispose?.();
  }
}

/**
 * Builds all procedural textures needed across the subway world.
 * Supports adaptive downscaling for constrained GPUs / mobile devices.
 */
export function createWorldTextures(options = {}) {
  const texScale = Number.isFinite(options.scale) ? options.scale : 1;
  const anisotropy = Number.isFinite(options.anisotropy) ? options.anisotropy : 4;
  _defaultTexScale = Math.max(0.25, Math.min(1, texScale));
  _defaultAnisotropy = Math.min(4, Math.max(1, anisotropy));
  try {
  // 1. Gravel ballast & track bed texture (3 parallel lane beds)
  const trackBed = makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#4f5565';
      ctx.fillRect(0, 0, w, h);

      // Subtle ballast pebbles
      let seed = 1337;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      };
      for (let i = 0; i < 4200; i++) {
        const x = rand() * w;
        const y = rand() * h;
        const r = 1.2 + rand() * 3.2;
        const shade = Math.floor(60 + rand() * 55);
        ctx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 12})`;
        ctx.fillRect(x, y, r, r * 0.85);
      }

      // Three darker lane troughs with bright guide edges
      const laneCenters = [w * 0.19, w * 0.5, w * 0.81];
      for (const cx of laneCenters) {
        const grad = ctx.createLinearGradient(cx - 58, 0, cx + 58, 0);
        grad.addColorStop(0, 'rgba(22, 26, 36, 0)');
        grad.addColorStop(0.25, 'rgba(22, 26, 36, 0.38)');
        grad.addColorStop(0.5, 'rgba(28, 33, 46, 0.45)');
        grad.addColorStop(0.75, 'rgba(22, 26, 36, 0.38)');
        grad.addColorStop(1, 'rgba(22, 26, 36, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(cx - 58, 0, 116, h);
      }

      // Subtle lane dividers
      ctx.fillStyle = 'rgba(255, 224, 102, 0.25)';
      ctx.fillRect(w * 0.345 - 2, 0, 4, h);
      ctx.fillRect(w * 0.655 - 2, 0, 4, h);
    },
    { repeatX: 1, repeatY: 4, scale: texScale, anisotropy }
  );

  // 2. Wooden railway sleeper plank texture
  const sleeperWood = makeCanvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#6f4a2d';
    ctx.fillRect(0, 0, w, h);

    // Wood grain bands
    for (let y = 0; y < h; y += 6) {
      const tone = y % 12 === 0 ? '#5c3b22' : '#7f5637';
      ctx.fillStyle = tone;
      ctx.fillRect(0, y, w, 3);
    }

    // Beveled edges & iron rail plates
    ctx.fillStyle = '#482d19';
    ctx.fillRect(0, 0, w, 10);
    ctx.fillRect(0, h - 10, w, 10);

    // Metal tie plates where rails sit
    ctx.fillStyle = '#333b48';
    ctx.fillRect(28, 12, 34, h - 24);
    ctx.fillRect(w - 62, 12, 34, h - 24);
    ctx.fillStyle = '#8b95a5';
    ctx.fillRect(34, 20, 6, 8);
    ctx.fillRect(50, h - 28, 6, 8);
    ctx.fillRect(w - 56, 20, 6, 8);
    ctx.fillRect(w - 40, h - 28, 6, 8);
  });

  // 3. Vibrant subway brick wall texture with painted stripe & poster panel
  const brickWall = makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      // Base mortar
      ctx.fillStyle = '#c8bfb2';
      ctx.fillRect(0, 0, w, h);

      const rows = 16;
      const cols = 8;
      const brickH = h / rows;
      const brickW = w / cols;
      const palette = ['#b85442', '#c8604c', '#a94b3b', '#d16d56', '#9e4738'];

      let seed = 42;
      const rand = () => {
        seed = (seed * 48271) % 2147483647;
        return seed / 2147483647;
      };

      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (brickW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * brickW + offset;
          const y = r * brickH;
          ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
          ctx.fillRect(x + 2, y + 2, brickW - 4, brickH - 4);
          // Highlight top edge of brick
          ctx.fillStyle = 'rgba(255,255,255,0.12)';
          ctx.fillRect(x + 2, y + 2, brickW - 4, 4);
        }
      }

      // Stylized urban mural band along lower-mid wall
      ctx.fillStyle = '#18243d';
      ctx.fillRect(0, h * 0.56, w, h * 0.24);
      ctx.fillStyle = '#00d2ff';
      ctx.fillRect(0, h * 0.56, w, 8);
      ctx.fillStyle = '#ffbe0b';
      ctx.fillRect(0, h * 0.785, w, 8);

      // Bold geometric street-art blocks
      ctx.fillStyle = '#ff4d6d';
      ctx.beginPath();
      ctx.moveTo(40, h * 0.76);
      ctx.lineTo(130, h * 0.59);
      ctx.lineTo(205, h * 0.76);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#38ef7d';
      ctx.fillRect(245, h * 0.61, 88, h * 0.14);

      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(415, h * 0.68, 38, 0, Math.PI * 2);
      ctx.fill();

      // Concrete top coping
      ctx.fillStyle = '#7e8796';
      ctx.fillRect(0, 0, w, 26);
      ctx.fillStyle = '#606875';
      ctx.fillRect(0, 22, w, 6);
    },
    { repeatX: 2, repeatY: 1 }
  );

  // 4. Platform sidewalk curb & yellow safety strip
  const platformTop = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#9aa3b2';
      ctx.fillRect(0, 0, w, h);

      // Paving tile grid
      ctx.strokeStyle = 'rgba(60, 68, 84, 0.35)';
      ctx.lineWidth = 3;
      for (let i = 0; i <= 4; i++) {
        const p = (i * w) / 4;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, p);
        ctx.lineTo(w, p);
        ctx.stroke();
      }

      // Bright yellow tactile warning edge
      ctx.fillStyle = '#ffd000';
      ctx.fillRect(0, 0, 34, h);
      ctx.fillStyle = '#e09f00';
      for (let y = 8; y < h; y += 20) {
        ctx.fillRect(8, y, 6, 8);
        ctx.fillRect(20, y, 6, 8);
      }
    },
    { repeatX: 1, repeatY: 6 }
  );

  // 5. Train side livery generator (teal commuter vs crimson express)
  const makeTrainSideTexture = (bodyColor, stripeColor, accentColor, label) =>
    makeCanvasTexture(512, 256, (ctx, w, h) => {
      // Main painted hull
      ctx.fillStyle = bodyColor;
      ctx.fillRect(0, 0, w, h);

      // Metallic lower skirt
      ctx.fillStyle = '#2d3444';
      ctx.fillRect(0, h - 38, w, 38);

      // Roof rim
      ctx.fillStyle = '#e8eef5';
      ctx.fillRect(0, 0, w, 26);

      // Racing stripe
      ctx.fillStyle = stripeColor;
      ctx.fillRect(0, h * 0.57, w, 26);
      ctx.fillStyle = accentColor;
      ctx.fillRect(0, h * 0.68, w, 8);

      // Windows & passenger doors
      const windows = [30, 96, 210, 276, 390, 450];
      for (const wx of windows) {
        ctx.fillStyle = '#1b2838';
        ctx.fillRect(wx, 44, 48, 78);
        ctx.fillStyle = '#7bdff2';
        ctx.fillRect(wx + 4, 48, 40, 70);
        // Glass glare
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.moveTo(wx + 8, 48);
        ctx.lineTo(wx + 24, 48);
        ctx.lineTo(wx + 8, 92);
        ctx.closePath();
        ctx.fill();
      }

      // Doors
      for (const dx of [154, 334]) {
        ctx.fillStyle = '#dfe7f2';
        ctx.fillRect(dx, 42, 46, h - 82);
        ctx.fillStyle = '#4f5d75';
        ctx.fillRect(dx + 21, 42, 4, h - 82);
        ctx.fillStyle = '#6ec6e6';
        ctx.fillRect(dx + 6, 52, 12, 54);
        ctx.fillRect(dx + 28, 52, 12, 54);
      }

      // Subtle line badge
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillText(label, 22, h - 52);
    });

  const trainSideBlue = makeTrainSideTexture('#1d70b8', '#ffd166', '#ffffff', 'METRO LINE 04');
  const trainSideTeal = makeTrainSideTexture('#009688', '#ff9f1c', '#e0fbfc', 'CITY LOCAL');
  const trainSideExpress = makeTrainSideTexture('#d62828', '#fcbf49', '#ffffff', 'EXPRESS X');

  // 6. Train front face texture (windshield, route sign, bumper)
  const makeTrainFrontTexture = (bodyColor, badgeColor) =>
    makeCanvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = bodyColor;
      ctx.fillRect(0, 0, w, h);

      // Roof cap
      ctx.fillStyle = '#eef4fa';
      ctx.fillRect(0, 0, w, 24);

      // Destination LED sign
      ctx.fillStyle = '#090e1a';
      ctx.fillRect(46, 28, w - 92, 26);
      ctx.fillStyle = badgeColor;
      ctx.fillRect(54, 34, w - 108, 14);
      ctx.fillStyle = '#111622';
      for (let lx = 62; lx < w - 62; lx += 12) {
        ctx.fillRect(lx, 34, 2, 14);
      }

      // Panoramic cab windshield
      ctx.fillStyle = '#162336';
      ctx.fillRect(24, 64, w - 48, 88);
      ctx.fillStyle = '#67d5f5';
      ctx.fillRect(32, 72, w - 64, 72);
      ctx.fillStyle = 'rgba(255,255,255,0.38)';
      ctx.beginPath();
      ctx.moveTo(40, 72);
      ctx.lineTo(105, 72);
      ctx.lineTo(40, 134);
      ctx.closePath();
      ctx.fill();

      // Center windshield mullion
      ctx.fillStyle = '#1c2536';
      ctx.fillRect(w / 2 - 4, 70, 8, 76);

      // Headlights
      ctx.fillStyle = '#fff3b0';
      ctx.fillRect(32, 174, 34, 24);
      ctx.fillRect(w - 66, 174, 34, 24);

      // Hazard bumper stripes
      ctx.fillStyle = '#252a36';
      ctx.fillRect(0, 212, w, 44);
      ctx.fillStyle = '#ffbe0b';
      for (let x = -20; x < w + 20; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 256);
        ctx.lineTo(x + 16, 256);
        ctx.lineTo(x + 30, 220);
        ctx.lineTo(x + 14, 220);
        ctx.closePath();
        ctx.fill();
      }
    });

  const trainFrontStationary = makeTrainFrontTexture('#1d70b8', '#4cc9f0');
  const trainFrontExpress = makeTrainFrontTexture('#d62828', '#ffbe0b');

  // 7. Hazard caution stripe texture for barriers & ramps
  const hazardStripe = makeCanvasTexture(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#ffbe0b';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1a1f2b';
    for (let x = -h; x < w + h; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + 24, h);
      ctx.lineTo(x + 24 + h, 0);
      ctx.lineTo(x + h, 0);
      ctx.closePath();
      ctx.fill();
    }
  });

  // 8. Red & white barrier stripe texture
  const barrierRedWhite = makeCanvasTexture(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#f8f9fa';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e63946';
    for (let x = -h; x < w + h; x += 56) {
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + 28, h);
      ctx.lineTo(x + 28 + h, 0);
      ctx.lineTo(x + h, 0);
      ctx.closePath();
      ctx.fill();
    }
  });

  // 9. Ramp chevron arrow texture
  const rampArrow = makeCanvasTexture(
    256,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#f48c06';
      ctx.fillRect(0, 0, w, h);

      // Side metallic rails painted in texture
      ctx.fillStyle = '#333b48';
      ctx.fillRect(0, 0, 22, h);
      ctx.fillRect(w - 22, 0, 22, h);

      // Upward glowing yellow chevrons
      ctx.fillStyle = '#ffe169';
      for (let y = 36; y < h; y += 96) {
        ctx.beginPath();
        ctx.moveTo(w / 2, y);
        ctx.lineTo(w - 42, y + 48);
        ctx.lineTo(w - 42, y + 72);
        ctx.lineTo(w / 2, y + 26);
        ctx.lineTo(42, y + 72);
        ctx.lineTo(42, y + 48);
        ctx.closePath();
        ctx.fill();
      }
    },
    { repeatX: 1, repeatY: 1 }
  );

  // 10. Embossed gold coin face texture (star emblem, radiant bevel & sheen)
  const drawStarPath = (ctx, cx, cy, spikes, outerR, innerR) => {
    ctx.beginPath();
    let rot = -Math.PI / 2;
    const step = Math.PI / spikes;
    ctx.moveTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
    for (let i = 0; i < spikes; i++) {
      ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
      rot += step;
      ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
      rot += step;
    }
    ctx.closePath();
  };

  const coinFace = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;

    // Rich radial gold coin gradient
    const bgGrad = ctx.createRadialGradient(cx - 28, cy - 28, 12, cx, cy, 128);
    bgGrad.addColorStop(0, '#fff7ae');
    bgGrad.addColorStop(0.45, '#ffd700');
    bgGrad.addColorStop(0.82, '#f59e0b');
    bgGrad.addColorStop(1, '#b45309');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Outer raised rim & inner dish ring
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 114, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, 102, 0, Math.PI * 2);
    ctx.stroke();

    // Embossed 5-point star with warm highlight & crisp shadow
    ctx.save();
    ctx.translate(2, 4);
    drawStarPath(ctx, cx, cy, 5, 68, 30);
    ctx.fillStyle = '#92400e';
    ctx.fill();
    ctx.restore();

    drawStarPath(ctx, cx, cy, 5, 68, 30);
    const starGrad = ctx.createLinearGradient(cx - 50, cy - 60, cx + 50, cy + 60);
    starGrad.addColorStop(0, '#fffbeb');
    starGrad.addColorStop(0.5, '#fde047');
    starGrad.addColorStop(1, '#d97706');
    ctx.fillStyle = starGrad;
    ctx.fill();
    ctx.strokeStyle = '#fffbeb';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Glossy diagonal specular highlight ribbon
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(20, 95);
    ctx.lineTo(95, 20);
    ctx.lineTo(145, 20);
    ctx.lineTo(20, 145);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });

  // 11. Coin relief bump map for crisp 3D specular highlights on star & rim
  const coinBump = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      ctx.fillStyle = '#606060';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.arc(cx, cy, 112, 0, Math.PI * 2);
      ctx.stroke();

      drawStarPath(ctx, cx, cy, 5, 68, 30);
      ctx.fillStyle = '#f2f2f2';
      ctx.fill();
    },
    { srgb: false }
  );

  // 12. Milled grooved gold edge texture for coin rim
  const coinRim = makeCanvasTexture(
    128,
    32,
    (ctx, w, h) => {
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 6) {
        ctx.fillStyle = x % 12 === 0 ? '#fef08a' : '#b45309';
        ctx.fillRect(x, 0, 3, h);
      }
    },
    { repeatX: 3, repeatY: 1 }
  );

  // 13. 4-point star sparkle flare texture
  const coinSparkle = makeCanvasTexture(128, 128, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    ctx.clearRect(0, 0, w, h);

    const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 58);
    glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
    glow.addColorStop(0.25, 'rgba(255, 240, 140, 0.85)');
    glow.addColorStop(0.6, 'rgba(255, 200, 30, 0.25)');
    glow.addColorStop(1, 'rgba(255, 200, 30, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Sharp 4-point star rays
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, 6);
    ctx.quadraticCurveTo(cx + 7, cy - 7, w - 6, cy);
    ctx.quadraticCurveTo(cx + 7, cy + 7, cx, h - 6);
    ctx.quadraticCurveTo(cx - 7, cy + 7, 6, cy);
    ctx.quadraticCurveTo(cx - 7, cy - 7, cx, 6);
    ctx.closePath();
    ctx.fill();
  });

  // 14. Bold 2X Star Multiplier emblem texture
  const badge2x = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;

    const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, 128);
    grad.addColorStop(0, '#38bdf8');
    grad.addColorStop(0.75, '#0284c7');
    grad.addColorStop(1, '#0c4a6e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 114, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 14;
    ctx.lineJoin = 'round';
    ctx.font = '900 112px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText('2X', cx, cy + 6);
    ctx.fillText('2X', cx, cy + 6);
  });

  // 15. Soft ground contact shadow texture for trains, barriers, pickups & characters
  const contactShadow = makeCanvasTexture(128, 128, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62);
    grad.addColorStop(0, 'rgba(9, 14, 30, 0.58)');
    grad.addColorStop(0.55, 'rgba(9, 14, 30, 0.28)');
    grad.addColorStop(1, 'rgba(9, 14, 30, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });

  // 16. Oncoming express train warning chevron telegraph texture
  const telegraphChevron = makeCanvasTexture(128, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const fade = ctx.createLinearGradient(0, 0, 0, h);
    fade.addColorStop(0, 'rgba(255, 190, 11, 0.88)');
    fade.addColorStop(0.55, 'rgba(255, 77, 109, 0.55)');
    fade.addColorStop(1, 'rgba(255, 77, 109, 0)');
    ctx.fillStyle = fade;
    ctx.fillRect(10, 0, w - 20, h);

    ctx.fillStyle = '#fff3b0';
    for (let cy = 24; cy < h - 30; cy += 62) {
      ctx.beginPath();
      ctx.moveTo(20, cy);
      ctx.lineTo(w / 2, cy + 26);
      ctx.lineTo(w - 20, cy);
      ctx.lineTo(w - 20, cy + 16);
      ctx.lineTo(w / 2, cy + 42);
      ctx.lineTo(20, cy + 16);
      ctx.closePath();
      ctx.fill();
    }
  });

    return {
    trackBed,
    sleeperWood,
    brickWall,
    platformTop,
    trainSideBlue,
    trainSideTeal,
    trainSideExpress,
    trainFrontStationary,
    trainFrontExpress,
    hazardStripe,
    barrierRedWhite,
    rampArrow,
    coinFace,
    coinBump,
    coinRim,
    coinSparkle,
    badge2x,
    contactShadow,
    telegraphChevron,
    portalSwirl: makeCanvasTexture(256, 256, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      const g = ctx.createRadialGradient(cx, cy, 8, cx, cy, 122);
      g.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
      g.addColorStop(0.28, 'rgba(0, 245, 212, 0.85)');
      g.addColorStop(0.65, 'rgba(168, 85, 247, 0.65)');
      g.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 6;
      for (let r = 34; r <= 104; r += 26) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 1.45);
        ctx.stroke();
      }
    }),
  };
  } finally {
    _defaultTexScale = 1;
    _defaultAnisotropy = 4;
  }
}

/**
 * Generates a crisp trackside Rival / Personal Best milestone sign texture.
 * @param {string} title
 * @param {string} sub
 * @returns {THREE.CanvasTexture}
 */
export function createRivalBannerTexture(title, sub) {
  return makeCanvasTexture(256, 128, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e3a8a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, w - 12, h - 12);

    ctx.fillStyle = '#fde047';
    ctx.font = '900 32px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, w / 2, 54);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '800 22px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText(sub, w / 2, 94);
  });
}

/**
 * Generates a vibrant collectible Word Hunt letter badge texture on demand.
 * @param {string} letter
 * @returns {THREE.CanvasTexture}
 */
export function createWordLetterTexture(letter) {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const grad = ctx.createRadialGradient(cx, cy, 16, cx, cy, 126);
    grad.addColorStop(0, '#c084fc');
    grad.addColorStop(0.68, '#7e22ce');
    grad.addColorStop(1, '#3b0764');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 112, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#1e1b4b';
    ctx.lineWidth = 14;
    ctx.lineJoin = 'round';
    ctx.font = '900 132px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText(letter, cx, cy + 6);
    ctx.fillText(letter, cx, cy + 6);
  });
}
