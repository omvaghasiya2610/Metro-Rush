import {
  BOARDS,
  BOARD_ABILITIES,
  CHARACTERS,
  COLLECTION_ALBUMS,
  COLLECTION_STICKERS,
  COMMUNITY_MILESTONES,
  EVENTS_CATALOG,
  RUN_MODES,
  SEASON_PASS_TIERS,
  SHOP_PACKS,
  WORLD_TOUR_CITIES,
  generateDailyEvents,
  generateMissionSet,
  getNextWordHunt,
  getTodayDateKey,
  resolveCharacterAppearance,
} from './catalog.js';
import { POWERUP_CONFIG } from './powerUpManager.js';

const STORAGE_KEY = 'metro-dash-3d-save-v2';
const LEGACY_KEY = 'metro-dash-3d-save-v1';

let _supportsDisplayTransition;
function canTransitionDisplay() {
  if (_supportsDisplayTransition !== undefined) return _supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  _supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return _supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeTopLayer(dialog) {
  if (!dialog?.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const anims = dialog.getAnimations({ subtree: true });
    if (anims.length > 0) {
      await Promise.race([
        Promise.allSettled(anims.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 450)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  if (dialog.open) dialog.close();
}

function createDefaultSave() {
  const todayKey = getTodayDateKey();
  return {
    highScore: 0,
    totalCoins: 1200,
    keys: 12,
    hoverboards: 4,
    headstarts: 1,
    scoreBoosters: 1,
    baseMultiplier: 1,
    missionTier: 1,
    missions: generateMissionSet(1),
    upgrades: {
      magnet: 1,
      jetpack: 1,
      sneakers: 1,
      multiplier: 1,
    },
    ownedBoards: ['starboard'],
    equippedBoard: 'starboard',
    unlockedBoardPowers: {},
    ownedCharacters: ['jake'],
    equippedCharacter: 'jake',
    characterTokens: {},
    unlockedOutfits: { jake: ['default'] },
    equippedOutfits: { jake: 'default' },
    unlockedStickers: [],
    claimedAlbums: [],
    claimedSeasonTiers: [],
    claimedCommunity: [],
    seasonXp: 0,
    activeCity: 'neon_metro',
    activeRunMode: 'classic',
    modeBestScores: {},
    stats: {
      totalDistance: 0,
      bestDistance: 0,
      lifetimeCoins: 0,
      boardsUsed: 0,
      boxesOpened: 0,
    },
    claimedEvents: [],
    daily: generateDailyEvents(todayKey),
    lastDailyClaimAt: 0,
    welcomeBonusClaimed: false,
    ghostEnabled: false,
    ghostOptIn: false,
    reducedScreenFx: false,
    leftHandedHud: false,
    muted: false,
  };
}

/**
 * Generates an inline SVG thumbnail for a Hoverboard matching its real 3D livery.
 * @param {typeof BOARDS[number]} b
 */
function renderBoardThumbSvg(b) {
  return `<svg class="board-svg" viewBox="0 0 80 56" aria-hidden="true">
    <ellipse cx="40" cy="48" rx="28" ry="5" fill="rgba(15,23,42,0.18)"/>
    <g transform="rotate(-18 40 26)">
      <rect x="10" y="16" width="60" height="20" rx="10" fill="${b.trimColor}" stroke="#0f172a" stroke-width="2.5"/>
      <rect x="14" y="19" width="52" height="14" rx="7" fill="${b.deckColor}"/>
      <rect x="24" y="23" width="32" height="6" rx="3" fill="${b.accentColor}"/>
      <circle cx="40" cy="26" r="4" fill="${b.trimColor}"/>
    </g>
  </svg>`;
}

/**
 * Generates an inline SVG avatar thumbnail for a Character.
 * @param {typeof CHARACTERS[number]} c
 */
function renderCharacterThumbSvg(c) {
  return `<svg class="board-svg" viewBox="0 0 64 56" aria-hidden="true">
    <circle cx="32" cy="30" r="21" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>
    <rect x="21" y="34" width="22" height="15" rx="6" fill="${c.jacketColor}"/>
    <rect x="21" y="38" width="22" height="4" fill="${c.trimColor}"/>
    <rect x="22" y="15" width="20" height="19" rx="7" fill="${c.skinColor}"/>
    <rect x="21" y="10" width="22" height="9" rx="4" fill="${c.hatColor}"/>
    <rect x="24" y="13" width="16" height="4" rx="2" fill="${c.hatAccent}"/>
    <rect x="25" y="21" width="14" height="4" rx="2" fill="#0f172a"/>
  </svg>`;
}

/**
 * Manages the Subway-style Lobby, Top Bar, ME Garage, Shop, Missions, Events, HUD, and LocalStorage.
 */
export class UIManager {
  constructor(audio, handlers) {
    this.audio = audio;
    this.handlers = handlers;
    this.save = this._loadSave();
    this.audio.setMuted(this.save.muted);

    this.creditedRunCoins = 0;
    this.lastRunDistDelta = 0;
    this.meTab = 'boards';
    this.shopTab = 'offers';
    this.eventTab = 'daily';
    this.previewBoardId = this.save.equippedBoard;
    this.previewCharId = this.save.equippedCharacter;
    this.armedHeadstart = false;
    this.armedScoreBoost = false;
    this.reviveTimerId = null;
    this.lastRunStats = null;
    this.dailyDistanceToastShown = false;
    this.boardChallengeToastShown = false;

    this.els = {
      topBar: document.getElementById('top-bar'),
      topKeys: document.getElementById('top-keys'),
      topCoins: document.getElementById('top-coins'),
      topBoards: document.getElementById('top-boards'),
      topMult: document.getElementById('top-mult'),
      btnTopAddCoins: document.getElementById('btn-top-add-coins'),
      btnTopAddBoards: document.getElementById('btn-top-add-boards'),
      btnTopSettings: document.getElementById('btn-top-settings'),

      homeScreen: document.getElementById('home-screen'),
      homeHighScore: document.getElementById('home-highscore'),
      homeEquippedBoard: document.getElementById('home-equipped-board'),
      homeRewardBubble: document.getElementById('home-reward-bubble'),
      dailyGiftStatus: document.getElementById('daily-gift-status'),
      badgeSideMissions: document.getElementById('badge-side-missions'),
      badgeSideEvents: document.getElementById('badge-side-events'),
      badgeNavMissions: document.getElementById('badge-nav-missions'),
      badgeNavShop: document.getElementById('badge-nav-shop'),
      badgeNavEvents: document.getElementById('badge-nav-events'),
      btnTapPlay: document.getElementById('btn-tap-play'),
      btnSideMissions: document.getElementById('btn-side-missions'),
      btnSideEvents: document.getElementById('btn-side-events'),
      btnFullscreen: document.getElementById('btn-fullscreen'),
      btnFullscreenLabel: document.getElementById('btn-fullscreen-label'),
      btnSideDaily: document.getElementById('btn-side-daily'),
      btnSideMystery: document.getElementById('btn-side-mystery'),
      btnSideBoardPreview: document.getElementById('btn-side-board-preview'),
      btnHomeTourMode: document.getElementById('btn-home-tour-mode'),
      homeTourIcon: document.getElementById('home-tour-icon'),
      homeTourLabel: document.getElementById('home-tour-label'),
      btnPrerunHeadstart: document.getElementById('btn-prerun-headstart'),
      prerunHeadstartSub: document.getElementById('prerun-headstart-sub'),
      btnPrerunScoreBoost: document.getElementById('btn-prerun-scoreboost'),
      prerunScoreboostSub: document.getElementById('prerun-scoreboost-sub'),
      navMissions: document.getElementById('nav-missions'),
      navMe: document.getElementById('nav-me'),
      navShop: document.getElementById('nav-shop'),
      navEvents: document.getElementById('nav-events'),

      meScreen: document.getElementById('me-screen'),
      meStageArea: document.getElementById('me-stage-area'),
      meShowcaseTitle: document.getElementById('me-showcase-title'),
      btnMeCamera: document.getElementById('btn-me-camera'),
      meRotateHint: document.getElementById('me-rotate-hint'),
      meBoardAbilities: document.getElementById('me-board-abilities'),
      btnMePrimary: document.getElementById('btn-me-primary'),
      meFilterBar: document.getElementById('me-filter-bar'),
      meFilterSelect: document.getElementById('me-filter-select'),
      meSearchInput: document.getElementById('me-search-input'),
      meGrid: document.getElementById('me-grid'),
      meTabButtons: [...document.querySelectorAll('#me-screen [role="tab"]')],
      btnMeClose: document.getElementById('btn-me-close'),

      hud: document.getElementById('hud'),
      hudScore: document.getElementById('hud-score'),
      hudMultiplier: document.getElementById('hud-multiplier'),
      hudCoins: document.getElementById('hud-coins'),
      hudBoards: document.getElementById('hud-boards'),
      hudWordPill: document.getElementById('hud-word-pill'),
      hudModePill: document.getElementById('hud-mode-pill'),
      hudPowerUps: document.getElementById('hud-powerups'),
      photoOverlay: document.getElementById('photo-overlay'),
      btnPhotoSnap: document.getElementById('btn-photo-snap'),
      btnPhotoExit: document.getElementById('btn-photo-exit'),
      hudToastRegion: document.getElementById('hud-toast-region'),
      hudPopups: document.getElementById('hud-popups'),
      speedFxLayer: document.getElementById('speed-fx-layer'),
      focusVignette: document.getElementById('focus-vignette'),
      stumbleBanner: document.getElementById('hud-stumble-banner'),
      hudStumbleBar: document.getElementById('hud-stumble-bar'),
      btnPause: document.getElementById('btn-pause'),
      btnHudMute: document.getElementById('btn-hud-mute'),
      btnHudCamera: document.getElementById('btn-hud-camera'),
      btnHudBoard: document.getElementById('btn-hud-board'),
      btnHudFocus: document.getElementById('btn-hud-focus'),
      hudFocusBar: document.getElementById('hud-focus-bar'),
      hudFocusLabel: document.getElementById('hud-focus-label'),
      hudQuickBoosts: document.getElementById('hud-quick-boosts'),
      btnUseHeadstart: document.getElementById('btn-use-headstart'),
      btnUseScoreBoost: document.getElementById('btn-use-scoreboost'),
      hudHeadstartCount: document.getElementById('hud-headstart-count'),
      hudScoreboostCount: document.getElementById('hud-scoreboost-count'),

      shopDialog: document.getElementById('shop-dialog'),
      shopKeys: document.getElementById('shop-keys'),
      shopCoins: document.getElementById('shop-coins'),
      shopBoards: document.getElementById('shop-boards'),
      shopTabButtons: [...document.querySelectorAll('.shop-tab-btn')],
      shopBody: document.getElementById('shop-body'),

      missionsDialog: document.getElementById('missions-dialog'),
      missionsMultVal: document.getElementById('missions-mult-val'),
      missionsList: document.getElementById('missions-list'),

      eventsDialog: document.getElementById('events-dialog'),
      eventTabButtons: [...document.querySelectorAll('.event-tab-btn')],
      eventsList: document.getElementById('events-list'),

      settingsDialog: document.getElementById('settings-dialog'),
      btnSettingsMute: document.getElementById('btn-settings-mute'),
      btnSettingsGhost: document.getElementById('btn-settings-ghost'),
      btnSettingsReducedFx: document.getElementById('btn-settings-reduced-fx'),
      btnSettingsHandedness: document.getElementById('btn-settings-handedness'),
      btnOpenBackup: document.getElementById('btn-open-backup'),
      btnResetSave: document.getElementById('btn-reset-save'),

      backupDialog: document.getElementById('backup-dialog'),
      backupJsonBox: document.getElementById('backup-json-box'),
      backupStatusMsg: document.getElementById('backup-status-msg'),
      btnBackupCopy: document.getElementById('btn-backup-copy'),
      btnBackupDownload: document.getElementById('btn-backup-download'),
      btnBackupImport: document.getElementById('btn-backup-import'),

      rewardDialog: document.getElementById('reward-dialog'),
      rewardIcon: document.getElementById('reward-icon'),
      rewardTitle: document.getElementById('reward-title'),
      rewardDesc: document.getElementById('reward-desc'),

      pauseDialog: document.getElementById('pause-dialog'),
      btnResume: document.getElementById('btn-resume'),
      btnPausePhoto: document.getElementById('btn-pause-photo'),
      btnPauseRestart: document.getElementById('btn-pause-restart'),
      btnPauseMenu: document.getElementById('btn-pause-menu'),

      gameoverDialog: document.getElementById('gameover-dialog'),
      gameoverTitle: document.getElementById('gameover-title'),
      newBestBadge: document.getElementById('new-best-badge'),
      goHighlightWrap: document.getElementById('go-highlight-wrap'),
      goHighlightImg: document.getElementById('go-highlight-img'),
      goHighlightCaption: document.getElementById('go-highlight-caption'),
      goScore: document.getElementById('go-score'),
      goCoins: document.getElementById('go-coins'),
      goDistance: document.getElementById('go-distance'),
      revivePanel: document.getElementById('revive-panel'),
      reviveRingProgress: document.getElementById('revive-ring-progress'),
      reviveCountdownNum: document.getElementById('revive-countdown-num'),
      btnReviveKey: document.getElementById('btn-revive-key'),
      reviveKeyCost: document.getElementById('revive-key-cost'),
      btnReviveCoin: document.getElementById('btn-revive-coin'),
      reviveCoinCost: document.getElementById('revive-coin-cost'),
      btnPlayAgain: document.getElementById('btn-play-again'),
      btnShareCard: document.getElementById('btn-share-card'),
      btnGoMenu: document.getElementById('btn-go-menu'),

      shareDialog: document.getElementById('share-dialog'),
      shareCardCanvas: document.getElementById('share-card-canvas'),
      btnDownloadCard: document.getElementById('btn-download-card'),
      btnNativeShare: document.getElementById('btn-native-share'),
    };

    this.powerUpCards = new Map();

    this._bindEvents();
    this._setupDialogFallback();
    this.refreshAllMenus();
    this._syncMuteButtons();
  }

  _loadSave() {
    const base = createDefaultSave();
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
      if (!raw) return base;
      const p = JSON.parse(raw);
      return {
        ...base,
        highScore: Math.max(0, Number(p.highScore) || 0),
        totalCoins: Math.max(0, Number(p.totalCoins ?? base.totalCoins)),
        keys: Math.max(0, Number(p.keys ?? base.keys)),
        hoverboards: Math.max(0, Number(p.hoverboards ?? base.hoverboards)),
        headstarts: Math.max(0, Number(p.headstarts ?? base.headstarts)),
        scoreBoosters: Math.max(0, Number(p.scoreBoosters ?? base.scoreBoosters)),
        baseMultiplier: Math.min(30, Math.max(1, Number(p.baseMultiplier) || 1)),
        missionTier: Math.max(1, Number(p.missionTier) || 1),
        missions: Array.isArray(p.missions) && p.missions.length === 3 ? p.missions : base.missions,
        upgrades: {
          magnet: Math.min(5, Math.max(1, Number(p.upgrades?.magnet) || 1)),
          jetpack: Math.min(5, Math.max(1, Number(p.upgrades?.jetpack) || 1)),
          sneakers: Math.min(5, Math.max(1, Number(p.upgrades?.sneakers) || 1)),
          multiplier: Math.min(5, Math.max(1, Number(p.upgrades?.multiplier) || 1)),
        },
        ownedBoards: Array.isArray(p.ownedBoards) && p.ownedBoards.length ? p.ownedBoards : ['starboard'],
        equippedBoard: p.equippedBoard || 'starboard',
        unlockedBoardPowers: p.unlockedBoardPowers || {},
        ownedCharacters: Array.isArray(p.ownedCharacters) && p.ownedCharacters.length ? p.ownedCharacters : ['jake'],
        equippedCharacter: p.equippedCharacter || 'jake',
        characterTokens: p.characterTokens && typeof p.characterTokens === 'object' ? p.characterTokens : {},
        unlockedOutfits:
          p.unlockedOutfits && typeof p.unlockedOutfits === 'object'
            ? p.unlockedOutfits
            : { jake: ['default'] },
        equippedOutfits:
          p.equippedOutfits && typeof p.equippedOutfits === 'object'
            ? p.equippedOutfits
            : { jake: 'default' },
        unlockedStickers: Array.isArray(p.unlockedStickers) ? p.unlockedStickers : [],
        claimedAlbums: Array.isArray(p.claimedAlbums) ? p.claimedAlbums : [],
        claimedSeasonTiers: Array.isArray(p.claimedSeasonTiers) ? p.claimedSeasonTiers : [],
        claimedCommunity: Array.isArray(p.claimedCommunity) ? p.claimedCommunity : [],
        seasonXp: Math.max(0, Number(p.seasonXp) || 0),
        activeCity: p.activeCity || 'neon_metro',
        activeRunMode: p.activeRunMode || 'classic',
        modeBestScores: p.modeBestScores && typeof p.modeBestScores === 'object' ? p.modeBestScores : {},
        stats: {
          totalDistance: Number(p.stats?.totalDistance) || 0,
          bestDistance: Number(p.stats?.bestDistance) || 0,
          lifetimeCoins: Number(p.stats?.lifetimeCoins) || 0,
          boardsUsed: Number(p.stats?.boardsUsed) || 0,
          boxesOpened: Number(p.stats?.boxesOpened) || 0,
        },
        claimedEvents: Array.isArray(p.claimedEvents) ? p.claimedEvents : [],
        daily:
          p.daily && p.daily.dateKey === getTodayDateKey()
            ? p.daily
            : generateDailyEvents(getTodayDateKey()),
        lastDailyClaimAt: Number(p.lastDailyClaimAt) || 0,
        welcomeBonusClaimed: Boolean(p.welcomeBonusClaimed),
        ghostOptIn: Boolean(p.ghostOptIn),
        ghostEnabled: Boolean(p.ghostOptIn && p.ghostEnabled),
        reducedScreenFx: Boolean(p.reducedScreenFx),
        leftHandedHud: Boolean(p.leftHandedHud),
        muted: Boolean(p.muted),
      };
    } catch {
      return base;
    }
  }

  _persistSave() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.save));
    } catch {
      // Ignore storage failures
    }
  }

  getEquippedCharacter() {
    const baseChar = CHARACTERS.find((c) => c.id === this.save.equippedCharacter) || CHARACTERS[0];
    const outfitId = this.save.equippedOutfits?.[baseChar.id] || 'default';
    return resolveCharacterAppearance(baseChar, outfitId);
  }

  getResolvedCharacter(charId, outfitId = null) {
    const baseChar = CHARACTERS.find((c) => c.id === charId) || CHARACTERS[0];
    const chosenOutfit = outfitId || this.save.equippedOutfits?.[baseChar.id] || 'default';
    return resolveCharacterAppearance(baseChar, chosenOutfit);
  }

  getEquippedBoard() {
    return BOARDS.find((b) => b.id === this.save.equippedBoard) || BOARDS[0];
  }

  getActiveCity() {
    return WORLD_TOUR_CITIES.find((c) => c.id === this.save.activeCity) || WORLD_TOUR_CITIES[0];
  }

  getActiveRunMode() {
    return RUN_MODES.find((m) => m.id === this.save.activeRunMode) || RUN_MODES[0];
  }

  getPermanentAlbumBonus() {
    let bonus = 0;
    for (const album of COLLECTION_ALBUMS) {
      if (this.save.claimedAlbums?.includes(album.id)) {
        bonus += album.bonusMult || 0;
      }
    }
    return bonus;
  }

  _getAlbumProgress(album) {
    if (album.id === 'album_crew') {
      return { cur: this.save.ownedCharacters.length, goal: album.goalCount };
    }
    if (album.id === 'album_boards') {
      return { cur: this.save.ownedBoards.length, goal: album.goalCount };
    }
    if (album.id === 'album_stickers') {
      return { cur: this.save.unlockedStickers?.length || 0, goal: album.goalCount };
    }
    const trophyPts =
      (this.save.highScore > 0 ? 1 : 0) +
      ((this.save.stats?.boxesOpened || 0) >= 5 ? 1 : 0) +
      (Math.floor((this.save.seasonXp || 0) / 160) >= 3 ? 1 : 0);
    return { cur: trophyPts, goal: album.goalCount };
  }

  unlockSticker(stickerId) {
    if (!this.save.unlockedStickers) this.save.unlockedStickers = [];
    if (this.save.unlockedStickers.includes(stickerId)) return false;
    this.save.unlockedStickers.push(stickerId);
    this._persistSave();
    const stk = COLLECTION_STICKERS.find((s) => s.id === stickerId);
    if (stk) {
      this._showHudToast(`📒 Sticker Unlocked: ${stk.icon} ${stk.name}!`);
    }
    return true;
  }

  grantSeasonXp(amount) {
    const add = Math.max(0, Math.round(amount));
    if (add <= 0) return;
    this.save.seasonXp = (this.save.seasonXp || 0) + add;
  }

  getUnlockedPowersForBoard(boardId) {
    return this.save.unlockedBoardPowers[boardId] || [];
  }

  getUpgradeLevels() {
    return { ...this.save.upgrades };
  }

  getBaseMultiplier() {
    return this.save.baseMultiplier;
  }

  _bindEvents() {
    const startRun = () => {
      this.audio.unlock();
      this.audio.playClick();
      this.creditedRunCoins = 0;
      this.lastRunDistDelta = 0;
      this.dailyDistanceToastShown =
        this.save.daily.dailyDistance.progress >= this.save.daily.dailyDistance.goal;
      this.boardChallengeToastShown =
        this.save.daily.boardChallenge.progress >= this.save.daily.boardChallenge.goal;

      const useHeadstart = this.armedHeadstart && this.save.headstarts > 0;
      const useScoreBoost = this.armedScoreBoost && this.save.scoreBoosters > 0;
      this.armedHeadstart = false;
      this.armedScoreBoost = false;

      this.showHud();
      this.handlers.onStart?.({
        upgradeLevels: this.getUpgradeLevels(),
        baseMultiplier: this.save.baseMultiplier,
        extraCrewBonus: this.getPermanentAlbumBonus(),
        boardPowers: this.getUnlockedPowersForBoard(this.save.equippedBoard),
        character: this.getEquippedCharacter(),
        board: this.getEquippedBoard(),
        wordHunt: this.save.daily.wordHunt,
        ghostEnabled: this.save.ghostEnabled,
        useHeadstart,
        useScoreBoost,
        cityCfg: this.getActiveCity(),
        modeCfg: this.getActiveRunMode(),
        bestDistanceMark: this.save.stats?.bestDistance || 0,
      });
    };

    this.els.btnTapPlay.addEventListener('click', startRun);

    // Pre-run thumb boosters (arm owned booster OR one-tap quick buy!)
    this.els.btnPrerunHeadstart.addEventListener('click', () => {
      this.audio.playClick();
      if (this.save.headstarts > 0) {
        this.armedHeadstart = !this.armedHeadstart;
        this._syncPrerunChips();
      } else if (this.save.totalCoins >= SHOP_PACKS.headstartCost) {
        this.save.totalCoins -= SHOP_PACKS.headstartCost;
        this.save.headstarts += 1;
        this.armedHeadstart = true;
        this._persistSave();
        this.audio.playPowerUp();
        this.refreshAllMenus();
      } else {
        this.openShop('boosts');
      }
    });

    this.els.btnPrerunScoreBoost.addEventListener('click', () => {
      this.audio.playClick();
      if (this.save.scoreBoosters > 0) {
        this.armedScoreBoost = !this.armedScoreBoost;
        this._syncPrerunChips();
      } else if (this.save.totalCoins >= SHOP_PACKS.scoreBoosterCost) {
        this.save.totalCoins -= SHOP_PACKS.scoreBoosterCost;
        this.save.scoreBoosters += 1;
        this.armedScoreBoost = true;
        this._persistSave();
        this.audio.playPowerUp();
        this.refreshAllMenus();
      } else {
        this.openShop('boosts');
      }
    });

    // Top bar actions
    this.els.btnTopAddCoins.addEventListener('click', () => this.openShop('currency'));
    this.els.btnTopAddBoards.addEventListener('click', () => this.openShop('boosts'));
    this.els.btnTopSettings.addEventListener('click', () => {
      this.audio.playClick();
      this.els.settingsDialog.showModal();
    });

    // Home side tiles & bottom nav
    this.els.navMe.addEventListener('click', () => this.openMe('boards'));
    this.els.btnSideBoardPreview.addEventListener('click', () => this.openMe('boards'));
    this.els.navShop.addEventListener('click', () => this.openShop('offers'));
    this.els.btnSideMystery.addEventListener('click', () => this.openShop('offers'));
    this.els.btnSideDaily.addEventListener('click', () => this._claimDailyGift());
    this.els.navMissions.addEventListener('click', () => this.openMissions());
    this.els.btnSideMissions.addEventListener('click', () => this.openMissions());
    this.els.navEvents.addEventListener('click', () => this.openEvents('daily'));
    this.els.btnSideEvents.addEventListener('click', () => this.openEvents('daily'));
    this.els.btnHomeTourMode?.addEventListener('click', () => this.openEvents('modes'));

    this.els.eventTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playClick();
        this.eventTab = btn.dataset.eventTab || 'daily';
        this._renderEventsContent();
      });
    });
    this._setupTabKeyboard(this.els.eventTabButtons, (btn) => {
      this.audio.playClick();
      this.eventTab = btn.dataset.eventTab || 'daily';
      this._renderEventsContent();
    });

    // ME screen controls
    this.els.btnMeClose.addEventListener('click', () => this.closeMe());
    this.els.btnMeCamera.addEventListener('click', () => {
      this.audio.playClick();
      this.handlers.onToggleShowcaseAngle?.();
    });

    // Drag-to-spin on 3D showcase area
    let draggingShowcase = false;
    let lastStageX = 0;
    this.els.meStageArea.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      draggingShowcase = true;
      lastStageX = e.clientX;
      this.els.meRotateHint?.classList.add('is-interacted');
    });
    window.addEventListener('pointermove', (e) => {
      if (!draggingShowcase) return;
      const dx = e.clientX - lastStageX;
      lastStageX = e.clientX;
      this.handlers.onRotateShowcase?.(dx * 0.014);
    });
    window.addEventListener('pointerup', () => {
      draggingShowcase = false;
    });

    this.els.meTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playClick();
        this.meTab = btn.dataset.tab;
        this._renderMeScreen();
      });
    });
    this._setupTabKeyboard(this.els.meTabButtons, (btn) => {
      this.audio.playClick();
      this.meTab = btn.dataset.tab;
      this._renderMeScreen();
    });

    this.els.meFilterSelect.addEventListener('change', () => this._renderMeGrid());
    this.els.meSearchInput.addEventListener('input', () => this._renderMeGrid());
    this.els.btnMePrimary.addEventListener('click', () => this._handleMePrimaryAction());

    // Shop tabs
    this.els.shopTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playClick();
        this.shopTab = btn.dataset.shopTab;
        this._renderShop();
      });
    });
    this._setupTabKeyboard(this.els.shopTabButtons, (btn) => {
      this.audio.playClick();
      this.shopTab = btn.dataset.shopTab;
      this._renderShop();
    });

    // Mute toggles
    const toggleMute = () => {
      this.save.muted = !this.save.muted;
      this.audio.setMuted(this.save.muted);
      if (!this.save.muted) this.audio.playClick();
      this._persistSave();
      this._syncMuteButtons();
    };
    this.els.btnHudMute.addEventListener('click', (e) => {
      e.currentTarget.blur();
      toggleMute();
    });
    this.els.btnSettingsMute.addEventListener('click', toggleMute);

    this.els.btnSettingsGhost.addEventListener('click', () => {
      this.save.ghostOptIn = true;
      this.save.ghostEnabled = !this.save.ghostEnabled;
      this.audio.playClick();
      this._persistSave();
      this._syncMuteButtons();
      this.handlers.onGhostSettingChanged?.(this.save.ghostEnabled);
    });

    this.els.btnSettingsReducedFx?.addEventListener('click', () => {
      this.save.reducedScreenFx = !this.save.reducedScreenFx;
      this.audio.playClick();
      this._persistSave();
      this._syncMuteButtons();
      this.handlers.onReducedFxChanged?.(this.save.reducedScreenFx);
    });

    this.els.btnSettingsHandedness?.addEventListener('click', () => {
      this.save.leftHandedHud = !this.save.leftHandedHud;
      this.audio.playClick();
      this._persistSave();
      this._syncMuteButtons();
    });

    this.els.btnOpenBackup?.addEventListener('click', () => {
      this.audio.playClick();
      if (this.els.backupJsonBox) {
        this.els.backupJsonBox.value = JSON.stringify(this.save, null, 2);
      }
      if (this.els.backupStatusMsg) this.els.backupStatusMsg.textContent = '';
      this.els.settingsDialog.close();
      this.els.backupDialog?.showModal();
    });

    this.els.btnBackupCopy?.addEventListener('click', () => {
      const text = this.els.backupJsonBox?.value || '';
      if (!text) return;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(text)
          .then(() => {
            if (this.els.backupStatusMsg) {
              this.els.backupStatusMsg.textContent = '✅ Backup code copied to clipboard!';
            }
          })
          .catch(() => {
            this.els.backupJsonBox.select();
          });
      } else {
        this.els.backupJsonBox.select();
        if (this.els.backupStatusMsg) {
          this.els.backupStatusMsg.textContent = 'Press Cmd+C / Copy to copy the selected JSON.';
        }
      }
    });

    this.els.btnBackupDownload?.addEventListener('click', () => {
      const text = this.els.backupJsonBox?.value || JSON.stringify(this.save, null, 2);
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `metro-rush-backup-${getTodayDateKey()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (this.els.backupStatusMsg) {
        this.els.backupStatusMsg.textContent = '✅ Downloaded .json backup file!';
      }
    });

    this.els.btnBackupImport?.addEventListener('click', () => {
      try {
        const raw = (this.els.backupJsonBox?.value || '').trim();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.ownedBoards)) {
          throw new Error('Invalid save format');
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        this.save = this._loadSave();
        this.previewBoardId = this.save.equippedBoard;
        this.previewCharId = this.save.equippedCharacter;
        this.audio.setMuted(this.save.muted);
        this._syncMuteButtons();
        this.refreshAllMenus();
        this.handlers.onGhostSettingChanged?.(this.save.ghostEnabled);
        this.handlers.onReducedFxChanged?.(this.save.reducedScreenFx);
        this.handlers.onCityChanged?.(this.getActiveCity());
        this.handlers.onEquipmentChanged?.(
          this.getEquippedCharacter(),
          this.getEquippedBoard(),
          this.save.baseMultiplier,
          this.getUnlockedPowersForBoard(this.save.equippedBoard)
        );
        this.audio.playReward();
        if (this.els.backupStatusMsg) {
          this.els.backupStatusMsg.textContent = '✅ Save imported & restored cleanly!';
        }
      } catch {
        if (this.els.backupStatusMsg) {
          this.els.backupStatusMsg.textContent = '❌ Invalid JSON save code. Check paste and retry.';
        }
      }
    });

    this.els.btnResetSave.addEventListener('click', () => {
      this.save = createDefaultSave();
      this._persistSave();
      this.handlers.onClearGhost?.();
      this.handlers.onGhostSettingChanged?.(this.save.ghostEnabled);
      this.handlers.onReducedFxChanged?.(this.save.reducedScreenFx);
      this.handlers.onCityChanged?.(this.getActiveCity());
      this.previewBoardId = this.save.equippedBoard;
      this.previewCharId = this.save.equippedCharacter;
      this.audio.setMuted(false);
      this._syncMuteButtons();
      this.refreshAllMenus();
      this.handlers.onEquipmentChanged?.(
        this.getEquippedCharacter(),
        this.getEquippedBoard(),
        this.save.baseMultiplier,
        this.getUnlockedPowersForBoard(this.save.equippedBoard)
      );
      this.els.settingsDialog.close();
    });

    // Fullscreen toggle on start screen (gracefully hidden if unsupported)
    const fsSupported = Boolean(
      document.fullscreenEnabled || document.webkitFullscreenEnabled
    );
    if (!fsSupported) {
      this.els.btnFullscreen.hidden = true;
    } else {
      const updateFsLabel = () => {
        const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        this.els.btnFullscreenLabel.textContent = active ? 'Exit Full' : 'Fullscreen';
      };
      this.els.btnFullscreen.addEventListener('click', () => {
        this.audio.playClick();
        const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        if (!active) {
          const el = document.documentElement;
          const req = el.requestFullscreen || el.webkitRequestFullscreen;
          req?.call(el)?.catch?.(() => {});
        } else {
          const exit = document.exitFullscreen || document.webkitExitFullscreen;
          exit?.call(document)?.catch?.(() => {});
        }
      });
      document.addEventListener('fullscreenchange', updateFsLabel);
      document.addEventListener('webkitfullscreenchange', updateFsLabel);
    }

    // In-game HUD actions
    this.els.btnPause.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.handlers.onPause?.();
    });

    this.els.btnHudCamera.addEventListener('click', (e) => {
      e.currentTarget.blur();
      const mode = this.handlers.onCycleCamera?.();
      if (mode) this.els.btnHudCamera.textContent = `📷 ${mode.label}`;
    });

    this.els.btnHudFocus.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.handlers.onActivateFocus?.();
    });

    this.els.btnHudBoard.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.handlers.onActivateHoverboard?.();
    });

    this.els.btnUseHeadstart.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.handlers.onActivateHeadstart?.();
    });

    this.els.btnUseScoreBoost.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.handlers.onActivateScoreBooster?.();
    });

    // Pause dialog
    this.els.btnResume.addEventListener('click', () => {
      this.audio.playClick();
      this.els.pauseDialog.close('resume');
      this.handlers.onResume?.();
    });

    this.els.btnPausePhoto?.addEventListener('click', () => {
      this.audio.playClick();
      this.els.pauseDialog.close('photo');
      if (this.handlers.onEnterPhotoMode?.()) {
        this.els.hud.hidden = true;
        this.els.photoOverlay.hidden = false;
      }
    });

    this.els.btnPhotoSnap?.addEventListener('click', () => {
      this.audio.playReward();
      const url = this.handlers.onCapturePhoto?.();
      if (!url) return;
      const a = document.createElement('a');
      a.href = url;
      a.download = `metro-rush-snapshot-${Date.now()}.png`;
      a.click();
    });

    this.els.btnPhotoExit?.addEventListener('click', () => {
      this.audio.playClick();
      this.els.photoOverlay.hidden = true;
      this.els.hud.hidden = false;
      this.handlers.onExitPhotoMode?.();
      this.els.pauseDialog.showModal();
    });

    this.els.btnPauseRestart.addEventListener('click', () => {
      this.els.pauseDialog.close('restart');
      startRun();
    });

    this.els.btnPauseMenu.addEventListener('click', () => {
      this.audio.playClick();
      this.els.pauseDialog.close('menu');
      this.showHomeScreen();
      this.handlers.onReturnToMenu?.();
    });

    this.els.pauseDialog.addEventListener('cancel', () => {
      this.handlers.onResume?.();
    });

    // Game Over dialog
    this.els.gameoverDialog.addEventListener('cancel', (e) => e.preventDefault());

    this.els.btnReviveKey.addEventListener('click', () => {
      const cost = Number(this.els.btnReviveKey.dataset.cost || 1);
      if (this.save.keys < cost) return;
      this._stopReviveCountdown();
      this.save.keys -= cost;
      this._persistSave();
      this.audio.playClick();
      this.els.gameoverDialog.close('revive');
      this.showHud();
      this.handlers.onRevive?.();
    });

    this.els.btnReviveCoin.addEventListener('click', () => {
      const cost = Number(this.els.btnReviveCoin.dataset.cost || 200);
      if (this.save.totalCoins < cost) return;
      this._stopReviveCountdown();
      this.save.totalCoins -= cost;
      this._persistSave();
      this.audio.playClick();
      this.els.gameoverDialog.close('revive');
      this.showHud();
      this.handlers.onRevive?.();
    });

    this.els.btnPlayAgain.addEventListener('click', () => {
      this._stopReviveCountdown();
      this.els.gameoverDialog.close('again');
      startRun();
    });

    this.els.btnGoMenu.addEventListener('click', () => {
      this._stopReviveCountdown();
      this.audio.playClick();
      this.els.gameoverDialog.close('menu');
      this.showHomeScreen();
      this.handlers.onReturnToMenu?.();
    });

    this.els.btnShareCard.addEventListener('click', () => {
      this.audio.playClick();
      this._openShareCard();
    });

    this.els.btnDownloadCard.addEventListener('click', () => {
      const url = this.els.shareCardCanvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `metro-rush-${this.lastRunStats?.score || 0}.png`;
      a.click();
    });

    this.els.btnNativeShare.addEventListener('click', async () => {
      const s = this.lastRunStats || { score: 0, distance: 0, coins: 0 };
      const text = `I ran ${s.distance}m and scored ${s.score.toLocaleString()} in Metro Rush!`;
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Metro Rush Run', text, url: window.location.href });
          return;
        } catch {
          // Fallback to clipboard
        }
      }
      try {
        await navigator.clipboard?.writeText(text);
        this.els.btnNativeShare.textContent = '✓ Copied!';
        setTimeout(() => {
          this.els.btnNativeShare.textContent = '📤 Share';
        }, 1600);
      } catch {
        // Ignore clipboard denial
      }
    });

    // Reset returnValue & refresh menus when sheets close; animate exits smoothly
    for (const d of [
      this.els.shopDialog,
      this.els.missionsDialog,
      this.els.eventsDialog,
      this.els.settingsDialog,
      this.els.backupDialog,
      this.els.rewardDialog,
      this.els.pauseDialog,
      this.els.gameoverDialog,
      this.els.shareDialog,
    ].filter(Boolean)) {
      d.addEventListener('close', () => {
        d.returnValue = '';
        this.refreshAllMenus();
      });
      if (d !== this.els.gameoverDialog && d !== this.els.pauseDialog) {
        d.addEventListener('cancel', (e) => {
          e.preventDefault();
          closeTopLayer(d);
        });
        d.querySelectorAll('form[method="dialog"] button[type="submit"]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.preventDefault();
            closeTopLayer(d);
          });
        });
      }
    }
  }

  _setupTabKeyboard(tabButtons, onSelect) {
    tabButtons.forEach((btn, idx) => {
      btn.addEventListener('keydown', (e) => {
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabButtons.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabButtons.length - 1;
        if (nextIdx >= 0) {
          e.preventDefault();
          const target = tabButtons[nextIdx];
          target.focus();
          onSelect(target);
        }
      });
    });
  }

  _setupDialogFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const d of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      d.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, d);
      });
      d.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, d)) d.close();
      });
    }
  }

  _syncMuteButtons() {
    const muted = this.save.muted;
    this.els.btnHudMute.setAttribute('aria-pressed', String(muted));
    this.els.btnHudMute.classList.toggle('is-muted', muted);
    this.els.btnSettingsMute.textContent = muted ? 'Sound Effects: OFF' : 'Sound Effects: ON';
    this.els.btnSettingsGhost.textContent = this.save.ghostEnabled
      ? 'Ghost PB Runner: ON'
      : 'Ghost PB Runner: OFF';
    if (this.els.btnSettingsReducedFx) {
      this.els.btnSettingsReducedFx.textContent = this.save.reducedScreenFx
        ? 'Shake & Flash: REDUCED'
        : 'Shake & Flash: FULL';
    }
    if (this.els.btnSettingsHandedness) {
      this.els.btnSettingsHandedness.textContent = this.save.leftHandedHud
        ? 'HUD Layout: Left-Handed'
        : 'HUD Layout: Right-Handed';
    }
    this.els.hud?.classList.toggle('hud-left-handed', Boolean(this.save.leftHandedHud));
  }

  _syncPrerunChips() {
    const hs = this.save.headstarts || 0;
    const sb = this.save.scoreBoosters || 0;

    this.els.btnPrerunHeadstart.classList.toggle('is-armed', this.armedHeadstart && hs > 0);
    this.els.prerunHeadstartSub.textContent =
      hs > 0
        ? this.armedHeadstart
          ? `Armed ✓ (x${hs})`
          : `x${hs} · Tap to Arm`
        : `Buy ${SHOP_PACKS.headstartCost} 🪙`;

    this.els.btnPrerunScoreBoost.classList.toggle('is-armed', this.armedScoreBoost && sb > 0);
    this.els.prerunScoreboostSub.textContent =
      sb > 0
        ? this.armedScoreBoost
          ? `Armed ✓ (x${sb})`
          : `x${sb} · Tap to Arm`
        : `Buy ${SHOP_PACKS.scoreBoosterCost} 🪙`;
  }

  refreshAllMenus() {
    const totalBaseMult = this.save.baseMultiplier + this.getPermanentAlbumBonus();
    this.els.topKeys.textContent = this.save.keys.toLocaleString();
    this.els.topCoins.textContent = this.save.totalCoins.toLocaleString();
    this.els.topBoards.textContent = this.save.hoverboards.toLocaleString();
    this.els.topMult.textContent = `x${totalBaseMult}`;
    this.els.homeHighScore.textContent = this.save.highScore.toLocaleString();
    this.els.homeEquippedBoard.textContent = this.getEquippedBoard().name;

    const activeCity = this.getActiveCity();
    const activeMode = this.getActiveRunMode();
    if (this.els.homeTourIcon) this.els.homeTourIcon.textContent = activeCity.icon;
    if (this.els.homeTourLabel) {
      this.els.homeTourLabel.textContent =
        activeMode.id === 'classic' ? activeCity.name.split(' ')[0] : activeMode.name.split(' ')[0];
    }
    this._syncPrerunChips();

    // Actionable red notification pills ONLY (completed claims or ready rewards — never static nagging counts!)
    const completedMissions = this.save.missions.filter((m) => m.completed).length;
    const missionActionable = completedMissions === 3 ? 1 : 0;
    this.els.badgeSideMissions.textContent = String(missionActionable);
    this.els.badgeNavMissions.textContent = String(missionActionable);
    this.els.badgeSideMissions.hidden = missionActionable === 0;
    this.els.badgeNavMissions.hidden = missionActionable === 0;

    const dailyReady = this._isDailyGiftReady();
    this.els.dailyGiftStatus.textContent = dailyReady ? 'READY!' : 'COOLDOWN';

    const claimableEvents = this._getClaimableEventCount();
    this.els.badgeSideEvents.textContent = String(claimableEvents);
    this.els.badgeNavEvents.textContent = String(claimableEvents);
    this.els.badgeSideEvents.hidden = claimableEvents === 0;
    this.els.badgeNavEvents.hidden = claimableEvents === 0;

    const anyRewardReady = dailyReady || claimableEvents > 0 || missionActionable > 0;
    this.els.homeRewardBubble.hidden = !anyRewardReady;
    this.els.badgeNavShop.hidden = !(dailyReady || !this.save.welcomeBonusClaimed);
  }

  _isDailyGiftReady() {
    return Date.now() - this.save.lastDailyClaimAt >= SHOP_PACKS.dailyGiftCooldownMs;
  }

  _getClaimableEventCount() {
    let count = 0;
    for (const ev of EVENTS_CATALOG) {
      if (this.save.claimedEvents.includes(ev.id)) continue;
      if ((this.save.stats[ev.statKey] || 0) >= ev.goal) count++;
    }
    const { wordHunt, dailyDistance, boardChallenge } = this.save.daily || {};
    if (wordHunt && !wordHunt.claimed && wordHunt.collected?.every(Boolean)) count++;
    if (dailyDistance && !dailyDistance.claimed && dailyDistance.progress >= dailyDistance.goal) {
      count++;
    }
    if (boardChallenge && !boardChallenge.claimed && boardChallenge.progress >= boardChallenge.goal) {
      count++;
    }
    for (const cm of COMMUNITY_MILESTONES) {
      if (this.save.claimedCommunity?.includes(cm.id)) continue;
      const val = cm.baseSimulated + Math.floor(this.save.stats?.[cm.statKey] || 0);
      if (val >= cm.goal) count++;
    }
    for (const tier of SEASON_PASS_TIERS) {
      if (this.save.claimedSeasonTiers?.includes(tier.tier)) continue;
      if ((this.save.seasonXp || 0) >= tier.xpRequired) count++;
    }
    return count;
  }

  // --- Screen Transitions ---
  showHomeScreen() {
    this.els.hud.hidden = true;
    if (this.els.photoOverlay) this.els.photoOverlay.hidden = true;
    this.els.focusVignette.hidden = true;
    this.els.hudPopups.replaceChildren();
    this.els.meScreen.hidden = true;
    this.els.topBar.hidden = false;
    this.els.homeScreen.hidden = false;
    this.refreshAllMenus();
  }

  showHud() {
    this.els.homeScreen.hidden = true;
    this.els.meScreen.hidden = true;
    this.els.topBar.hidden = true;
    this.els.hud.hidden = false;
    if (this.els.photoOverlay) this.els.photoOverlay.hidden = true;
    this.els.focusVignette.hidden = true;
    this.els.hudPopups.replaceChildren();
    this.els.hudToastRegion.replaceChildren();
    this.els.hudBoards.textContent = String(this.save.hoverboards);
    this.els.btnHudBoard.disabled = this.save.hoverboards <= 0;
    this.els.stumbleBanner.hidden = true;
    this._renderHudWordPill();
  }

  _renderHudWordPill() {
    const wh = this.save.daily?.wordHunt;
    if (!wh || wh.claimed) {
      this.els.hudWordPill.hidden = true;
      return;
    }
    this.els.hudWordPill.hidden = false;
    this.els.hudWordPill.innerHTML = wh.word
      .split('')
      .map(
        (ch, i) =>
          `<span class="word-chip ${wh.collected?.[i] ? 'is-got' : ''}">${ch}</span>`
      )
      .join('');
  }

  openMe(tab = 'boards') {
    this.audio.playClick();
    this.meTab = tab;
    this.previewBoardId = this.save.equippedBoard;
    this.previewCharId = this.save.equippedCharacter;
    this.els.meSearchInput.value = '';
    this.els.meFilterSelect.value = 'default';
    this.els.homeScreen.hidden = true;
    this.els.meScreen.hidden = false;
    this._renderMeScreen();
  }

  closeMe() {
    this.audio.playClick();
    this.els.meScreen.hidden = true;
    this.els.homeScreen.hidden = false;
    this.handlers.onShowcaseClosed?.(
      this.getEquippedCharacter(),
      this.getEquippedBoard(),
      this.save.baseMultiplier,
      this.getUnlockedPowersForBoard(this.save.equippedBoard)
    );
    this.refreshAllMenus();
  }

  _renderMeScreen() {
    this.els.meTabButtons.forEach((btn) => {
      const selected = btn.dataset.tab === this.meTab;
      btn.setAttribute('aria-selected', String(selected));
    });

    const isCatalogTab = this.meTab === 'boards' || this.meTab === 'characters';
    this.els.meFilterBar.hidden = !isCatalogTab;
    this.els.btnMePrimary.hidden = !isCatalogTab;
    this.els.meBoardAbilities.hidden = !(this.meTab === 'boards' || this.meTab === 'characters');

    const charCfg =
      CHARACTERS.find((c) => c.id === this.previewCharId) || this.getEquippedCharacter();
    const boardCfg = BOARDS.find((b) => b.id === this.previewBoardId) || this.getEquippedBoard();
    const resolvedPreviewChar = resolveCharacterAppearance(
      charCfg,
      this.save.equippedOutfits?.[charCfg.id] || 'default'
    );

    if (this.meTab === 'boards') {
      this.els.meShowcaseTitle.textContent = boardCfg.name;
      this.handlers.onShowcaseUpdate?.(this.getEquippedCharacter(), boardCfg, true);
      this._renderBoardAbilitySlots(boardCfg);
      this._updateMePrimaryButtonForBoard(boardCfg);
    } else if (this.meTab === 'characters') {
      this.els.meShowcaseTitle.textContent = resolvedPreviewChar.name;
      this.handlers.onShowcaseUpdate?.(resolvedPreviewChar, boardCfg, false);
      this._renderCharacterOutfitSlots(charCfg);
      this._updateMePrimaryButtonForChar(charCfg);
    } else if (this.meTab === 'upgrades') {
      this.els.meShowcaseTitle.textContent = 'Power-Up Upgrades';
      this.handlers.onShowcaseUpdate?.(this.getEquippedCharacter(), this.getEquippedBoard(), false);
    } else {
      this.els.meShowcaseTitle.textContent = 'Collections & Albums';
      this.handlers.onShowcaseUpdate?.(this.getEquippedCharacter(), this.getEquippedBoard(), true);
    }

    this._renderMeGrid();
  }

  _renderCharacterOutfitSlots(charCfg) {
    this.els.meBoardAbilities.replaceChildren();
    const isOwned = this.save.ownedCharacters.includes(charCfg.id);
    const unlockedList = this.save.unlockedOutfits?.[charCfg.id] || ['default'];
    const equippedOutfit = this.save.equippedOutfits?.[charCfg.id] || 'default';

    if (!isOwned && charCfg.tokenCost > 0) {
      const tokensHave = this.save.characterTokens?.[charCfg.id] || 0;
      const tokBtn = document.createElement('button');
      tokBtn.type = 'button';
      tokBtn.className = `ability-slot-btn ${tokensHave >= charCfg.tokenCost ? 'is-unlocked' : 'is-locked'}`;
      tokBtn.title = `Collect ${charCfg.tokenCost} ${charCfg.name} Tokens from Mystery Boxes to unlock!`;
      tokBtn.innerHTML = `<span>${charCfg.tokenIcon || '🪙'}</span><span>${tokensHave}/${charCfg.tokenCost} Tokens</span>`;
      tokBtn.addEventListener('click', () => {
        if (tokensHave >= charCfg.tokenCost) {
          this.save.characterTokens[charCfg.id] = tokensHave - charCfg.tokenCost;
          this.save.ownedCharacters.push(charCfg.id);
          this.save.equippedCharacter = charCfg.id;
          if (!this.save.unlockedOutfits) this.save.unlockedOutfits = {};
          this.save.unlockedOutfits[charCfg.id] = ['default'];
          this._persistSave();
          this.audio.playReward();
          this.refreshAllMenus();
          this._renderMeScreen();
        } else {
          this._showReward(
            charCfg.tokenIcon || '📦',
            `${charCfg.name} Tokens`,
            `You have ${tokensHave}/${charCfg.tokenCost} tokens. Open Mystery Boxes to find more!`
          );
        }
      });
      this.els.meBoardAbilities.appendChild(tokBtn);
    }

    for (const outfit of charCfg.outfits || [{ id: 'default', name: 'Original', freeDefault: true }]) {
      const hasOutfit = outfit.freeDefault || unlockedList.includes(outfit.id);
      const isSelected = equippedOutfit === outfit.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ability-slot-btn ${hasOutfit ? 'is-unlocked' : 'is-locked'}`;
      btn.innerHTML = hasOutfit
        ? `<span>${isSelected ? '✨' : '👕'}</span><span>${outfit.name}${isSelected ? ' ✓' : ''}</span>`
        : `<span>👕</span><span>${outfit.name} 🔒 ${outfit.priceKeys}🔑</span>`;

      btn.addEventListener('click', () => {
        if (!isOwned) {
          this._showReward('🧢', 'Character Locked', `Unlock ${charCfg.name} first to equip outfits!`);
          return;
        }
        if (hasOutfit) {
          if (!this.save.equippedOutfits) this.save.equippedOutfits = {};
          this.save.equippedOutfits[charCfg.id] = outfit.id;
          this._persistSave();
          this.audio.playClick();
          this._renderMeScreen();
          return;
        }
        if (this.save.keys < outfit.priceKeys) {
          this._showReward('🔑', 'Need More Keys', `You need ${outfit.priceKeys} Keys to unlock ${outfit.name}.`);
          return;
        }
        this.save.keys -= outfit.priceKeys;
        if (!this.save.unlockedOutfits) this.save.unlockedOutfits = {};
        if (!this.save.unlockedOutfits[charCfg.id]) {
          this.save.unlockedOutfits[charCfg.id] = ['default'];
        }
        this.save.unlockedOutfits[charCfg.id].push(outfit.id);
        if (!this.save.equippedOutfits) this.save.equippedOutfits = {};
        this.save.equippedOutfits[charCfg.id] = outfit.id;
        this._persistSave();
        this.audio.playReward();
        this.refreshAllMenus();
        this._renderMeScreen();
      });

      this.els.meBoardAbilities.appendChild(btn);
    }
  }

  _renderBoardAbilitySlots(board) {
    this.els.meBoardAbilities.replaceChildren();
    const isOwned = this.save.ownedBoards.includes(board.id);
    const unlocked = this.getUnlockedPowersForBoard(board.id);

    // Base board slot
    const baseBtn = document.createElement('button');
    baseBtn.type = 'button';
    baseBtn.className = 'ability-slot-btn is-unlocked';
    baseBtn.innerHTML = `<span>🛹</span><span>Base</span>`;
    this.els.meBoardAbilities.appendChild(baseBtn);

    board.abilities.forEach((ab) => {
      const info = BOARD_ABILITIES[ab.id];
      const hasPower = unlocked.includes(ab.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ability-slot-btn ${hasPower ? 'is-unlocked' : 'is-locked'}`;
      btn.title = info.desc;
      btn.innerHTML = hasPower
        ? `<span>${info.icon}</span><span>${info.name} ✓</span>`
        : `<span>${info.icon}</span><span>🔒 ${ab.keyCost} 🔑</span>`;

      btn.addEventListener('click', () => {
        if (!isOwned) {
          this._showReward('🛹', 'Board Locked', `Unlock ${board.name} first to unlock ${info.name}!`);
          return;
        }
        if (hasPower) {
          this._showReward(info.icon, info.name, `${info.desc} (Active when riding ${board.name}!)`);
          return;
        }
        if (this.save.keys < ab.keyCost) {
          this._showReward('🔑', 'Need More Keys', `You need ${ab.keyCost} Keys to unlock ${info.name}.`);
          return;
        }
        this.save.keys -= ab.keyCost;
        if (!this.save.unlockedBoardPowers[board.id]) {
          this.save.unlockedBoardPowers[board.id] = [];
        }
        this.save.unlockedBoardPowers[board.id].push(ab.id);
        this._persistSave();
        this.audio.playReward();
        this.refreshAllMenus();
        this._renderMeScreen();
      });

      this.els.meBoardAbilities.appendChild(btn);
    });
  }

  _updateMePrimaryButtonForBoard(board) {
    const owned = this.save.ownedBoards.includes(board.id);
    const equipped = this.save.equippedBoard === board.id;
    const btn = this.els.btnMePrimary;
    btn.classList.toggle('is-selected', equipped);

    if (equipped) {
      btn.textContent = 'EQUIPPED ✓';
      btn.disabled = true;
    } else if (owned) {
      btn.textContent = 'EQUIP BOARD';
      btn.disabled = false;
    } else if (board.priceKeys > 0) {
      btn.textContent = `UNLOCK ${board.priceKeys} 🔑`;
      btn.disabled = this.save.keys < board.priceKeys;
    } else {
      btn.textContent = `BUY ${board.priceCoins.toLocaleString()} 🪙`;
      btn.disabled = this.save.totalCoins < board.priceCoins;
    }
  }

  _updateMePrimaryButtonForChar(charCfg) {
    const owned = this.save.ownedCharacters.includes(charCfg.id);
    const equipped = this.save.equippedCharacter === charCfg.id;
    const tokensHave = this.save.characterTokens?.[charCfg.id] || 0;
    const tokenReady = !owned && charCfg.tokenCost > 0 && tokensHave >= charCfg.tokenCost;
    const btn = this.els.btnMePrimary;
    btn.classList.toggle('is-selected', equipped);

    if (equipped) {
      btn.textContent = 'EQUIPPED ✓';
      btn.disabled = true;
    } else if (owned) {
      btn.textContent = 'SELECT RUNNER';
      btn.disabled = false;
    } else if (tokenReady) {
      btn.textContent = `CLAIM (${charCfg.tokenIcon || '🪙'} ${tokensHave}/${charCfg.tokenCost})`;
      btn.disabled = false;
    } else if (charCfg.priceKeys > 0) {
      btn.textContent = `UNLOCK ${charCfg.priceKeys} 🔑`;
      btn.disabled = this.save.keys < charCfg.priceKeys;
    } else {
      btn.textContent = `BUY ${charCfg.priceCoins.toLocaleString()} 🪙`;
      btn.disabled = this.save.totalCoins < charCfg.priceCoins;
    }
  }

  _handleMePrimaryAction() {
    if (this.meTab === 'boards') {
      const board = BOARDS.find((b) => b.id === this.previewBoardId);
      if (!board) return;
      if (this.save.ownedBoards.includes(board.id)) {
        this.save.equippedBoard = board.id;
        this.audio.playClick();
      } else if (board.priceKeys > 0 && this.save.keys >= board.priceKeys) {
        this.save.keys -= board.priceKeys;
        this.save.ownedBoards.push(board.id);
        this.save.equippedBoard = board.id;
        this.audio.playReward();
      } else if (board.priceCoins >= 0 && this.save.totalCoins >= board.priceCoins) {
        this.save.totalCoins -= board.priceCoins;
        this.save.ownedBoards.push(board.id);
        this.save.equippedBoard = board.id;
        this.audio.playReward();
      }
      this._persistSave();
      this.refreshAllMenus();
      this._renderMeScreen();
    } else if (this.meTab === 'characters') {
      const ch = CHARACTERS.find((c) => c.id === this.previewCharId);
      if (!ch) return;
      const tokensHave = this.save.characterTokens?.[ch.id] || 0;
      const tokenReady = !this.save.ownedCharacters.includes(ch.id) && ch.tokenCost > 0 && tokensHave >= ch.tokenCost;
      if (this.save.ownedCharacters.includes(ch.id)) {
        this.save.equippedCharacter = ch.id;
        this.audio.playClick();
      } else if (tokenReady) {
        this.save.characterTokens[ch.id] = tokensHave - ch.tokenCost;
        this.save.ownedCharacters.push(ch.id);
        this.save.equippedCharacter = ch.id;
        this.audio.playReward();
      } else if (ch.priceKeys > 0 && this.save.keys >= ch.priceKeys) {
        this.save.keys -= ch.priceKeys;
        this.save.ownedCharacters.push(ch.id);
        this.save.equippedCharacter = ch.id;
        this.audio.playReward();
      } else if (this.save.totalCoins >= ch.priceCoins) {
        this.save.totalCoins -= ch.priceCoins;
        this.save.ownedCharacters.push(ch.id);
        this.save.equippedCharacter = ch.id;
        this.audio.playReward();
      }
      this._persistSave();
      this.refreshAllMenus();
      this._renderMeScreen();
    }
  }

  _renderMeGrid() {
    this.els.meGrid.replaceChildren();
    const q = this.els.meSearchInput.value.trim().toLowerCase();
    const filter = this.els.meFilterSelect.value;

    if (this.meTab === 'boards') {
      const items = BOARDS.filter((b) => {
        if (q && !b.name.toLowerCase().includes(q)) return false;
        if (filter === 'owned') return this.save.ownedBoards.includes(b.id);
        if (filter === 'powers') return this.getUnlockedPowersForBoard(b.id).length > 0;
        return true;
      });

      for (const b of items) {
        const owned = this.save.ownedBoards.includes(b.id);
        const equipped = this.save.equippedBoard === b.id;
        const previewed = this.previewBoardId === b.id;
        const affordable =
          !owned &&
          (b.priceKeys > 0 ? this.save.keys >= b.priceKeys : this.save.totalCoins >= b.priceCoins);

        const card = document.createElement('button');
        card.type = 'button';
        card.className = `product-card ${previewed ? 'is-previewed' : ''} ${
          equipped ? 'is-equipped' : owned ? 'is-owned' : affordable ? 'is-affordable' : 'is-locked'
        }`;

        const unlockedPowers = this.getUnlockedPowersForBoard(b.id);
        const perksSummary = b.abilities
          .map((a) => {
            const info = BOARD_ABILITIES[a.id];
            const has = unlockedPowers.includes(a.id);
            return `${info?.icon || '★'} ${info?.name || a.id}${has ? '✓' : ''}`;
          })
          .join(' · ');

        const priceLabel = owned
          ? equipped
            ? 'EQUIPPED'
            : 'OWNED'
          : b.priceKeys > 0
            ? `🔒 ${b.priceKeys} 🔑`
            : `${affordable ? '✨ ' : '🔒 '}${b.priceCoins.toLocaleString()} 🪙`;

        card.innerHTML = `
          ${equipped ? '<span class="card-equipped-pill">EQUIPPED</span>' : ''}
          <div class="board-thumb">${renderBoardThumbSvg(b)}</div>
          <span class="product-name">${b.name}</span>
          <span class="card-perks">${perksSummary}</span>
          <span class="product-price">${priceLabel}</span>
        `;
        card.addEventListener('click', () => {
          this.audio.playClick();
          this.previewBoardId = b.id;
          this._renderMeScreen();
        });
        this.els.meGrid.appendChild(card);
      }
      return;
    }

    if (this.meTab === 'characters') {
      const items = CHARACTERS.filter((c) => {
        if (q && !c.name.toLowerCase().includes(q)) return false;
        if (filter === 'owned') return this.save.ownedCharacters.includes(c.id);
        return true;
      });

      for (const c of items) {
        const owned = this.save.ownedCharacters.includes(c.id);
        const equipped = this.save.equippedCharacter === c.id;
        const previewed = this.previewCharId === c.id;
        const tokensHave = this.save.characterTokens?.[c.id] || 0;
        const tokenReady = !owned && c.tokenCost > 0 && tokensHave >= c.tokenCost;
        const affordable =
          !owned &&
          (tokenReady || (c.priceKeys > 0 ? this.save.keys >= c.priceKeys : this.save.totalCoins >= c.priceCoins));
        const resolved = resolveCharacterAppearance(c, this.save.equippedOutfits?.[c.id] || 'default');

        const card = document.createElement('button');
        card.type = 'button';
        card.className = `product-card ${previewed ? 'is-previewed' : ''} ${
          equipped ? 'is-equipped' : owned ? 'is-owned' : affordable ? 'is-affordable' : 'is-locked'
        }`;

        const tokenSub =
          !owned && c.tokenCost > 0
            ? `${c.tokenIcon || '🪙'} ${Math.min(c.tokenCost, tokensHave)}/${c.tokenCost} Tokens`
            : `${(c.outfits?.length || 1)} Outfit(s)`;

        const priceLabel = owned
          ? equipped
            ? 'EQUIPPED'
            : 'OWNED'
          : tokenReady
            ? `${c.tokenIcon} FREE TOKEN!`
            : c.priceKeys > 0
              ? `🔒 ${c.priceKeys} 🔑`
              : `${affordable ? '✨ ' : '🔒 '}${c.priceCoins.toLocaleString()} 🪙`;

        card.innerHTML = `
          ${equipped ? '<span class="card-equipped-pill">EQUIPPED</span>' : ''}
          <div class="board-thumb">${renderCharacterThumbSvg(resolved)}</div>
          <span class="product-name">${c.name}</span>
          <span class="card-perks">${tokenSub}</span>
          <span class="product-price">${priceLabel}</span>
        `;
        card.addEventListener('click', () => {
          this.audio.playClick();
          this.previewCharId = c.id;
          this._renderMeScreen();
        });
        this.els.meGrid.appendChild(card);
      }
      return;
    }

    if (this.meTab === 'upgrades') {
      const list = document.createElement('div');
      list.className = 'me-upgrade-list';
      for (const key of ['jetpack', 'sneakers', 'magnet', 'multiplier']) {
        const cfg = POWERUP_CONFIG[key];
        const lvl = this.save.upgrades[key];
        const isMax = lvl >= cfg.maxLevel;
        const curDur = cfg.baseDuration + (lvl - 1) * cfg.stepDuration;
        const cost = isMax ? 0 : cfg.upgradeCosts[lvl - 1];

        const row = document.createElement('div');
        row.className = 'me-upgrade-card';

        const pipsHtml = Array.from({ length: cfg.maxLevel }, (_, idx) =>
          `<span class="upgrade-pip ${idx < lvl ? 'is-filled' : ''}"></span>`
        ).join('');

        row.innerHTML = `
          <div>
            <div class="product-name">${cfg.icon} ${cfg.name} — Lv ${lvl}/${cfg.maxLevel} (${curDur}s)</div>
            <div class="upgrade-pips">${pipsHtml}</div>
          </div>
        `;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pill-action-btn';
        btn.style.inlineSize = 'auto';
        btn.textContent = isMax ? 'MAX' : `${cost.toLocaleString()} 🪙`;
        btn.disabled = isMax || this.save.totalCoins < cost;
        btn.addEventListener('click', () => {
          if (isMax || this.save.totalCoins < cost) return;
          this.save.totalCoins -= cost;
          this.save.upgrades[key] += 1;
          this._persistSave();
          this.audio.playReward();
          this.refreshAllMenus();
          this._renderMeGrid();
        });
        row.appendChild(btn);
        list.appendChild(row);
      }
      this.els.meGrid.appendChild(list);
      return;
    }

    // Collections & Sticker Book tab
    const list = document.createElement('div');
    list.className = 'me-upgrade-list';

    for (const album of COLLECTION_ALBUMS) {
      const { cur, goal } = this._getAlbumProgress(album);
      const claimed = this.save.claimedAlbums?.includes(album.id);
      const ready = !claimed && cur >= goal;

      const card = document.createElement('div');
      card.className = 'me-upgrade-card';
      card.innerHTML = `
        <div>
          <div class="product-name">${album.icon} ${album.name} (${Math.min(goal, cur)}/${goal})</div>
          <div class="card-sub-desc">${album.desc} · <strong>${album.rewardText}</strong></div>
        </div>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-action-btn';
      btn.style.inlineSize = 'auto';
      btn.textContent = claimed ? 'DONE ✓' : ready ? 'CLAIM' : `${Math.min(goal, cur)}/${goal}`;
      btn.disabled = !ready;
      btn.addEventListener('click', () => {
        if (!ready) return;
        if (!this.save.claimedAlbums) this.save.claimedAlbums = [];
        this.save.claimedAlbums.push(album.id);
        this.save.keys += album.rewardKeys || 0;
        this.save.totalCoins += album.rewardCoins || 0;
        this._persistSave();
        this.refreshAllMenus();
        this._renderMeGrid();
        this._showReward(album.icon, `${album.name} Complete!`, album.rewardText);
      });
      card.appendChild(btn);
      list.appendChild(card);
    }

    const stickerWrap = document.createElement('div');
    stickerWrap.className = 'me-upgrade-card';
    stickerWrap.style.flexDirection = 'column';
    stickerWrap.style.alignItems = 'stretch';
    stickerWrap.innerHTML = `
      <div class="product-name" style="margin-bottom:0.45rem;">📒 Event &amp; Track Stickers (${this.save.unlockedStickers?.length || 0}/${COLLECTION_STICKERS.length})</div>
    `;
    const grid = document.createElement('div');
    grid.className = 'sticker-grid';
    for (const s of COLLECTION_STICKERS) {
      const got = this.save.unlockedStickers?.includes(s.id);
      const chip = document.createElement('div');
      chip.className = `sticker-chip ${got ? 'is-got' : ''}`;
      chip.title = s.source;
      chip.innerHTML = `<span style="font-size:1.35rem;">${got ? s.icon : '❔'}</span><span>${got ? s.name : s.source}</span>`;
      grid.appendChild(chip);
    }
    stickerWrap.appendChild(grid);
    list.appendChild(stickerWrap);

    this.els.meGrid.appendChild(list);
  }

  // --- SHOP (Screenshots 2 & 3) ---
  openShop(tab = 'offers') {
    this.audio.playClick();
    this.shopTab = tab;
    this._renderShop();
    if (!this.els.shopDialog.open) {
      this.els.shopDialog.showModal();
    }
  }

  _renderShop() {
    this.els.shopKeys.textContent = this.save.keys.toLocaleString();
    this.els.shopCoins.textContent = this.save.totalCoins.toLocaleString();
    this.els.shopBoards.textContent = this.save.hoverboards.toLocaleString();

    this.els.shopTabButtons.forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.shopTab === this.shopTab));
    });

    this.els.shopBody.replaceChildren();

    if (this.shopTab === 'offers') {
      const banner = document.createElement('div');
      banner.className = 'shop-section-bar';
      banner.textContent = 'Special Offers';
      this.els.shopBody.appendChild(banner);

      // Mystery Box Mania progress banner
      const maniaCount = this.save.stats.boxesOpened % 10;
      const mania = document.createElement('div');
      mania.className = 'shop-mania-banner';
      mania.innerHTML = `
        <div>
          <div style="font-weight:900;font-size:1rem;">Mystery Box Mania!</div>
          <div style="font-size:0.78rem;opacity:0.9;">Open 10 boxes for a +5 Keys bonus! (${maniaCount}/10)</div>
        </div>
        <div style="font-size:2rem;">📦</div>
      `;
      this.els.shopBody.appendChild(mania);

      const grid3 = document.createElement('div');
      grid3.className = 'shop-cards-3';

      // Daily Gift
      const dailyReady = this._isDailyGiftReady();
      grid3.appendChild(
        this._makeShopCard({
          emoji: '🎁',
          title: 'Daily Gift',
          desc: dailyReady ? 'Free bonus pack!' : 'Ready again soon',
          gold: true,
          btnLabel: dailyReady ? 'CLAIM FREE' : 'CLAIMED',
          disabled: !dailyReady,
          onClick: () => this._claimDailyGift(),
        })
      );

      // Mystery Box (500 Coins)
      grid3.appendChild(
        this._makeShopCard({
          emoji: '📦',
          title: 'Mystery Box',
          desc: 'Coins, Boards & Boosts',
          popular: true,
          btnLabel: `${SHOP_PACKS.mysteryBoxCost} 🪙`,
          disabled: this.save.totalCoins < SHOP_PACKS.mysteryBoxCost,
          onClick: () => this._openMysteryBox('coin'),
        })
      );

      // Token Box (6 Keys)
      grid3.appendChild(
        this._makeShopCard({
          emoji: '🗝️',
          title: 'Token Box',
          desc: 'Big jackpots & Boosts',
          btnLabel: `${SHOP_PACKS.tokenBoxCost} 🔑`,
          disabled: this.save.keys < SHOP_PACKS.tokenBoxCost,
          onClick: () => this._openMysteryBox('key'),
        })
      );

      this.els.shopBody.appendChild(grid3);

      // Surfer Bundle
      const bundleHeader = document.createElement('div');
      bundleHeader.className = 'shop-section-bar';
      bundleHeader.textContent = 'Surfer Pack Bundle';
      this.els.shopBody.appendChild(bundleHeader);

      const bundleGrid = document.createElement('div');
      bundleGrid.className = 'shop-cards-3';
      bundleGrid.appendChild(
        this._makeShopCard({
          emoji: '🎒',
          title: 'Surfer Pack',
          desc: '5 Boards + 2 Boosts + 1 Headstart',
          popular: true,
          btnLabel: '1,400 🪙',
          disabled: this.save.totalCoins < 1400,
          onClick: () => {
            if (this.save.totalCoins < 1400) return;
            this.save.totalCoins -= 1400;
            this.save.hoverboards += 5;
            this.save.scoreBoosters += 2;
            this.save.headstarts += 1;
            this._persistSave();
            this._renderShop();
            this._showReward('🎒', 'Surfer Pack Opened!', '+5 Hoverboards, +2 Score Boosters, and +1 Headstart!');
          },
        })
      );
      this.els.shopBody.appendChild(bundleGrid);
      return;
    }

    if (this.shopTab === 'boosts') {
      const h = document.createElement('div');
      h.className = 'shop-section-bar';
      h.textContent = 'Hoverboards & Run Boosts';
      this.els.shopBody.appendChild(h);

      const grid = document.createElement('div');
      grid.className = 'shop-cards-3';
      grid.append(
        this._makeShopCard({
          emoji: '🛹',
          title: 'Hoverboard',
          desc: '1-hit crash shield',
          btnLabel: `${SHOP_PACKS.boardSingleCost} 🪙`,
          disabled: this.save.totalCoins < SHOP_PACKS.boardSingleCost,
          onClick: () => this._buyItem(SHOP_PACKS.boardSingleCost, 0, () => {
            this.save.hoverboards += 1;
          }),
        }),
        this._makeShopCard({
          emoji: '🛹✨',
          title: '5x Hoverboards',
          desc: 'Save 250 Coins!',
          popular: true,
          btnLabel: `${SHOP_PACKS.boardFiveCost.toLocaleString()} 🪙`,
          disabled: this.save.totalCoins < SHOP_PACKS.boardFiveCost,
          onClick: () => this._buyItem(SHOP_PACKS.boardFiveCost, 0, () => {
            this.save.hoverboards += 5;
          }),
        }),
        this._makeShopCard({
          emoji: '⭐',
          title: '+5x Score',
          desc: `Owned: ${this.save.scoreBoosters} (+5x/run)`,
          btnLabel: `${SHOP_PACKS.scoreBoosterCost} 🪙`,
          disabled: this.save.totalCoins < SHOP_PACKS.scoreBoosterCost,
          onClick: () => this._buyItem(SHOP_PACKS.scoreBoosterCost, 0, () => {
            this.save.scoreBoosters += 1;
          }),
        }),
        this._makeShopCard({
          emoji: '🚀',
          title: 'Headstart',
          desc: `Owned: ${this.save.headstarts} (Rocket start)`,
          btnLabel: `${SHOP_PACKS.headstartCost} 🪙`,
          disabled: this.save.totalCoins < SHOP_PACKS.headstartCost,
          onClick: () => this._buyItem(SHOP_PACKS.headstartCost, 0, () => {
            this.save.headstarts += 1;
          }),
        })
      );
      this.els.shopBody.appendChild(grid);
      return;
    }

    // Coins & Keys Exchange (Screenshot 3 style)
    const keysBar = document.createElement('div');
    keysBar.className = 'shop-section-bar';
    keysBar.textContent = 'Keys & Starter Stash';
    this.els.shopBody.appendChild(keysBar);

    const kGrid = document.createElement('div');
    kGrid.className = 'shop-cards-3';
    kGrid.append(
      this._makeShopCard({
        emoji: '🎉',
        title: 'Starter Stash',
        desc: '+1,500 Coins & +5 Keys',
        gold: true,
        btnLabel: this.save.welcomeBonusClaimed ? 'CLAIMED' : 'FREE GIFT',
        disabled: this.save.welcomeBonusClaimed,
        onClick: () => {
          if (this.save.welcomeBonusClaimed) return;
          this.save.welcomeBonusClaimed = true;
          this.save.totalCoins += 1500;
          this.save.keys += 5;
          this._persistSave();
          this._renderShop();
          this._showReward('🎉', 'Starter Stash!', '+1,500 Coins and +5 Keys added!');
        },
      }),
      this._makeShopCard({
        emoji: '🔑',
        title: '3 Keys Pack',
        desc: 'Unlock board powers',
        btnLabel: '1,500 🪙',
        disabled: this.save.totalCoins < 1500,
        onClick: () => this._buyItem(1500, 0, () => {
          this.save.keys += 3;
        }),
      }),
      this._makeShopCard({
        emoji: '🗝️',
        title: '10 Keys Pouch',
        desc: 'Best Key value!',
        popular: true,
        btnLabel: '4,200 🪙',
        disabled: this.save.totalCoins < 4200,
        onClick: () => this._buyItem(4200, 0, () => {
          this.save.keys += 10;
        }),
      })
    );
    this.els.shopBody.appendChild(kGrid);

    const coinsBar = document.createElement('div');
    coinsBar.className = 'shop-section-bar';
    coinsBar.textContent = 'Coins Vault';
    this.els.shopBody.appendChild(coinsBar);

    const cGrid = document.createElement('div');
    cGrid.className = 'shop-cards-3';
    cGrid.append(
      this._makeShopCard({
        emoji: '🪙',
        title: '1,200 Coins',
        desc: 'Trade 3 Keys',
        btnLabel: '3 🔑',
        disabled: this.save.keys < 3,
        onClick: () => this._buyItem(0, 3, () => {
          this.save.totalCoins += 1200;
        }),
      }),
      this._makeShopCard({
        emoji: '💰',
        title: '4,500 Coins',
        desc: 'Trade 10 Keys',
        popular: true,
        btnLabel: '10 🔑',
        disabled: this.save.keys < 10,
        onClick: () => this._buyItem(0, 10, () => {
          this.save.totalCoins += 4500;
        }),
      })
    );
    this.els.shopBody.appendChild(cGrid);
  }

  _makeShopCard({ emoji, title, desc, gold = false, popular = false, btnLabel, disabled, onClick }) {
    const card = document.createElement('div');
    card.className = `sunburst-card ${gold ? 'is-gold' : ''} ${popular ? 'is-popular' : ''}`;
    card.innerHTML = `
      <div class="card-emoji-hero" aria-hidden="true">${emoji}</div>
      <div class="card-label-outline">${title}</div>
      <div class="card-sub-desc">${desc}</div>
    `;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-action-btn ${gold ? 'is-purple' : ''}`;
    btn.textContent = btnLabel;
    btn.disabled = disabled;
    btn.addEventListener('click', onClick);
    card.appendChild(btn);
    return card;
  }

  _buyItem(coinCost, keyCost, applyFn) {
    if (this.save.totalCoins < coinCost || this.save.keys < keyCost) return;
    this.save.totalCoins -= coinCost;
    this.save.keys -= keyCost;
    applyFn();
    this._persistSave();
    this.audio.playPowerUp();
    this._renderShop();
    this.refreshAllMenus();
  }

  _claimDailyGift() {
    if (!this._isDailyGiftReady()) {
      this._showReward('⏳', 'Daily Gift Cooldown', 'Come back later to claim your next free Daily Gift!');
      return;
    }
    this.save.lastDailyClaimAt = Date.now();
    this.save.totalCoins += 600;
    this.save.keys += 2;
    this.save.hoverboards += 2;
    this._persistSave();
    this.refreshAllMenus();
    if (this.els.shopDialog.open) this._renderShop();
    this._showReward('🎁', 'Daily Gift!', '+600 Coins, +2 Keys, and +2 Hoverboards!');
  }

  _openMysteryBox(kind) {
    if (kind === 'coin') {
      if (this.save.totalCoins < SHOP_PACKS.mysteryBoxCost) return;
      this.save.totalCoins -= SHOP_PACKS.mysteryBoxCost;
    } else {
      if (this.save.keys < SHOP_PACKS.tokenBoxCost) return;
      this.save.keys -= SHOP_PACKS.tokenBoxCost;
    }

    this.save.stats.boxesOpened += 1;
    this.grantSeasonXp(35);
    if (this.save.stats.boxesOpened >= 3) {
      this.unlockSticker('stk_box');
    }

    const tokenCandidates = CHARACTERS.filter((c) => c.tokenCost > 0);
    const unownedTokenCandidates = tokenCandidates.filter(
      (c) => !this.save.ownedCharacters.includes(c.id)
    );
    const tokenTarget =
      (unownedTokenCandidates.length ? unownedTokenCandidates : tokenCandidates)[
        Math.floor(Math.random() * (unownedTokenCandidates.length || tokenCandidates.length))
      ];
    const tokAmt = kind === 'coin' ? (Math.random() < 0.45 ? 2 : 1) : 3;
    let tokenNote = '';
    if (tokenTarget) {
      if (!this.save.characterTokens) this.save.characterTokens = {};
      this.save.characterTokens[tokenTarget.id] =
        (this.save.characterTokens[tokenTarget.id] || 0) + tokAmt;
      tokenNote = ` +${tokAmt} ${tokenTarget.tokenIcon || '🪙'} ${tokenTarget.name} Token${tokAmt > 1 ? 's' : ''}!`;
    }

    const maniaHit = this.save.stats.boxesOpened % 10 === 0;
    let maniaNote = '';
    if (maniaHit) {
      this.save.keys += 5;
      maniaNote = ' +5 Mania Bonus Keys!';
    }

    const roll = Math.random();
    let icon = '📦';
    let title = kind === 'coin' ? 'Mystery Box!' : 'Token Box!';
    let desc = '';

    if (kind === 'coin') {
      if (roll < 0.35) {
        this.save.totalCoins += 900;
        icon = '🪙';
        desc = `+900 Coins!${tokenNote}${maniaNote}`;
      } else if (roll < 0.62) {
        this.save.hoverboards += 3;
        icon = '🛹';
        desc = `+3 Hoverboards!${tokenNote}${maniaNote}`;
      } else if (roll < 0.82) {
        this.save.keys += 2;
        icon = '🔑';
        desc = `+2 Keys!${tokenNote}${maniaNote}`;
      } else {
        this.save.headstarts += 1;
        this.save.scoreBoosters += 1;
        icon = '🚀';
        desc = `+1 Headstart & +1 Score Booster!${tokenNote}${maniaNote}`;
      }
    } else {
      if (roll < 0.4) {
        this.save.totalCoins += 3500;
        icon = '💰';
        desc = `JACKPOT! +3,500 Coins!${tokenNote}${maniaNote}`;
      } else if (roll < 0.72) {
        this.save.hoverboards += 8;
        icon = '🛹';
        desc = `+8 Hoverboards!${tokenNote}${maniaNote}`;
      } else {
        this.save.headstarts += 2;
        this.save.scoreBoosters += 2;
        icon = '⭐';
        desc = `+2 Headstarts & +2 Score Boosters!${tokenNote}${maniaNote}`;
      }
    }

    this._persistSave();
    if (this.els.shopDialog.open) this._renderShop();
    this.refreshAllMenus();
    this._showReward(icon, title, desc);
  }

  _showReward(icon, title, desc) {
    this.audio.playReward();
    this.els.rewardIcon.textContent = icon;
    this.els.rewardTitle.textContent = title;
    this.els.rewardDesc.textContent = desc;
    if (!this.els.rewardDialog.open) {
      this.els.rewardDialog.showModal();
    }
  }

  // --- MISSIONS & EVENTS ---
  openMissions() {
    this.audio.playClick();
    this.els.missionsMultVal.textContent = String(
      this.save.baseMultiplier + this.getPermanentAlbumBonus()
    );
    this.els.missionsList.replaceChildren();

    for (const m of this.save.missions) {
      const card = document.createElement('div');
      card.className = 'mission-card';
      const pct = Math.min(m.target, m.progress);
      card.innerHTML = `
        <div class="mission-top">
          <span>${m.completed ? '✅' : '🎯'} ${m.label}</span>
          <span>${Math.floor(pct)} / ${m.target}</span>
        </div>
        <progress class="mission-progress" max="${m.target}" value="${pct}"></progress>
      `;
      this.els.missionsList.appendChild(card);
    }
    this.els.missionsDialog.showModal();
  }

  openEvents(tab = null) {
    this.audio.playClick();
    if (tab) this.eventTab = tab;
    this._renderEventsContent();
    if (!this.els.eventsDialog.open) this.els.eventsDialog.showModal();
  }

  _renderEventsContent() {
    this.els.eventTabButtons.forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.eventTab === this.eventTab));
    });
    this.els.eventsList.replaceChildren();

    if (this.eventTab === 'season') {
      const xp = this.save.seasonXp || 0;
      const level = Math.min(10, Math.floor(xp / 160));
      const head = document.createElement('div');
      head.className = 'mission-card';
      head.innerHTML = `
        <div class="mission-top">
          <span>🎫 Season Pass — Lv ${level}/10</span>
          <span>${xp.toLocaleString()} XP</span>
        </div>
        <div class="card-sub-desc">Earn XP from every run distance, Mission Sets &amp; Mystery Boxes!</div>
      `;
      this.els.eventsList.appendChild(head);

      for (const tier of SEASON_PASS_TIERS) {
        const claimed = this.save.claimedSeasonTiers?.includes(tier.tier);
        const ready = !claimed && xp >= tier.xpRequired;
        const pct = Math.min(tier.xpRequired, xp);
        const card = document.createElement('div');
        card.className = 'mission-card';
        card.innerHTML = `
          <div class="mission-top">
            <span>Tier ${tier.tier} · ${tier.label}</span>
            <span>${pct}/${tier.xpRequired} XP</span>
          </div>
          <progress class="mission-progress" max="${tier.xpRequired}" value="${pct}" style="--progress-bar-fill:#facc15"></progress>
        `;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pill-action-btn';
        btn.textContent = claimed ? 'CLAIMED ✓' : ready ? `CLAIM ${tier.label}` : `Need ${tier.xpRequired} XP`;
        btn.disabled = !ready;
        btn.addEventListener('click', () => {
          if (!ready) return;
          if (!this.save.claimedSeasonTiers) this.save.claimedSeasonTiers = [];
          this.save.claimedSeasonTiers.push(tier.tier);
          this.save.totalCoins += tier.coins || 0;
          this.save.keys += tier.keys || 0;
          this.save.hoverboards += tier.boards || 0;
          this.save.headstarts += tier.headstarts || 0;
          this.save.scoreBoosters += tier.scoreBoosters || 0;
          if (tier.tokens) {
            const cands = CHARACTERS.filter((c) => c.tokenCost > 0);
            const pick = cands[Math.floor(Math.random() * cands.length)];
            if (pick) {
              if (!this.save.characterTokens) this.save.characterTokens = {};
              this.save.characterTokens[pick.id] = (this.save.characterTokens[pick.id] || 0) + tier.tokens;
            }
          }
          this._persistSave();
          this.refreshAllMenus();
          this._renderEventsContent();
          this._showReward('🎫', `Season Tier ${tier.tier}!`, `Claimed ${tier.label}!`);
        });
        card.appendChild(btn);
        this.els.eventsList.appendChild(card);
      }
      return;
    }

    if (this.eventTab === 'modes') {
      const cityHead = document.createElement('div');
      cityHead.className = 'shop-section-bar';
      cityHead.textContent = 'World Tour Cities';
      this.els.eventsList.appendChild(cityHead);

      for (const city of WORLD_TOUR_CITIES) {
        const active = this.save.activeCity === city.id;
        const row = document.createElement('div');
        row.className = `tour-choice-card ${active ? 'is-active' : ''}`;
        row.innerHTML = `
          <div>
            <div class="product-name">${city.icon} ${city.name}</div>
            <div class="card-sub-desc">${city.desc}</div>
          </div>
        `;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pill-action-btn';
        btn.style.inlineSize = 'auto';
        btn.textContent = active ? 'ACTIVE ✓' : 'VISIT';
        btn.disabled = active;
        btn.addEventListener('click', () => {
          this.save.activeCity = city.id;
          this._persistSave();
          this.audio.playPowerUp();
          this.handlers.onCityChanged?.(city);
          this.refreshAllMenus();
          this._renderEventsContent();
        });
        row.appendChild(btn);
        this.els.eventsList.appendChild(row);
      }

      const modeHead = document.createElement('div');
      modeHead.className = 'shop-section-bar';
      modeHead.textContent = 'Run Modes & Relays';
      this.els.eventsList.appendChild(modeHead);

      for (const m of RUN_MODES) {
        const active = this.save.activeRunMode === m.id;
        const modeBest = this.save.modeBestScores?.[m.id] || 0;
        const row = document.createElement('div');
        row.className = `tour-choice-card ${active ? 'is-active' : ''}`;
        row.innerHTML = `
          <div>
            <div class="product-name">${m.icon} ${m.name}</div>
            <div class="card-sub-desc">${m.desc} · <strong>Best: ${modeBest.toLocaleString()}</strong></div>
          </div>
        `;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pill-action-btn';
        btn.style.inlineSize = 'auto';
        btn.textContent = active ? 'SELECTED ✓' : 'SELECT';
        btn.disabled = active;
        btn.addEventListener('click', () => {
          this.save.activeRunMode = m.id;
          this._persistSave();
          this.audio.playClick();
          this.refreshAllMenus();
          this._renderEventsContent();
        });
        row.appendChild(btn);
        this.els.eventsList.appendChild(row);
      }
      return;
    }

    const daily = this.save.daily;

    // 1. Daily Word Hunt Event (auto-grants Coins & Keys upon completion and advances streak)
    if (daily?.wordHunt) {
      const wh = daily.wordHunt;
      const gotCount = wh.collected.filter(Boolean).length;
      const streak = wh.streak || 0;
      const whCard = document.createElement('div');
      whCard.className = 'mission-card';
      whCard.innerHTML = `
        <div class="mission-top">
          <span>🔤 Word Hunt: ${wh.word}${streak > 0 ? ` (Streak ×${streak})` : ''}</span>
          <span>${gotCount} / ${wh.word.length}</span>
        </div>
        <div class="card-sub-desc">Collect glowing letters on the tracks to win Coins & Keys and unlock the next word!</div>
        <div class="word-tiles-row">
          ${wh.word
            .split('')
            .map((ch, idx) => `<span class="word-event-tile ${wh.collected[idx] ? 'is-got' : ''}">${ch}</span>`)
            .join('')}
        </div>
        <div class="card-sub-desc">Completion Bonus: <strong>+${wh.rewardCoins.toLocaleString()} 🪙 &amp; +${wh.rewardKeys} 🔑</strong></div>
      `;
      this.els.eventsList.appendChild(whCard);
    }

    // 2. Daily Distance Tier & Daily Board Challenge
    for (const key of ['dailyDistance', 'boardChallenge']) {
      const ev = daily?.[key];
      if (!ev) continue;
      const val = Math.min(ev.goal, Math.floor(ev.progress || 0));
      const ready = !ev.claimed && val >= ev.goal;
      const card = document.createElement('div');
      card.className = 'mission-card';
      card.innerHTML = `
        <div class="mission-top">
          <span>${key === 'boardChallenge' ? '🛹' : '⚡'} ${ev.title}</span>
          <span>${val.toLocaleString()} / ${ev.goal.toLocaleString()}</span>
        </div>
        <div class="card-sub-desc">${ev.desc}</div>
        <progress class="mission-progress" max="${ev.goal}" value="${val}" style="--progress-bar-fill:#a855f7"></progress>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-action-btn';
      btn.textContent = ev.claimed
        ? 'CLAIMED ✓'
        : ready
          ? `CLAIM +${ev.rewardCoins} 🪙 +${ev.rewardKeys} 🔑`
          : `Reward: ${ev.rewardCoins} 🪙 + ${ev.rewardKeys} 🔑`;
      btn.disabled = !ready;
      btn.addEventListener('click', () => {
        if (!ready) return;
        ev.claimed = true;
        this.save.totalCoins += ev.rewardCoins;
        this.save.keys += ev.rewardKeys;
        this._persistSave();
        this.refreshAllMenus();
        this._renderEventsContent();
        this._showReward('⚡', `${ev.title} Complete!`, `+${ev.rewardCoins} Coins & +${ev.rewardKeys} Keys!`);
      });
      card.appendChild(btn);
      this.els.eventsList.appendChild(card);
    }

    // 3. Lifetime Milestone Events
    for (const ev of EVENTS_CATALOG) {
      const val = Math.min(ev.goal, Math.floor(this.save.stats[ev.statKey] || 0));
      const claimed = this.save.claimedEvents.includes(ev.id);
      const ready = !claimed && val >= ev.goal;

      const card = document.createElement('div');
      card.className = 'mission-card';
      card.innerHTML = `
        <div class="mission-top">
          <span>🏆 ${ev.title}</span>
          <span>${val.toLocaleString()} / ${ev.goal.toLocaleString()}</span>
        </div>
        <div class="card-sub-desc">${ev.desc}</div>
        <progress class="mission-progress" max="${ev.goal}" value="${val}" style="--progress-bar-fill:${ev.badgeColor}"></progress>
      `;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-action-btn';
      btn.textContent = claimed
        ? 'CLAIMED ✓'
        : ready
          ? `CLAIM +${ev.rewardCoins} 🪙 +${ev.rewardKeys} 🔑`
          : `Reward: ${ev.rewardCoins} 🪙 + ${ev.rewardKeys} 🔑`;
      btn.disabled = !ready;
      btn.addEventListener('click', () => {
        if (!ready) return;
        this.save.claimedEvents.push(ev.id);
        this.save.totalCoins += ev.rewardCoins;
        this.save.keys += ev.rewardKeys;
        this._persistSave();
        this.refreshAllMenus();
        this._renderEventsContent();
        this._showReward('🏆', `${ev.title} Complete!`, `+${ev.rewardCoins} Coins & +${ev.rewardKeys} Keys!`);
      });
      card.appendChild(btn);
      this.els.eventsList.appendChild(card);
    }

    // 4. Community Milestone Goals
    for (const cm of COMMUNITY_MILESTONES) {
      const val = Math.min(cm.goal, cm.baseSimulated + Math.floor(this.save.stats?.[cm.statKey] || 0));
      const claimed = this.save.claimedCommunity?.includes(cm.id);
      const ready = !claimed && val >= cm.goal;
      const card = document.createElement('div');
      card.className = 'mission-card';
      card.innerHTML = `
        <div class="mission-top">
          <span>🌍 ${cm.title}</span>
          <span>${val.toLocaleString()} / ${cm.goal.toLocaleString()}</span>
        </div>
        <div class="card-sub-desc">${cm.desc} · <strong>${cm.rewardText}</strong></div>
        <progress class="mission-progress" max="${cm.goal}" value="${val}" style="--progress-bar-fill:#00f5d4"></progress>
      `;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-action-btn';
      btn.textContent = claimed ? 'CLAIMED ✓' : ready ? 'CLAIM MILESTONE' : 'In Progress';
      btn.disabled = !ready;
      btn.addEventListener('click', () => {
        if (!ready) return;
        if (!this.save.claimedCommunity) this.save.claimedCommunity = [];
        this.save.claimedCommunity.push(cm.id);
        this.save.totalCoins += cm.rewardCoins || 0;
        this.save.keys += cm.rewardKeys || 0;
        this._persistSave();
        this.refreshAllMenus();
        this._renderEventsContent();
        this._showReward('🌍', cm.title, cm.rewardText);
      });
      card.appendChild(btn);
      this.els.eventsList.appendChild(card);
    }
  }

  _showHudToast(text) {
    if (!this.els.hudToastRegion || this.isAnyDialogOpen()) return;
    while (this.els.hudToastRegion.childElementCount >= 2) {
      this.els.hudToastRegion.firstElementChild?.remove();
    }
    const toast = document.createElement('div');
    toast.className = 'hud-toast';
    toast.textContent = text;
    this.els.hudToastRegion.appendChild(toast);
    setTimeout(() => toast.remove(), 2100);
  }

  recordWordLetter(char, letterIndex) {
    const wh = this.save.daily?.wordHunt;
    if (!wh || wh.collected?.[letterIndex]) return wh;
    wh.collected[letterIndex] = true;

    const got = wh.collected.filter(Boolean).length;
    if (got >= wh.word.length) {
      this.save.totalCoins += wh.rewardCoins;
      this.save.keys += wh.rewardKeys;
      this.grantSeasonXp(50);
      this.unlockSticker('stk_word');
      const nextWh = getNextWordHunt(wh);
      this.save.daily.wordHunt = nextWh;
      this._persistSave();
      this._renderHudWordPill();
      this.audio.playReward();
      this._showHudToast(
        `🎊 ${wh.word} COMPLETE! +${wh.rewardCoins.toLocaleString()} 🪙 +${wh.rewardKeys} 🔑 · Next: ${nextWh.word}`
      );
      return nextWh;
    }

    this._persistSave();
    this._renderHudWordPill();
    this._showHudToast(`🔤 Word Hunt: ${char} (${got}/${wh.word.length})`);
    return wh;
  }

  // --- LIVE RUN HOOKS ---
  recordRunEvent(eventId, amount = 1) {
    if (eventId === 'coins') this.save.stats.lifetimeCoins += amount;
    if (eventId === 'boards') this.save.stats.boardsUsed += amount;

    for (const m of this.save.missions) {
      if (m.completed) continue;
      if (m.id === eventId) {
        m.progress = Math.min(m.target, m.progress + amount);
        if (m.progress >= m.target) {
          m.completed = true;
          this._showHudToast(`✅ Mission Done: ${m.label}`);
        }
      }
    }

    if (this.save.missions.every((m) => m.completed)) {
      this.save.missionTier += 1;
      if (this.save.baseMultiplier < 30) {
        this.save.baseMultiplier += 1;
      }
      this.save.totalCoins += 300;
      this.grantSeasonXp(60);
      this.save.missions = generateMissionSet(this.save.missionTier);
      this.audio.playReward();
      this._showHudToast(`🌟 Set Complete! +1x Multiplier, +60 XP & +300 Coins!`);
    }
  }

  addKeyReward(count) {
    this.save.keys += count;
    this._persistSave();
  }

  consumeHoverboard() {
    if (this.save.hoverboards <= 0) return false;
    this.save.hoverboards -= 1;
    this._persistSave();
    this.els.hudBoards.textContent = String(this.save.hoverboards);
    this.els.btnHudBoard.disabled = this.save.hoverboards <= 0;
    return true;
  }

  consumeBooster(field) {
    if ((this.save[field] || 0) <= 0) return false;
    this.save[field] -= 1;
    this._persistSave();
    return true;
  }

  showCloseCallPopup({ label, bonus, focusReady }) {
    if (!this.els.hudPopups) return;
    const pill = document.createElement('div');
    pill.className = 'floating-popup';
    pill.textContent = focusReady
      ? `${label} +${bonus} · FOCUS READY!`
      : `${label} +${bonus}`;
    this.els.hudPopups.appendChild(pill);
    setTimeout(() => pill.remove(), 950);
  }

  updateHud(snapshot) {
    this.els.hudScore.textContent = snapshot.score.toLocaleString();
    this.els.hudCoins.textContent = String(snapshot.coins);
    this.els.hudBoards.textContent = String(this.save.hoverboards);
    this.els.btnHudBoard.disabled = this.save.hoverboards <= 0;

    if (snapshot.cameraModeLabel) {
      this.els.btnHudCamera.textContent = `📷 ${snapshot.cameraModeLabel}`;
    }

    // Focus meter & vignette
    const pct = Math.round(snapshot.focusCharge || 0);
    this.els.hudFocusBar.value = pct;
    this.els.hudFocusLabel.textContent = snapshot.focusActive
      ? 'ACTIVE!'
      : pct >= 100
        ? 'READY (F)'
        : `${pct}%`;
    this.els.btnHudFocus.disabled = pct < 100 && !snapshot.focusActive;
    this.els.btnHudFocus.classList.toggle('is-ready', pct >= 100 && !snapshot.focusActive);
    this.els.btnHudFocus.classList.toggle('is-active', Boolean(snapshot.focusActive));
    this.els.focusVignette.hidden = !snapshot.focusActive;
    if (this.els.speedFxLayer) {
      const fxIntensity = snapshot.isJetpack
        ? 1.0
        : Math.min(1, Math.max(0, (snapshot.speedRatio || 0) * 0.9 + (snapshot.focusActive ? 0.35 : 0)));
      this.els.speedFxLayer.style.setProperty('--fx-intensity', fxIntensity.toFixed(3));
      this.els.speedFxLayer.classList.toggle('is-jetpack', Boolean(snapshot.isJetpack));
    }

    this.els.hudMultiplier.textContent = `${snapshot.multiplier}x`;
    this.els.hudMultiplier.classList.toggle(
      'is-boosted',
      snapshot.multiplier > this.save.baseMultiplier + this.getPermanentAlbumBonus()
    );
    if (this.els.hudModePill) {
      const modeId = snapshot.runMode || 'classic';
      const parts = [];
      if (modeId === 'coin_rush') {
        parts.push(`🪙 COIN RUSH · ${Math.ceil(snapshot.modeRemaining || 0)}s`);
      } else if (modeId === 'no_board') {
        parts.push('⚡ NO-BOARD 2x');
      } else if (modeId === 'rooftop') {
        parts.push('🚆 ROOFTOP 1.5x');
      }
      if (snapshot.isJackpot) {
        parts.push('💎 JACKPOT 2x!');
      }
      this.els.hudModePill.hidden = parts.length === 0;
      if (parts.length > 0) this.els.hudModePill.textContent = parts.join(' · ');
    }
    this.els.stumbleBanner.hidden = !snapshot.stumbleDanger;
    if (snapshot.stumbleDanger && this.els.hudStumbleBar) {
      this.els.hudStumbleBar.max = snapshot.stumbleWindow || 4;
      this.els.hudStumbleBar.value = Math.max(0, snapshot.stumbleTimer || 0);
    }

    // Track daily distance & board-challenge progress live
    const distDelta = Math.max(0, snapshot.distance - this.lastRunDistDelta);
    this.lastRunDistDelta = snapshot.distance;
    if (distDelta > 0 && this.save.daily) {
      const dd = this.save.daily.dailyDistance;
      if (dd && !dd.claimed) {
        dd.progress = Math.min(dd.goal, (dd.progress || 0) + distDelta);
        if (dd.progress >= dd.goal && !this.dailyDistanceToastShown) {
          this.dailyDistanceToastShown = true;
          this._showHudToast(`⚡ ${dd.title} Complete! Claim in Events!`);
        }
      }
      const bc = this.save.daily.boardChallenge;
      if (bc && !bc.claimed) {
        const surfingMatchingBoard =
          this.save.equippedBoard === bc.boardId || snapshot.powerUps.some((p) => p.id === 'hoverboard');
        if (surfingMatchingBoard) {
          bc.progress = Math.min(bc.goal, (bc.progress || 0) + distDelta);
          if (bc.progress >= bc.goal && !this.boardChallengeToastShown) {
            this.boardChallengeToastShown = true;
            this._showHudToast(`🛹 ${bc.title} Complete! Claim in Events!`);
          }
        }
      }
    }

    // Early-run Headstart / Score Booster buttons
    const showQuickBoosts =
      snapshot.runTime < 5.2 && (this.save.headstarts > 0 || this.save.scoreBoosters > 0);
    this.els.hudQuickBoosts.hidden = !showQuickBoosts;
    if (showQuickBoosts) {
      this.els.hudHeadstartCount.textContent = String(this.save.headstarts);
      this.els.hudScoreboostCount.textContent = String(this.save.scoreBoosters);
      this.els.btnUseHeadstart.hidden = this.save.headstarts <= 0;
      this.els.btnUseScoreBoost.hidden = this.save.scoreBoosters <= 0 || snapshot.scoreBoosterCount >= 3;
    }

    // Check distance/score missions live
    for (const m of this.save.missions) {
      if (m.completed) continue;
      if (m.id === 'distance') {
        m.progress = Math.max(m.progress, Math.min(m.target, snapshot.distance));
        if (m.progress >= m.target) {
          m.completed = true;
          this._showHudToast(`✅ Mission Done: ${m.label}`);
        }
      } else if (m.id === 'score') {
        m.progress = Math.max(m.progress, Math.min(m.target, snapshot.score));
        if (m.progress >= m.target) {
          m.completed = true;
          this._showHudToast(`✅ Mission Done: ${m.label}`);
        }
      }
    }
    if (this.save.missions.every((m) => m.completed)) {
      this.save.missionTier += 1;
      if (this.save.baseMultiplier < 30) this.save.baseMultiplier += 1;
      this.save.totalCoins += 300;
      this.save.missions = generateMissionSet(this.save.missionTier);
      this.audio.playReward();
      this._showHudToast(`🌟 Set Complete! +1x Multiplier & +300 Coins!`);
    }

    const activeIds = new Set(snapshot.powerUps.map((p) => p.id));
    for (const [id, entry] of this.powerUpCards.entries()) {
      if (!activeIds.has(id)) {
        entry.card.remove();
        this.powerUpCards.delete(id);
      }
    }

    for (const item of snapshot.powerUps) {
      let entry = this.powerUpCards.get(item.id);
      if (!entry) {
        const card = document.createElement('div');
        card.className = 'powerup-timer-card';

        const head = document.createElement('div');
        head.className = 'powerup-timer-head';
        const label = document.createElement('span');
        label.textContent = item.label;
        const timeEl = document.createElement('span');
        head.append(label, timeEl);

        const progress = document.createElement('progress');
        progress.className = 'powerup-progress';
        progress.setAttribute('aria-label', `${item.label} remaining time`);
        progress.style.setProperty('--progress-bar-fill', item.color);

        card.append(head, progress);
        this.els.hudPowerUps.appendChild(card);
        entry = { card, progress, timeEl };
        this.powerUpCards.set(item.id, entry);
      }
      entry.progress.max = item.max;
      entry.progress.value = item.remaining;
      entry.timeEl.textContent = `${item.remaining.toFixed(1)}s`;
    }
  }

  showPauseDialog() {
    if (!this.els.pauseDialog.open) this.els.pauseDialog.showModal();
  }

  hidePauseDialog() {
    if (this.els.pauseDialog.open) this.els.pauseDialog.close();
  }

  isAnyDialogOpen() {
    return (
      this.els.shopDialog.open ||
      this.els.missionsDialog.open ||
      this.els.eventsDialog.open ||
      this.els.settingsDialog.open ||
      Boolean(this.els.backupDialog?.open) ||
      this.els.rewardDialog.open ||
      this.els.pauseDialog.open ||
      this.els.gameoverDialog.open ||
      this.els.shareDialog.open ||
      Boolean(this.els.photoOverlay && !this.els.photoOverlay.hidden)
    );
  }

  _stopReviveCountdown() {
    if (this.reviveTimerId !== null) {
      cancelAnimationFrame(this.reviveTimerId);
      this.reviveTimerId = null;
    }
  }

  _startReviveCountdown(durationSec = 6.0) {
    this._stopReviveCountdown();
    const startMs = performance.now();
    const totalCircumference = 113.1;
    const step = (now) => {
      if (!this.els.gameoverDialog.open) return;
      const elapsed = (now - startMs) / 1000;
      const remaining = Math.max(0, durationSec - elapsed);
      const frac = remaining / durationSec;
      this.els.reviveCountdownNum.textContent = String(Math.ceil(remaining));
      this.els.reviveRingProgress.style.strokeDashoffset = String(
        totalCircumference * (1 - frac)
      );
      if (remaining > 0) {
        this.reviveTimerId = requestAnimationFrame(step);
      } else {
        this.reviveTimerId = null;
        this.els.revivePanel.hidden = true;
      }
    };
    this.els.revivePanel.hidden = false;
    this.reviveTimerId = requestAnimationFrame(step);
  }

  _openShareCard() {
    const canvas = this.els.shareCardCanvas;
    const ctx = canvas.getContext('2d');
    const s = this.lastRunStats || { score: 0, coins: 0, distance: 0, isNewBest: false };
    const char = this.getEquippedCharacter();
    const board = this.getEquippedBoard();
    const w = canvas.width;
    const h = canvas.height;

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0f1d38');
    grad.addColorStop(0.55, '#1d4ed8');
    grad.addColorStop(1, '#0c4a6e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle track diagonal stripes
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    for (let i = -2; i < 12; i++) {
      ctx.fillRect(i * 75, 0, 26, h);
    }

    ctx.fillStyle = '#fde047';
    ctx.font = '900 44px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText('METRO RUSH', 40, 68);

    if (s.isNewBest) {
      ctx.fillStyle = '#ff4d6d';
      ctx.beginPath();
      ctx.roundRect(475, 28, 205, 44, 22);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 20px "Trebuchet MS", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NEW BEST SCORE!', 578, 57);
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 22px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText(`Runner: ${char.name}  ·  Board: ${board.name}`, 42, 114);

    // Big Score Card
    ctx.fillStyle = 'rgba(15, 23, 42, 0.68)';
    ctx.beginPath();
    ctx.roundRect(40, 146, 640, 142, 22);
    ctx.fill();
    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '800 18px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText('FINAL SCORE', 68, 184);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 72px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText(s.score.toLocaleString(), 68, 262);

    // Bottom metric pills
    const metrics = [
      { label: 'DISTANCE', val: `${s.distance.toLocaleString()}m`, col: '#38bdf8' },
      { label: 'COINS', val: `${s.coins.toLocaleString()}`, col: '#fde047' },
      { label: 'MULTIPLIER', val: `x${this.save.baseMultiplier + this.getPermanentAlbumBonus()}`, col: '#4ade80' },
    ];
    metrics.forEach((m, idx) => {
      const bx = 40 + idx * 220;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.beginPath();
      ctx.roundRect(bx, 314, 200, 92, 18);
      ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '800 15px "Trebuchet MS", system-ui, sans-serif';
      ctx.fillText(m.label, bx + 20, 344);
      ctx.fillStyle = m.col;
      ctx.font = '900 32px "Trebuchet MS", system-ui, sans-serif';
      ctx.fillText(m.val, bx + 20, 386);
    });

    this.els.shareDialog.showModal();
  }

  showGameOver({ score, coins, distance, revivesUsed, modeId = 'classic', timedComplete = false, highlightDataUrl = null, highlightCaption = '' }) {
    const newCoins = Math.max(0, coins - this.creditedRunCoins);
    this.creditedRunCoins = coins;
    this.save.totalCoins += newCoins;
    this.save.stats.totalDistance += distance;
    this.save.stats.bestDistance = Math.max(this.save.stats.bestDistance || 0, distance);

    this.grantSeasonXp(Math.max(15, Math.min(240, Math.round(distance * 0.08 + coins * 0.35))));
    if (modeId === 'rooftop' && distance >= 120) {
      this.unlockSticker('stk_rooftop');
    }

    if (!this.save.modeBestScores) this.save.modeBestScores = {};
    this.save.modeBestScores[modeId] = Math.max(this.save.modeBestScores[modeId] || 0, score);

    const isNewBest = score > this.save.highScore;
    if (isNewBest) this.save.highScore = score;
    this._persistSave();

    this.lastRunStats = { score, coins, distance, isNewBest };

    if (this.els.gameoverTitle) {
      this.els.gameoverTitle.textContent = timedComplete ? 'Mode Complete!' : 'Run Finished!';
    }
    this.els.newBestBadge.hidden = !isNewBest;
    if (this.els.goHighlightWrap && this.els.goHighlightImg) {
      if (highlightDataUrl) {
        this.els.goHighlightImg.src = highlightDataUrl;
        if (this.els.goHighlightCaption) {
          this.els.goHighlightCaption.textContent = highlightCaption || 'Run Highlight';
        }
        this.els.goHighlightWrap.hidden = false;
      } else {
        this.els.goHighlightWrap.hidden = true;
      }
    }
    this.els.goScore.textContent = score.toLocaleString();
    this.els.goCoins.textContent = String(coins);
    this.els.goDistance.textContent = `${distance}m`;

    const keyCost = Math.pow(2, revivesUsed);
    const coinCost = 200 * Math.pow(2, revivesUsed);
    this.els.reviveKeyCost.textContent = String(keyCost);
    this.els.btnReviveKey.dataset.cost = String(keyCost);
    this.els.btnReviveKey.disabled = this.save.keys < keyCost;

    this.els.reviveCoinCost.textContent = String(coinCost);
    this.els.btnReviveCoin.dataset.cost = String(coinCost);
    this.els.btnReviveCoin.disabled = this.save.totalCoins < coinCost;

    this.els.gameoverDialog.showModal();
    if (this.save.keys >= keyCost || this.save.totalCoins >= coinCost) {
      this._startReviveCountdown(6.0);
    } else {
      this.els.revivePanel.hidden = true;
    }
  }
}
