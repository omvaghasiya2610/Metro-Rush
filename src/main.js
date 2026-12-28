import './style.css';
import { inject, track } from '@vercel/analytics';
import { injectSpeedInsights } from '@vercel/speed-insights';
import { AudioManager } from './audio.js';
import { Game } from './game.js';
import { UIManager } from './ui.js';

inject({
  mode: import.meta.env.PROD ? 'production' : 'development',
  debug: false,
});
injectSpeedInsights({
  framework: 'vite',
  debug: false,
});

const canvas = document.getElementById('game-canvas');
const audio = new AudioManager();

let game;
let ui;

ui = new UIManager(audio, {
  onStart: ({
    upgradeLevels,
    baseMultiplier,
    extraCrewBonus,
    boardPowers,
    character,
    board,
    wordHunt,
    ghostEnabled,
    useHeadstart,
    useScoreBoost,
    cityCfg,
    modeCfg,
    bestDistanceMark,
  }) => {
    game.setGhostEnabled(ghostEnabled);
    game.startNewRun(upgradeLevels, baseMultiplier, boardPowers, character, board, wordHunt, {
      cityCfg,
      modeCfg,
      extraCrewBonus,
      bestDistanceMark,
    });
    if (useHeadstart) game.activateHeadstart();
    if (useScoreBoost) game.activateScoreBooster();
    track('run_started', {
      mode: modeCfg?.id || 'classic',
      city: cityCfg?.id || 'neon_metro',
      board: board?.id || 'starboard',
      character: character?.id || 'jake',
    });
  },
  onPause: () => {
    if (game.state === 'PLAYING') {
      game.pause();
      ui.showPauseDialog();
    }
  },
  onResume: () => {
    ui.hidePauseDialog();
    game.resume();
  },
  onReturnToMenu: () => {
    game.returnToMenu();
    game.applyEquipment(
      ui.getEquippedCharacter(),
      ui.getEquippedBoard(),
      ui.getBaseMultiplier(),
      ui.getUnlockedPowersForBoard(ui.getEquippedBoard().id),
      { extraCrewBonus: ui.getPermanentAlbumBonus() }
    );
  },
  onRevive: () => {
    game.reviveRun();
  },
  onActivateHoverboard: () => {
    game.activateHoverboard();
  },
  onActivateHeadstart: () => {
    game.activateHeadstart();
  },
  onActivateScoreBooster: () => {
    game.activateScoreBooster();
  },
  onCycleCamera: () => game.cycleCameraMode(),
  onActivateFocus: () => game.activateFocus(),
  onClearGhost: () => game.clearGhostData(),
  onGhostSettingChanged: (enabled) => game.setGhostEnabled(enabled),
  onCityChanged: (cityCfg) => game.setCityTheme(cityCfg),
  onReducedFxChanged: (enabled) => game.setReducedScreenFx(enabled),
  onEnterPhotoMode: () => game.enterPhotoMode(),
  onExitPhotoMode: () => game.exitPhotoMode(),
  onRotatePhoto: (deltaYaw) => game.rotatePhotoCamera(deltaYaw),
  onCapturePhoto: () => game.captureCanvasDataUrl(),
  onShowcaseUpdate: (charCfg, boardCfg, showBoard) => {
    game.setShowcaseMode(true, charCfg, boardCfg, showBoard);
  },
  onShowcaseClosed: (charCfg, boardCfg, baseMult, boardPowers) => {
    game.setShowcaseMode(false, charCfg, boardCfg, true);
    game.applyEquipment(charCfg, boardCfg, baseMult, boardPowers, {
      extraCrewBonus: ui.getPermanentAlbumBonus(),
    });
  },
  onRotateShowcase: (deltaYaw) => {
    game.rotateShowcase(deltaYaw);
  },
  onToggleShowcaseAngle: () => {
    game.toggleShowcaseAngle();
  },
  onEquipmentChanged: (charCfg, boardCfg, baseMult, boardPowers) => {
    game.applyEquipment(charCfg, boardCfg, baseMult, boardPowers, {
      extraCrewBonus: ui.getPermanentAlbumBonus(),
    });
  },
});

game = new Game(canvas, audio, {
  getHighScore: () => ui.save.highScore,
  onHudUpdate: (snapshot) => {
    ui.updateHud(snapshot);
  },
  onCloseCall: (info) => {
    ui.showCloseCallPopup(info);
  },
  onGameOver: (stats) => {
    track('run_finished', {
      mode: stats?.modeId || 'classic',
      distance: stats?.distance || 0,
      score: stats?.score || 0,
      coins: stats?.coins || 0,
      timed_complete: Boolean(stats?.timedComplete),
    });
    ui.showGameOver(stats);
  },
  onKeyCollected: (count) => {
    ui.addKeyReward(count);
  },
  onRunEvent: (eventId, amount) => {
    ui.recordRunEvent(eventId, amount);
  },
  onWordLetterCollected: (char, letterIndex) => ui.recordWordLetter(char, letterIndex),
  onUnlockSticker: (stickerId) => ui.unlockSticker(stickerId),
  consumeHoverboardFromInventory: () => ui.consumeHoverboard(),
  consumeBoosterFromInventory: (field) => ui.consumeBooster(field),
});

game.setGhostEnabled(ui.save.ghostEnabled);
game.setReducedScreenFx(ui.save.reducedScreenFx);
game.setCityTheme(ui.getActiveCity());
game.setWordHuntState(ui.save.daily?.wordHunt);
game.applyEquipment(
  ui.getEquippedCharacter(),
  ui.getEquippedBoard(),
  ui.getBaseMultiplier(),
  ui.getUnlockedPowersForBoard(ui.getEquippedBoard().id),
  { extraCrewBonus: ui.getPermanentAlbumBonus() }
);
game.startRenderLoop();

// Ensure mobile Safari / Chrome unlock Web Audio on first touch
document.addEventListener('touchstart', () => audio.unlock(), { once: true, passive: true });

// Also allow clicking directly on the open 3D canvas while in MENU lobby ("Tap to Play")!
canvas.addEventListener('click', () => {
  if (game.state === 'MENU' && !ui.isAnyDialogOpen()) {
    document.getElementById('btn-tap-play')?.click();
  }
});

// --- Keyboard Controls ---
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;

  if (e.code === 'Escape' && game.state === 'SHOWCASE' && !ui.isAnyDialogOpen()) {
    e.preventDefault();
    ui.closeMe();
    return;
  }

  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (game.state === 'PLAYING' && !ui.isAnyDialogOpen()) {
      e.preventDefault();
      game.pause();
      ui.showPauseDialog();
      return;
    }
    if (game.state === 'PAUSED' && e.code === 'KeyP') {
      e.preventDefault();
      ui.hidePauseDialog();
      game.resume();
      return;
    }
  }

  if (game.state !== 'PLAYING') return;

  switch (e.code) {
    case 'ArrowLeft':
    case 'KeyA':
      e.preventDefault();
      game.moveLeft();
      break;
    case 'ArrowRight':
    case 'KeyD':
      e.preventDefault();
      game.moveRight();
      break;
    case 'ArrowUp':
    case 'KeyW':
    case 'Space':
      e.preventDefault();
      game.jump();
      break;
    case 'ArrowDown':
    case 'KeyS':
      e.preventDefault();
      game.rollOrSlam();
      break;
    case 'ShiftLeft':
    case 'ShiftRight':
    case 'KeyE':
      e.preventDefault();
      game.activateHoverboard();
      break;
    case 'KeyF':
      e.preventDefault();
      game.activateFocus();
      break;
    case 'KeyC':
      e.preventDefault();
      game.cycleCameraMode();
      break;
  }
});

// --- Responsive Touch & Pointer Swipe + Double-Tap Controls ---
let pointerActive = false;
let startX = 0;
let startY = 0;
let gestureHandled = false;
let lastTapTime = 0;
const SWIPE_THRESHOLD = 24;

let photoDragActive = false;

canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (game.state === 'PHOTO') {
    photoDragActive = true;
    startX = e.clientX;
    return;
  }
  if (game.state !== 'PLAYING') return;
  pointerActive = true;
  startX = e.clientX;
  startY = e.clientY;
  gestureHandled = false;
});

canvas.addEventListener('pointermove', (e) => {
  if (photoDragActive && game.state === 'PHOTO') {
    const dx = e.clientX - startX;
    startX = e.clientX;
    game.rotatePhotoCamera(dx * 0.012);
    return;
  }
  if (!pointerActive || gestureHandled || game.state !== 'PLAYING') return;
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  if (Math.hypot(dx, dy) < SWIPE_THRESHOLD) return;

  gestureHandled = true;
  if (Math.abs(dx) > Math.abs(dy)) {
    if (dx < 0) game.moveLeft();
    else game.moveRight();
  } else {
    if (dy < 0) game.jump();
    else game.rollOrSlam();
  }
});

canvas.addEventListener('pointerup', () => {
  photoDragActive = false;
  if (!pointerActive) return;
  pointerActive = false;
  if (!gestureHandled && game.state === 'PLAYING') {
    const now = performance.now();
    if (now - lastTapTime <= 280) {
      lastTapTime = 0;
      game.activateHoverboard();
    } else {
      lastTapTime = now;
    }
  }
});

canvas.addEventListener('pointercancel', () => {
  photoDragActive = false;
  pointerActive = false;
  gestureHandled = false;
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'PLAYING') {
    game.pause();
    ui.showPauseDialog();
  }
});
