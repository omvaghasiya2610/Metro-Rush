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
  getWeekStartKey,
  resolveCharacterAppearance,
} from './catalog.js';
import {
  ACHIEVEMENTS_CATALOG,
  ACHIEVEMENT_CATEGORIES,
  advanceDailyChallenge,
  applyXpGain,
  calculateVerifiedRunXp,
  claimDailyChallenge,
  ensureProgressionState,
  evaluateAchievements,
  getLevelProgress,
  getPlayerProfileSummary,
  recordRewardHistory,
} from './progression/progressionEngine.js';
import { ProgressionSyncManager, mergeProgressionSaves } from './progression/syncManager.js';
import { OnlineServicesClient } from './api/onlineClient.js';
import { POWERUP_CONFIG } from './powerUpManager.js';
import {
  STORAGE_KEY,
  createDefaultSave,
  escapeHtml,
  loadSaveFromStorage,
  persistSaveToStorage,
  sanitizeSaveData,
} from './ui/saveStore.js';
import {
  attachTabKeyboard,
  closeDialogSmoothly as closeTopLayer,
  createConfirmController,
  installDialogOutsideDismissFallback,
} from './ui/components.js';
import { applyLanguage, t } from './ui/i18n.js';
import {
  TIME_PRESETS,
  VALID_TIME_MODES,
  VALID_WEATHER_MODES,
  WEATHER_PRESETS,
} from './env/environmentConfigs.js';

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
    <circle cx="32" cy="30" r="21" fill="#0d172e" stroke="rgba(0, 229, 255, 0.45)" stroke-width="2"/>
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
    this.audio.setMuted?.(this.save.muted);
    this.audio.setMusicMuted?.(this.save.musicMuted);
    this.audio.setSfxMuted?.(this.save.sfxMuted);
    this.audio.setMusicVolume?.(this.save.musicVolume ?? 0.65);
    this.audio.setSfxVolume?.(this.save.sfxVolume ?? 0.85);

    this.creditedRunCoins = 0;
    this.creditedRunDistance = 0;
    this.creditedRunXp = 0;
    this.lastRunDistDelta = 0;
    this.runXpGained = 0;
    this.runAchievements = [];
    this.runCountedCompleted = false;
    this.meTab = 'boards';
    this.shopTab = 'offers';
    this.shopSelectedKey = null;
    this._shopFeedbackTimer = null;
    this.missionTab = 'daily';
    this.eventTab = 'daily';
    this.profileTab = 'stats';
    this.profileAchFilter = 'all';
    this.runMissionsCompletedCount = 0;
    this.runToken = null;
    this.authMode = 'login';
    this.lbPeriod = 'global';
    this.lbMode = 'all';
    this.lbPage = 1;
    this.pendingConflict = null;
    this._cloudSnapshots = [];
    this._notifiedDailyChallengeIds = new Set();
    this.previewBoardId = this.save.equippedBoard;
    this.previewCharId = this.save.equippedCharacter;
    this.armedHeadstart = false;
    this.armedScoreBoost = false;
    this.reviveTimerId = null;
    this.lastRunStats = null;
    this.dailyDistanceToastShown = false;
    this.boardChallengeToastShown = false;
    this._hudLast = {};
    this._abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.onlineClient = new OnlineServicesClient();
    this.syncManager = new ProgressionSyncManager({
      getSave: () => this.save,
      onlineClient: this.onlineClient,
      applyMergedSave: (merged) => {
        this.save = ensureProgressionState(merged);
        for (const m of this.save.missions || []) {
          if (m.completed) m._progCounted = true;
        }
        this._persistSave(false);
        this.refreshAllMenus();
        if (this.els.profileDialog?.open) this.openProfile(this.profileTab);
      },
      onStatusChange: () => this._renderProfileSyncBadge?.(),
    });

    this.els = {
      topBar: document.getElementById('top-bar'),
      btnTopLevel: document.getElementById('btn-top-level'),
      topLevel: document.getElementById('top-level'),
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
      btnHomeDailyChallenge: document.getElementById('btn-home-daily-challenge'),
      dailyChallengeStatus: document.getElementById('daily-challenge-status'),
      badgeDailyChallenge: document.getElementById('badge-daily-challenge'),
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
      navProfile: document.getElementById('nav-profile'),

      meScreen: document.getElementById('me-screen'),
      meStageArea: document.getElementById('me-stage-area'),
      meShowcaseTitle: document.getElementById('me-showcase-title'),
      btnMeCamera: document.getElementById('btn-me-camera'),
      btnMeRotate: document.getElementById('btn-me-rotate'),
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
      hudGhostPill: document.getElementById('hud-ghost-pill'),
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
      hudFpsPill: document.getElementById('hud-fps-pill'),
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
      shopFilterSelect: document.getElementById('shop-filter-select'),
      shopSearchInput: document.getElementById('shop-search-input'),
      shopFeedback: document.getElementById('shop-feedback'),
      shopPreviewCard: document.getElementById('shop-preview-card'),
      shopBody: document.getElementById('shop-body'),

      confirmDialog: document.getElementById('confirm-dialog'),
      confirmPreview: document.getElementById('confirm-preview'),
      confirmTitle: document.getElementById('confirm-title'),
      confirmDesc: document.getElementById('confirm-desc'),
      confirmCostPill: document.getElementById('confirm-cost-pill'),
      btnConfirmYes: document.getElementById('btn-confirm-yes'),
      btnConfirmNo: document.getElementById('btn-confirm-no'),

      missionsDialog: document.getElementById('missions-dialog'),
      missionsMultVal: document.getElementById('missions-mult-val'),
      missionTabButtons: [...document.querySelectorAll('.mission-tab-btn')],
      missionsList: document.getElementById('missions-list'),

      eventsDialog: document.getElementById('events-dialog'),
      eventTabButtons: [...document.querySelectorAll('.event-tab-btn')],
      eventsList: document.getElementById('events-list'),

      settingsDialog: document.getElementById('settings-dialog'),
      settingsQualitySelect: document.getElementById('settings-quality-select'),
      btnSettingsFps: document.getElementById('btn-settings-fps'),
      btnSettingsFullscreen: document.getElementById('btn-settings-fullscreen'),
      btnSettingsMute: document.getElementById('btn-settings-mute'),
      btnSettingsMusicMute: document.getElementById('btn-settings-music-mute'),
      settingsMusicVolume: document.getElementById('settings-music-volume'),
      settingsMusicVal: document.getElementById('settings-music-val'),
      btnSettingsSfxMute: document.getElementById('btn-settings-sfx-mute'),
      settingsSfxVolume: document.getElementById('settings-sfx-volume'),
      settingsSfxVal: document.getElementById('settings-sfx-val'),
      btnSettingsGhost: document.getElementById('btn-settings-ghost'),
      settingsSwipeSelect: document.getElementById('settings-swipe-select'),
      btnSettingsReducedFx: document.getElementById('btn-settings-reduced-fx'),
      btnSettingsHandedness: document.getElementById('btn-settings-handedness'),
      btnSettingsControlsGuide: document.getElementById('btn-settings-controls-guide'),
      settingsLangSelect: document.getElementById('settings-lang-select'),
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

      profileDialog: document.getElementById('profile-dialog'),
      profileAvatar: document.getElementById('profile-avatar'),
      btnProfileAvatarToggle: document.getElementById('btn-profile-avatar-toggle'),
      profileAvatarPicker: document.getElementById('profile-avatar-picker'),
      profileName: document.getElementById('profile-name'),
      profileUsernameInput: document.getElementById('profile-username-input'),
      btnProfileSaveName: document.getElementById('btn-profile-save-name'),
      profileFavRunner: document.getElementById('profile-fav-runner'),
      profileLevelPill: document.getElementById('profile-level-pill'),
      profileXpLabel: document.getElementById('profile-xp-label'),
      profileXpBar: document.getElementById('profile-xp-bar'),
      profileTabButtons: [...document.querySelectorAll('.profile-tab-btn')],
      profileAchCountPill: document.getElementById('profile-ach-count-pill'),
      profilePanelStats: document.getElementById('profile-panel-stats'),
      profilePanelAchievements: document.getElementById('profile-panel-achievements'),
      profilePanelHistory: document.getElementById('profile-panel-history'),
      profilePanelCloud: document.getElementById('profile-panel-cloud'),
      profileStatsGrid: document.getElementById('profile-stats-grid'),
      profileSyncStatus: document.getElementById('profile-sync-status'),
      btnProfileSync: document.getElementById('btn-profile-sync'),
      profileAchFilters: document.getElementById('profile-ach-filters'),
      profileAchievementsList: document.getElementById('profile-achievements-list'),
      profileHistoryList: document.getElementById('profile-history-list'),
      cloudConnStatus: document.getElementById('cloud-conn-status'),
      btnOpenLeaderboardFromProfile: document.getElementById('btn-open-leaderboard-from-profile'),
      authLoggedOutView: document.getElementById('auth-logged-out-view'),
      authLoggedInView: document.getElementById('auth-logged-in-view'),
      btnAuthModeLogin: document.getElementById('btn-auth-mode-login'),
      btnAuthModeRegister: document.getElementById('btn-auth-mode-register'),
      authUsernameInput: document.getElementById('auth-username-input'),
      authEmailInput: document.getElementById('auth-email-input'),
      authPasswordInput: document.getElementById('auth-password-input'),
      btnAuthSubmit: document.getElementById('btn-auth-submit'),
      authFeedback: document.getElementById('auth-feedback'),
      cloudAccountIdentity: document.getElementById('cloud-account-identity'),
      cloudSaveVersionPill: document.getElementById('cloud-save-version-pill'),
      cloudAccountSub: document.getElementById('cloud-account-sub'),
      btnCloudSave: document.getElementById('btn-cloud-save'),
      btnCloudRestore: document.getElementById('btn-cloud-restore'),
      btnCloudSyncNow: document.getElementById('btn-cloud-sync-now'),
      btnAuthLogout: document.getElementById('btn-auth-logout'),
      cloudConflictBox: document.getElementById('cloud-conflict-box'),
      cloudConflictMsg: document.getElementById('cloud-conflict-msg'),
      btnConflictMerge: document.getElementById('btn-conflict-merge'),
      btnConflictPull: document.getElementById('btn-conflict-pull'),
      cloudSnapshotsList: document.getElementById('cloud-snapshots-list'),
      btnProfileAlbums: document.getElementById('btn-profile-albums'),
      btnProfileBackup: document.getElementById('btn-profile-backup'),

      leaderboardDialog: document.getElementById('leaderboard-dialog'),
      btnHomeLeaderboard: document.getElementById('btn-home-leaderboard'),
      btnGoLeaderboard: document.getElementById('btn-go-leaderboard'),
      lbPeriodButtons: [...document.querySelectorAll('.lb-period-btn')],
      lbModeSelect: document.getElementById('lb-mode-select'),
      lbPersonalRank: document.getElementById('lb-personal-rank'),
      lbPersonalSub: document.getElementById('lb-personal-sub'),
      btnLbOpenAccount: document.getElementById('btn-lb-open-account'),
      lbList: document.getElementById('lb-list'),
      btnLbPrev: document.getElementById('btn-lb-prev'),
      lbPageLabel: document.getElementById('lb-page-label'),
      btnLbNext: document.getElementById('btn-lb-next'),

      pauseDialog: document.getElementById('pause-dialog'),
      btnResume: document.getElementById('btn-resume'),
      btnPausePhoto: document.getElementById('btn-pause-photo'),
      btnPauseControls: document.getElementById('btn-pause-controls'),
      btnPauseRestart: document.getElementById('btn-pause-restart'),
      btnPauseMenu: document.getElementById('btn-pause-menu'),
      controlsDialog: document.getElementById('controls-dialog'),

      gameoverDialog: document.getElementById('gameover-dialog'),
      gameoverTitle: document.getElementById('gameover-title'),
      goPbLine: document.getElementById('go-pb-line'),
      newBestBadge: document.getElementById('new-best-badge'),
      goHighlightWrap: document.getElementById('go-highlight-wrap'),
      goHighlightImg: document.getElementById('go-highlight-img'),
      goHighlightCaption: document.getElementById('go-highlight-caption'),
      goScore: document.getElementById('go-score'),
      goCoins: document.getElementById('go-coins'),
      goDistance: document.getElementById('go-distance'),
      goXp: document.getElementById('go-xp'),
      goAchievementsWrap: document.getElementById('go-achievements-wrap'),
      goAchievementsList: document.getElementById('go-achievements-list'),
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
    this._setupProfileControls();
    this._setupOnlineAndLeaderboardControls();
    this._setupDialogFallback();
    this.refreshAllMenus();
    this._syncMuteButtons();
    this._initOnlineSession();
  }

  _loadSave() {
    const loaded = ensureProgressionState(loadSaveFromStorage());
    for (const m of loaded.missions || []) {
      if (m.completed) m._progCounted = true;
    }
    return loaded;
  }

  _persistSave(enqueue = true) {
    ensureProgressionState(this.save);
    persistSaveToStorage(this.save);
    if (enqueue && this.syncManager) {
      this.syncManager.enqueueChange('save');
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

  _recordRunAchievement(icon, name) {
    if (!name) return;
    if (!this.runAchievements) this.runAchievements = [];
    if (this.runAchievements.some((a) => a.name === name)) return;
    this.runAchievements.push({ icon: icon || '🏅', name });
  }

  unlockSticker(stickerId) {
    if (!this.save.unlockedStickers) this.save.unlockedStickers = [];
    if (this.save.unlockedStickers.includes(stickerId)) return false;
    this.save.unlockedStickers.push(stickerId);
    this._persistSave();
    const stk = COLLECTION_STICKERS.find((s) => s.id === stickerId);
    if (stk) {
      this._recordRunAchievement(stk.icon, `Sticker: ${stk.name}`);
      this._showHudToast(`📒 Sticker Unlocked: ${stk.icon} ${stk.name}!`);
    }
    return true;
  }

  grantSeasonXp(amount, source = 'run', dedupKey = null, opts = {}) {
    const res = applyXpGain(this.save, amount, source, dedupKey);
    if (res.addedXp > 0) {
      this.runXpGained = (this.runXpGained || 0) + res.addedXp;
    }
    if (res.leveledUp) {
      this._triggerLevelUpCelebration(res, {
        inRun: Boolean(this.els.hud && !this.els.hud.hidden),
        suppressModal: Boolean(opts.suppressModal),
      });
    }
    return res;
  }

  _showToastBanner(text, variant = '') {
    if (!this.els.hudToastRegion || this.isAnyDialogOpen()) return;
    while (this.els.hudToastRegion.childElementCount >= 3) {
      this.els.hudToastRegion.firstElementChild?.remove();
    }
    const toast = document.createElement('div');
    toast.className = `hud-toast ${variant}`.trim();
    toast.textContent = text;
    this.els.hudToastRegion.appendChild(toast);
    setTimeout(() => toast.remove(), 2500);
  }

  _triggerLevelUpCelebration(levelRes, { inRun = false, suppressModal = false } = {}) {
    if (!levelRes?.leveledUp) return;
    const lv = levelRes.nextLevel;
    const cos = levelRes.unlockedCosmetics?.[0];
    this._recordRunAchievement('⬆️', cos ? `Level ${lv} (+${cos.label})` : `Reached Level ${lv}!`);
    this.audio.playAchievement?.() ?? this.audio.playReward();
    const rewardSummary = levelRes.levelRewards
      ?.map((r) => `+${r.coins} 🪙 +${r.keys} 🔑${r.cosmetic ? ` · ${r.cosmetic.label}` : ''}`)
      .join(' | ');
    if (inRun) {
      this._showToastBanner(`⬆️ LEVEL UP! Level ${lv}${cos ? ` · Unlocked ${cos.label}!` : ''}`, 'is-levelup');
    } else if (!suppressModal && !this.els.gameoverDialog?.open && !this.els.rewardDialog?.open) {
      this._showReward(
        '⬆️',
        `Level ${lv} Reached!`,
        rewardSummary || `You climbed from Level ${levelRes.prevLevel} to Level ${lv}!`
      );
    }
  }

  _evaluateAndNotifyAchievements({ inRun = false, suppressModal = false } = {}) {
    const res = evaluateAchievements(this.save);
    if (!res?.newlyUnlocked?.length) return res;
    this.audio.playAchievement?.() ?? this.audio.playReward();
    for (const ach of res.newlyUnlocked) {
      const cosNote =
        ach.cosmeticUnlocked && !ach.cosmeticUnlocked.alreadyOwned
          ? ` · Unlocked ${ach.cosmeticUnlocked.label}!`
          : '';
      this._recordRunAchievement(ach.icon, `Achievement: ${ach.name}`);
      if (inRun) {
        this._showToastBanner(`🏅 Achievement Unlocked: ${ach.icon} ${ach.name}!${cosNote}`, 'is-achievement');
      } else if (!suppressModal && !this.els.gameoverDialog?.open && !this.els.rewardDialog?.open) {
        this._showReward(ach.icon, `Achievement: ${ach.name}`, `${ach.rewardText}${cosNote}`);
      }
    }
    if (res.levelResult?.leveledUp) {
      this._triggerLevelUpCelebration(res.levelResult, { inRun, suppressModal });
    }
    return res;
  }

  _syncMissionCompletionsDelta() {
    let newlyDone = 0;
    for (const m of this.save.missions || []) {
      if (m.completed && !m._progCounted) {
        m._progCounted = true;
        newlyDone += 1;
      }
    }
    if (newlyDone > 0) {
      this.save.stats.missionsCompleted = (this.save.stats.missionsCompleted || 0) + newlyDone;
      this.runMissionsCompletedCount = (this.runMissionsCompletedCount || 0) + newlyDone;
      const doneDaily = advanceDailyChallenge(this.save, 'missions', newlyDone);
      if (doneDaily && !this._notifiedDailyChallengeIds.has(doneDaily.id)) {
        this._notifiedDailyChallengeIds.add(doneDaily.id);
        this._showToastBanner(`${doneDaily.icon} ${doneDaily.title} Ready! Claim in Missions!`, 'is-achievement');
      }
      this._evaluateAndNotifyAchievements({ inRun: Boolean(this.els.hud && !this.els.hud.hidden) });
    }
  }

  handleProgressionRunEvent(eventId, amount = 1) {
    ensureProgressionState(this.save);
    if (eventId === 'jumps') {
      this.save.stats.jumps += amount;
    } else if (eventId === 'rolls') {
      this.save.stats.rolls += amount;
    } else if (eventId === 'secretRoute') {
      this.save.stats.secretRoutesEntered += amount;
      this._recordRunAchievement('🌀', 'Secret Vault Explorer');
    } else if (eventId === 'coins') {
      const doneDaily = advanceDailyChallenge(this.save, 'coins', amount);
      if (doneDaily && !this._notifiedDailyChallengeIds.has(doneDaily.id)) {
        this._notifiedDailyChallengeIds.add(doneDaily.id);
        this._showToastBanner(`${doneDaily.icon} ${doneDaily.title} Ready! Claim in Missions!`);
      }
    }
    this._syncMissionCompletionsDelta();
  }

  recordNearMiss(combo = 1) {
    ensureProgressionState(this.save);
    const c = Math.max(1, Math.floor(Number(combo) || 1));
    this.save.stats.nearMisses = (this.save.stats.nearMisses || 0) + 1;
    this.save.stats.maxNearMissCombo = Math.max(this.save.stats.maxNearMissCombo || 0, c);
    const doneDaily = advanceDailyChallenge(this.save, 'nearmiss', 1);
    if (doneDaily && !this._notifiedDailyChallengeIds.has(doneDaily.id)) {
      this._notifiedDailyChallengeIds.add(doneDaily.id);
      this._showToastBanner(`${doneDaily.icon} ${doneDaily.title} Ready! Claim in Missions!`);
    }
    this._evaluateAndNotifyAchievements({ inRun: Boolean(this.els.hud && !this.els.hud.hidden) });
  }

  _setupProfileControls() {
    const opt = this._abortController ? { signal: this._abortController.signal } : undefined;

    const saveUsername = () => {
      const raw = String(this.els.profileUsernameInput?.value || '').trim().slice(0, 22);
      const nextName = raw || 'Metro Runner';
      ensureProgressionState(this.save);
      this.save.profile.username = nextName;
      if (this.els.profileUsernameInput) this.els.profileUsernameInput.value = nextName;
      if (this.els.profileName) this.els.profileName.textContent = nextName;
      this.audio.playClick();
      this._persistSave();
      if (this.onlineClient?.isSignedIn?.()) {
        this.onlineClient.updateProfile({ username: nextName }).catch(() => {});
      }
    };

    this.els.btnProfileSaveName?.addEventListener('click', saveUsername, opt);
    this.els.profileUsernameInput?.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveUsername();
        }
      },
      opt
    );

    this.els.btnProfileAvatarToggle?.addEventListener(
      'click',
      () => {
        if (!this.els.profileAvatarPicker) return;
        this.audio.playClick();
        const nextHidden = !this.els.profileAvatarPicker.hidden;
        this.els.profileAvatarPicker.hidden = nextHidden;
        this.els.btnProfileAvatarToggle.setAttribute('aria-expanded', String(!nextHidden));
        if (!nextHidden) this._renderAvatarPicker();
      },
      opt
    );

    const switchProfileTab = (tab) => {
      this.audio.playClick();
      this.profileTab = tab || 'stats';
      this._renderProfileTabs();
    };
    this.els.profileTabButtons?.forEach((btn) => {
      btn.addEventListener('click', () => switchProfileTab(btn.dataset.profileTab), opt);
    });
    if (this.els.profileTabButtons?.length) {
      this._setupTabKeyboard(this.els.profileTabButtons, (btn) => switchProfileTab(btn.dataset.profileTab));
    }

    this.els.btnProfileSync?.addEventListener(
      'click',
      async () => {
        this.audio.playClick();
        await this.syncManager?.syncNow?.();
        this._renderProfileSyncBadge();
      },
      opt
    );
  }

  _renderAvatarPicker() {
    if (!this.els.profileAvatarPicker) return;
    this.els.profileAvatarPicker.replaceChildren();
    const owned = CHARACTERS.filter((c) => this.save.ownedCharacters?.includes(c.id));
    for (const c of owned) {
      const outfitId = this.save.equippedOutfits?.[c.id] || 'default';
      const styled = resolveCharacterAppearance(c, outfitId);
      const active = (this.save.profile?.avatarCharId || this.save.equippedCharacter) === c.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `profile-avatar-option ${active ? 'is-active' : ''}`;
      btn.innerHTML = `<div style="inline-size:44px;block-size:38px;" aria-hidden="true">${renderCharacterThumbSvg(styled)}</div><span>${escapeHtml(c.name)}</span>`;
      btn.addEventListener('click', () => {
        this.audio.playClick();
        ensureProgressionState(this.save);
        this.save.profile.avatarCharId = c.id;
        this._persistSave();
        if (this.onlineClient?.isSignedIn?.()) {
          this.onlineClient.updateProfile({ avatarCharId: c.id }).catch(() => {});
        }
        this.els.profileAvatarPicker.hidden = true;
        this.els.btnProfileAvatarToggle?.setAttribute('aria-expanded', 'false');
        this.openProfile(this.profileTab);
      });
      this.els.profileAvatarPicker.appendChild(btn);
    }
  }

  _renderProfileSyncBadge() {
    if (!this.els.profileSyncStatus || !this.syncManager) return;
    const status = this.syncManager.getStatus();
    if (!status.online) {
      this.els.profileSyncStatus.textContent = `📴 Offline Mode · ${status.pendingCount} change(s) queued`;
    } else if (status.pendingCount > 0) {
      this.els.profileSyncStatus.textContent = `🔄 Online · ${status.pendingCount} update(s) ready to sync`;
    } else {
      const ts = status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleTimeString() : 'Local Storage';
      this.els.profileSyncStatus.textContent = `✅ Synced (${ts})`;
    }
  }

  _renderProfileTabs() {
    this.els.profileTabButtons?.forEach((btn) => {
      btn.setAttribute('aria-selected', String((btn.dataset.profileTab || 'stats') === this.profileTab));
    });
    if (this.els.profilePanelStats) this.els.profilePanelStats.hidden = this.profileTab !== 'stats';
    if (this.els.profilePanelAchievements) {
      this.els.profilePanelAchievements.hidden = this.profileTab !== 'achievements';
    }
    if (this.els.profilePanelHistory) this.els.profilePanelHistory.hidden = this.profileTab !== 'history';
    if (this.els.profilePanelCloud) this.els.profilePanelCloud.hidden = this.profileTab !== 'cloud';

    if (this.profileTab === 'achievements') {
      this._renderProfileAchievements();
    } else if (this.profileTab === 'history') {
      this._renderProfileHistory();
    } else if (this.profileTab === 'cloud') {
      this._renderCloudAccountView();
    }
  }

  async _initOnlineSession() {
    try {
      const session = await this.onlineClient.restoreSession();
      if (session.authenticated && session.user) {
        await this.syncManager.syncNow().catch(() => {});
        if (this.els.profileDialog?.open && this.profileTab === 'cloud') {
          this._renderCloudAccountView();
        }
      }
    } catch {
      // Offline / unreachable backend fails silently so local gameplay starts cleanly
    }
  }

  _applyCloudPayloadLocally(cloudSave) {
    if (!cloudSave) return;
    this.save = ensureProgressionState(cloudSave);
    for (const m of this.save.missions || []) {
      if (m.completed) m._progCounted = true;
    }
    this._persistSave(false);
    this.refreshAllMenus();
    this.handlers.onEquipmentChanged?.(
      this.getEquippedCharacter(),
      this.getEquippedBoard(),
      this.save.baseMultiplier,
      this.getUnlockedPowersForBoard(this.save.equippedBoard)
    );
  }

  _setupOnlineAndLeaderboardControls() {
    const opt = this._abortController ? { signal: this._abortController.signal } : undefined;

    const setAuthMode = (mode) => {
      this.authMode = mode === 'register' ? 'register' : 'login';
      const isReg = this.authMode === 'register';
      this.els.btnAuthModeLogin?.classList.toggle('is-active', !isReg);
      this.els.btnAuthModeRegister?.classList.toggle('is-active', isReg);
      if (this.els.authUsernameInput) this.els.authUsernameInput.hidden = !isReg;
      if (this.els.authEmailInput) {
        this.els.authEmailInput.placeholder = isReg ? 'Email address' : 'Email or Username';
      }
      if (this.els.btnAuthSubmit) {
        this.els.btnAuthSubmit.textContent = isReg ? '✨ Create Online Account' : '🔐 Sign In';
      }
      if (this.els.authFeedback) this.els.authFeedback.textContent = '';
    };

    this.els.btnAuthModeLogin?.addEventListener('click', () => {
      this.audio.playClick();
      setAuthMode('login');
    }, opt);
    this.els.btnAuthModeRegister?.addEventListener('click', () => {
      this.audio.playClick();
      setAuthMode('register');
    }, opt);

    this.els.btnAuthSubmit?.addEventListener('click', async () => {
      this.audio.playClick();
      const emailOrId = String(this.els.authEmailInput?.value || '').trim();
      const password = String(this.els.authPasswordInput?.value || '');
      const username = String(this.els.authUsernameInput?.value || '').trim();
      if (this.els.authFeedback) this.els.authFeedback.textContent = 'Connecting...';
      if (this.els.btnAuthSubmit) this.els.btnAuthSubmit.disabled = true;

      let res;
      if (this.authMode === 'register') {
        res = await this.onlineClient.register({
          username,
          email: emailOrId,
          password,
          save: this.save,
        });
      } else {
        res = await this.onlineClient.login({
          identifier: emailOrId,
          password,
        });
      }
      if (this.els.btnAuthSubmit) this.els.btnAuthSubmit.disabled = false;

      if (!res.ok) {
        if (this.els.authFeedback) {
          this.els.authFeedback.textContent = res.unreachable
            ? '📴 Backend unreachable — local offline play stays active!'
            : `❌ ${res.error || 'Authentication failed.'}`;
        }
        return;
      }

      if (this.els.authPasswordInput) this.els.authPasswordInput.value = '';
      if (res.data?.cloudSave?.save) {
        const merged = mergeProgressionSaves(this.save, res.data.cloudSave.save);
        this._applyCloudPayloadLocally(merged);
      }
      await this.syncManager.syncNow().catch(() => {});
      await this._refreshCloudSnapshots();
      this._renderCloudAccountView();
      this.openProfile('cloud');
    }, opt);

    this.els.btnAuthLogout?.addEventListener('click', async () => {
      this.audio.playClick();
      await this.onlineClient.logout();
      this._cloudSnapshots = [];
      this.pendingConflict = null;
      this._renderCloudAccountView();
    }, opt);

    this.els.btnCloudSave?.addEventListener('click', async () => {
      this.audio.playClick();
      if (this.els.cloudAccountSub) this.els.cloudAccountSub.textContent = 'Saving to cloud...';
      const res = await this.onlineClient.saveToCloud({ save: this.save, strategy: 'strict' });
      if (res.status === 409 && res.code === 'VERSION_CONFLICT') {
        this.pendingConflict = res.data;
        if (this.els.cloudConflictBox) this.els.cloudConflictBox.hidden = false;
        if (this.els.cloudConflictMsg) {
          this.els.cloudConflictMsg.textContent = `Conflict detected: server is at v${res.data.serverVersion}. Merge progress or pull server copy?`;
        }
        return;
      }
      if (res.ok && res.data?.save) {
        this.pendingConflict = null;
        if (this.els.cloudConflictBox) this.els.cloudConflictBox.hidden = true;
        this._applyCloudPayloadLocally(res.data.save);
        await this._refreshCloudSnapshots();
        this._renderCloudAccountView();
      } else if (this.els.cloudAccountSub) {
        this.els.cloudAccountSub.textContent = `⚠️ ${res.error || 'Could not save to cloud.'}`;
      }
    }, opt);

    this.els.btnCloudRestore?.addEventListener('click', async () => {
      this.audio.playClick();
      const res = await this.onlineClient.restoreCloudSave();
      if (res.ok && res.data?.save) {
        this.pendingConflict = null;
        if (this.els.cloudConflictBox) this.els.cloudConflictBox.hidden = true;
        this._applyCloudPayloadLocally(res.data.save);
        await this._refreshCloudSnapshots();
        this._renderCloudAccountView();
        this._showReward('☁️', 'Cloud Save Restored', `Restored verified cloud version v${res.data.version}.`);
      } else if (this.els.cloudAccountSub) {
        this.els.cloudAccountSub.textContent = `⚠️ ${res.error || 'Restore failed.'}`;
      }
    }, opt);

    this.els.btnCloudSyncNow?.addEventListener('click', async () => {
      this.audio.playClick();
      const syncRes = await this.syncManager.syncNow();
      await this._refreshCloudSnapshots();
      this._renderCloudAccountView();
      if (this.els.cloudAccountSub) {
        this.els.cloudAccountSub.textContent = syncRes.synced
          ? `✅ Cross-device merge complete (v${this.onlineClient.getCloudVersion() || 1}).`
          : `⚠️ ${syncRes.error || 'Offline — queued locally.'}`;
      }
    }, opt);

    this.els.btnConflictMerge?.addEventListener('click', async () => {
      this.audio.playClick();
      const res = await this.onlineClient.saveToCloud({ save: this.save, strategy: 'merge' });
      if (res.ok && res.data?.save) {
        this.pendingConflict = null;
        if (this.els.cloudConflictBox) this.els.cloudConflictBox.hidden = true;
        this._applyCloudPayloadLocally(res.data.save);
        await this._refreshCloudSnapshots();
        this._renderCloudAccountView();
      }
    }, opt);

    this.els.btnConflictPull?.addEventListener('click', async () => {
      this.audio.playClick();
      const res = await this.onlineClient.restoreCloudSave();
      if (res.ok && res.data?.save) {
        this.pendingConflict = null;
        if (this.els.cloudConflictBox) this.els.cloudConflictBox.hidden = true;
        this._applyCloudPayloadLocally(res.data.save);
        this._renderCloudAccountView();
      }
    }, opt);

    // Leaderboard triggers & pagination
    this.els.btnHomeLeaderboard?.addEventListener('click', () => this.openLeaderboard(), opt);
    this.els.btnOpenLeaderboardFromProfile?.addEventListener('click', () => {
      if (this.els.profileDialog?.open) this.els.profileDialog.close();
      this.openLeaderboard();
    }, opt);
    this.els.btnGoLeaderboard?.addEventListener('click', () => {
      this.openLeaderboard();
    }, opt);
    this.els.btnLbOpenAccount?.addEventListener('click', () => {
      if (this.els.leaderboardDialog?.open) this.els.leaderboardDialog.close();
      this.openProfile('cloud');
    }, opt);

    const switchLbPeriod = (period) => {
      this.audio.playClick();
      this.lbPeriod = period || 'global';
      this.lbPage = 1;
      this._fetchAndRenderLeaderboard();
    };
    this.els.lbPeriodButtons?.forEach((btn) => {
      btn.addEventListener('click', () => switchLbPeriod(btn.dataset.lbPeriod), opt);
    });
    if (this.els.lbPeriodButtons?.length) {
      this._setupTabKeyboard(this.els.lbPeriodButtons, (btn) => switchLbPeriod(btn.dataset.lbPeriod));
    }
    this.els.lbModeSelect?.addEventListener('change', (e) => {
      this.lbMode = e.target.value || 'all';
      this.lbPage = 1;
      this._fetchAndRenderLeaderboard();
    }, opt);
    this.els.btnLbPrev?.addEventListener('click', () => {
      if (this.lbPage > 1) {
        this.audio.playClick();
        this.lbPage -= 1;
        this._fetchAndRenderLeaderboard();
      }
    }, opt);
    this.els.btnLbNext?.addEventListener('click', () => {
      this.audio.playClick();
      this.lbPage += 1;
      this._fetchAndRenderLeaderboard();
    }, opt);
  }

  async _refreshCloudSnapshots() {
    if (!this.onlineClient?.isSignedIn?.()) return;
    const res = await this.onlineClient.getCloudSave();
    if (res.ok && res.data) {
      this._cloudSnapshots = res.data.snapshots || [];
    }
  }

  _renderCloudAccountView() {
    const signedIn = this.onlineClient?.isSignedIn?.();
    if (this.els.authLoggedOutView) this.els.authLoggedOutView.hidden = Boolean(signedIn);
    if (this.els.authLoggedInView) this.els.authLoggedInView.hidden = !signedIn;
    if (this.els.cloudConflictBox) this.els.cloudConflictBox.hidden = !this.pendingConflict;

    if (this.els.cloudConnStatus) {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      this.els.cloudConnStatus.textContent = !online
        ? '📴 Browser Offline · Local Play Active'
        : this.onlineClient.backendReachable === false
          ? '⚠️ Backend Unreachable · Playing Offline Locally'
          : signedIn
            ? `🟢 Connected · Signed in as ${this.onlineClient.currentUser?.username}`
            : '🌐 Online Services Ready · Sign in to sync across devices';
    }

    if (!signedIn) return;
    const user = this.onlineClient.currentUser;
    const ver = this.onlineClient.getCloudVersion();
    if (this.els.cloudAccountIdentity) {
      this.els.cloudAccountIdentity.textContent = `${user.username} (${user.email})`;
    }
    if (this.els.cloudSaveVersionPill) {
      this.els.cloudSaveVersionPill.textContent = ver ? `Cloud v${ver}` : 'Ready';
    }
    if (this.els.cloudSnapshotsList) {
      this.els.cloudSnapshotsList.replaceChildren();
      if (!this._cloudSnapshots.length) {
        const empty = document.createElement('div');
        empty.className = 'card-sub-desc';
        empty.textContent = 'Save or sync once to view restore points.';
        this.els.cloudSnapshotsList.appendChild(empty);
      } else {
        for (const snap of this._cloudSnapshots) {
          const row = document.createElement('div');
          row.className = 'history-row';
          row.innerHTML = `
            <span class="card-sub-desc"><strong>v${snap.version}</strong> · ${escapeHtml(snap.reason)} · ${new Date(snap.createdAt).toLocaleTimeString()}</span>
          `;
          const restoreBtn = document.createElement('button');
          restoreBtn.type = 'button';
          restoreBtn.className = 'profile-mini-btn';
          restoreBtn.textContent = 'Restore';
          restoreBtn.addEventListener('click', async () => {
            this.audio.playClick();
            const r = await this.onlineClient.restoreCloudSave(snap.version);
            if (r.ok && r.data?.save) {
              this._applyCloudPayloadLocally(r.data.save);
              await this._refreshCloudSnapshots();
              this._renderCloudAccountView();
            }
          });
          row.appendChild(restoreBtn);
          this.els.cloudSnapshotsList.appendChild(row);
        }
      }
    }
  }

  openLeaderboard() {
    this.audio.playClick();
    if (this.els.leaderboardDialog && !this.els.leaderboardDialog.open) {
      this.els.leaderboardDialog.showModal();
    }
    this._fetchAndRenderLeaderboard();
  }

  async _fetchAndRenderLeaderboard() {
    this.els.lbPeriodButtons?.forEach((btn) => {
      btn.setAttribute('aria-selected', String((btn.dataset.lbPeriod || 'global') === this.lbPeriod));
    });
    if (this.els.lbList) {
      this.els.lbList.innerHTML = '<div class="shop-empty-state">Loading rankings...</div>';
    }

    const res = await this.onlineClient.getLeaderboard({
      period: this.lbPeriod,
      mode: this.lbMode,
      page: this.lbPage,
      limit: 12,
    });

    if (!res.ok) {
      if (this.els.lbPersonalRank) {
        this.els.lbPersonalRank.textContent = res.unreachable ? 'Offline Mode' : 'Rankings Unavailable';
      }
      if (this.els.lbPersonalSub) {
        this.els.lbPersonalSub.textContent = res.unreachable
          ? 'Backend unreachable — offline gameplay & local high scores remain saved.'
          : res.error || 'Could not load rankings.';
      }
      if (this.els.lbList) {
        this.els.lbList.innerHTML = `<div class="shop-empty-state">${escapeHtml(
          res.unreachable ? '📡 Connect to Metro Rush online server to view Global / Weekly / Monthly leaderboards.' : res.error
        )}</div>`;
      }
      if (this.els.btnLbPrev) this.els.btnLbPrev.disabled = true;
      if (this.els.btnLbNext) this.els.btnLbNext.disabled = true;
      if (this.els.lbPageLabel) this.els.lbPageLabel.textContent = 'Page 1 / 1';
      return;
    }

    const { entries = [], page = 1, totalPages = 1, hasPrev, hasNext, personalRank, periodKey } = res.data;
    const myUserId = this.onlineClient.currentUser?.id || null;

    if (this.els.lbPersonalRank) {
      this.els.lbPersonalRank.textContent = personalRank
        ? `Your Rank: #${personalRank.rank} (${personalRank.bestScore.toLocaleString()})`
        : this.onlineClient.isSignedIn()
          ? 'Your Rank: Unranked yet'
          : 'Not Signed In';
    }
    if (this.els.lbPersonalSub) {
      this.els.lbPersonalSub.textContent = personalRank
        ? `Best Distance: ${personalRank.bestDistance.toLocaleString()}m · ${personalRank.runsCount} verified run(s) · Window: ${periodKey}`
        : this.onlineClient.isSignedIn()
          ? 'Complete a run to claim your rank!'
          : 'Sign in via Profile → Cloud to appear on leaderboards!';
    }

    if (this.els.lbList) {
      this.els.lbList.replaceChildren();
      if (!entries.length) {
        this.els.lbList.innerHTML = '<div class="shop-empty-state">No verified runs in this ranking period yet!</div>';
      } else {
        for (const row of entries) {
          const isMe = myUserId && row.userId === myUserId;
          const medal = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : `#${row.rank}`;
          const el = document.createElement('div');
          el.className = `lb-row ${isMe ? 'is-me' : ''}`;
          el.innerHTML = `
            <span class="lb-rank-badge">${medal}</span>
            <div class="lb-player-info">
              <div style="font-weight:900;font-size:0.88rem;">${escapeHtml(row.username)}${isMe ? ' (You)' : ''}</div>
              <div class="card-sub-desc">LV ${row.level} · ${Number(row.bestDistance || 0).toLocaleString()}m · ${row.runsCount} run(s)</div>
            </div>
            <div class="lb-score-col">${Number(row.bestScore || 0).toLocaleString()}</div>
          `;
          this.els.lbList.appendChild(el);
        }
      }
    }

    if (this.els.lbPageLabel) this.els.lbPageLabel.textContent = `Page ${page} / ${totalPages}`;
    if (this.els.btnLbPrev) this.els.btnLbPrev.disabled = !hasPrev;
    if (this.els.btnLbNext) this.els.btnLbNext.disabled = !hasNext;
  }

  _renderProfileAchievements() {
    if (!this.els.profileAchievementsList || !this.els.profileAchFilters) return;
    this.els.profileAchFilters.replaceChildren();
    const cats = [{ id: 'all', label: 'All', icon: '🏅' }, ...ACHIEVEMENT_CATEGORIES];
    for (const cat of cats) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `profile-ach-filter-btn ${this.profileAchFilter === cat.id ? 'is-active' : ''}`;
      btn.textContent = `${cat.icon} ${cat.label}`;
      btn.addEventListener('click', () => {
        this.audio.playClick();
        this.profileAchFilter = cat.id;
        this._renderProfileAchievements();
      });
      this.els.profileAchFilters.appendChild(btn);
    }

    this.els.profileAchievementsList.replaceChildren();
    const unlockedSet = new Set(this.save.unlockedAchievements || []);
    const list = ACHIEVEMENTS_CATALOG.filter(
      (a) => this.profileAchFilter === 'all' || a.category === this.profileAchFilter
    );
    for (const ach of list) {
      const unlocked = unlockedSet.has(ach.id);
      const val = Math.min(ach.goal, Math.max(0, Math.floor(Number(ach.metric(this.save)) || 0)));
      const cosNote = ach.rewardCosmetic ? ` · 👕 ${ach.rewardCosmetic.label}` : '';
      const card = document.createElement('div');
      card.className = `achievement-card ${unlocked ? 'is-unlocked' : ''}`;
      card.innerHTML = `
        <div class="mission-top">
          <span>${unlocked ? '✅' : ach.icon} ${escapeHtml(ach.name)}</span>
          <span>${unlocked ? 'UNLOCKED' : `${val.toLocaleString()} / ${ach.goal.toLocaleString()}`}</span>
        </div>
        <div class="card-sub-desc">${escapeHtml(ach.desc)}</div>
        <progress class="mission-progress" max="${ach.goal}" value="${unlocked ? ach.goal : val}"></progress>
        <div class="card-sub-desc">+${ach.rewardCoins} 🪙${ach.rewardKeys ? ` · +${ach.rewardKeys} 🔑` : ''} · +${ach.rewardXp} XP${escapeHtml(cosNote)}</div>
      `;
      this.els.profileAchievementsList.appendChild(card);
    }
  }

  _renderProfileHistory() {
    if (!this.els.profileHistoryList) return;
    this.els.profileHistoryList.replaceChildren();
    const hist = this.save.rewardHistory || [];
    if (hist.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'shop-empty-state';
      empty.textContent = 'No rewards recorded yet. Complete runs, missions, or daily challenges!';
      this.els.profileHistoryList.appendChild(empty);
      return;
    }
    for (const item of hist) {
      const row = document.createElement('div');
      row.className = 'history-row';
      const timeLabel = item.timestamp ? new Date(item.timestamp).toLocaleDateString() : '';
      row.innerHTML = `
        <div>
          <div style="font-weight:800;font-size:0.84rem;">${escapeHtml(item.icon || '🎁')} ${escapeHtml(item.title)}</div>
          <div class="card-sub-desc">${escapeHtml(item.rewardText || '')}</div>
        </div>
        <span class="card-sub-desc">${escapeHtml(timeLabel)}</span>
      `;
      this.els.profileHistoryList.appendChild(row);
    }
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

  getSwipeThreshold() {
    const mode = this.save.swipeSensitivity || 'normal';
    if (mode === 'fast') return 16;
    if (mode === 'relaxed') return 34;
    return 24;
  }

  _bindEvents() {
    const startRun = () => {
      this.audio.unlock();
      this.audio.playClick();
      this.creditedRunCoins = 0;
      this.creditedRunDistance = 0;
      this.creditedRunXp = 0;
      this.lastRunDistDelta = 0;
      this.runXpGained = 0;
      this.runAchievements = [];
      this.runMissionsCompletedCount = 0;
      this.runToken =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? `run_${crypto.randomUUID()}`
          : `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      this._notifiedDailyChallengeIds.clear();
      this.runCountedCompleted = false;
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
        weatherMode: this.save.weatherMode || 'auto',
        timeMode: this.save.timeMode || 'auto',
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
    this.els.navMe.addEventListener('click', () => this.openMe('characters'));
    this.els.navProfile?.addEventListener('click', () => this.openProfile());
    this.els.btnTopLevel?.addEventListener('click', () => this.openProfile());
    this.els.btnProfileAlbums?.addEventListener('click', () => {
      if (this.els.profileDialog?.open) this.els.profileDialog.close();
      this.openMe('collections');
    });
    this.els.btnProfileBackup?.addEventListener('click', () => {
      if (this.els.profileDialog?.open) this.els.profileDialog.close();
      this.els.btnOpenBackup?.click();
    });
    this.els.btnHomeDailyChallenge?.addEventListener('click', () => this.openMissions('daily'));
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

    this.els.missionTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playClick();
        this.missionTab = btn.dataset.missionTab || 'daily';
        this._renderMissionsContent();
      });
    });
    this._setupTabKeyboard(this.els.missionTabButtons, (btn) => {
      this.audio.playClick();
      this.missionTab = btn.dataset.missionTab || 'daily';
      this._renderMissionsContent();
    });

    // ME screen controls
    this.els.btnMeClose.addEventListener('click', () => this.closeMe());
    this.els.btnMeCamera.addEventListener('click', () => {
      this.audio.playClick();
      this.handlers.onToggleShowcaseAngle?.();
    });
    this.els.btnMeRotate?.addEventListener('click', () => {
      this.audio.playClick();
      this.handlers.onRotateShowcase?.(Math.PI / 2);
      this.els.meRotateHint?.classList.add('is-interacted');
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
    const signal = this._abortController?.signal;
    const opt = signal ? { signal } : undefined;
    window.addEventListener('pointermove', (e) => {
      if (!draggingShowcase) return;
      const dx = e.clientX - lastStageX;
      lastStageX = e.clientX;
      this.handlers.onRotateShowcase?.(dx * 0.014);
    }, opt);
    window.addEventListener('pointerup', () => {
      draggingShowcase = false;
    }, opt);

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

    // Shop tabs & filter/search
    this.confirmModal = createConfirmController(
      {
        dialog: this.els.confirmDialog,
        previewEl: this.els.confirmPreview,
        titleEl: this.els.confirmTitle,
        descEl: this.els.confirmDesc,
        costEl: this.els.confirmCostPill,
        confirmBtn: this.els.btnConfirmYes,
        cancelBtn: this.els.btnConfirmNo,
      },
      {
        onConfirmClick: () => this.audio.playClick(),
        onCancelClick: () => this.audio.playClick(),
      }
    );

    const switchShopTab = (nextTab) => {
      this.audio.playClick();
      this.shopTab = nextTab;
      this.shopSelectedKey = null;
      this._clearShopFeedback();
      this._renderShop();
    };
    this.els.shopTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => switchShopTab(btn.dataset.shopTab));
    });
    this._setupTabKeyboard(this.els.shopTabButtons, (btn) => switchShopTab(btn.dataset.shopTab));
    this.els.shopFilterSelect?.addEventListener('change', () => this._renderShop());
    this.els.shopSearchInput?.addEventListener('input', () => this._renderShop());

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

    this.els.btnSettingsMusicMute?.addEventListener('click', () => {
      this.save.musicMuted = !this.save.musicMuted;
      this.audio.setMusicMuted(this.save.musicMuted);
      if (!this.save.muted && !this.save.musicMuted) this.audio.playMenuNav?.();
      this._persistSave();
      this._syncMuteButtons();
    });

    this.els.btnSettingsSfxMute?.addEventListener('click', () => {
      this.save.sfxMuted = !this.save.sfxMuted;
      this.audio.setSfxMuted(this.save.sfxMuted);
      if (!this.save.muted && !this.save.sfxMuted) this.audio.playClick();
      this._persistSave();
      this._syncMuteButtons();
    });

    this.els.settingsMusicVolume?.addEventListener('input', (e) => {
      const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
      this.save.musicVolume = pct / 100;
      this.audio.setMusicVolume(this.save.musicVolume);
      this._persistSave();
      this._syncMuteButtons();
    });

    this.els.settingsSfxVolume?.addEventListener('input', (e) => {
      const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
      this.save.sfxVolume = pct / 100;
      this.audio.setSfxVolume(this.save.sfxVolume);
      this._persistSave();
      this._syncMuteButtons();
    });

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

    this.els.settingsQualitySelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      this.save.graphicsQuality = ['auto', 'high', 'balanced', 'performance'].includes(val) ? val : 'auto';
      this.audio.playClick();
      this._persistSave();
      this.handlers.onQualityChanged?.(this.save.graphicsQuality);
      this._syncMuteButtons();
    });

    this.els.btnSettingsControlsGuide?.addEventListener('click', () => {
      this.openControlsGuide();
    });

    this.els.btnSettingsFps?.addEventListener('click', () => {
      this.save.showFpsCounter = !this.save.showFpsCounter;
      this.audio.playClick();
      this._persistSave();
      this._syncMuteButtons();
    });

    this.els.settingsSwipeSelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      this.save.swipeSensitivity = ['fast', 'normal', 'relaxed'].includes(val) ? val : 'normal';
      this.audio.playClick();
      this._persistSave();
      this._syncMuteButtons();
    });

    this.els.settingsLangSelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      this.save.language = ['en', 'hi', 'es'].includes(val) ? val : 'en';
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
        this.save = ensureProgressionState(sanitizeSaveData(parsed));
        for (const m of this.save.missions || []) {
          if (m.completed) m._progCounted = true;
        }
        this._persistSave();
        this.previewBoardId = this.save.equippedBoard;
        this.previewCharId = this.save.equippedCharacter;
        this.audio.setMuted?.(this.save.muted);
        this.audio.setMusicMuted?.(this.save.musicMuted);
        this.audio.setSfxMuted?.(this.save.sfxMuted);
        this.audio.setMusicVolume?.(this.save.musicVolume ?? 0.65);
        this.audio.setSfxVolume?.(this.save.sfxVolume ?? 0.85);
        this._syncMuteButtons();
        this.refreshAllMenus();
        this.handlers.onGhostSettingChanged?.(this.save.ghostEnabled);
        this.handlers.onReducedFxChanged?.(this.save.reducedScreenFx);
        this.handlers.onQualityChanged?.(this.save.graphicsQuality);
        this.handlers.onCityChanged?.(this.getActiveCity());
        this.handlers.onWeatherChanged?.(this.save.weatherMode);
        this.handlers.onTimeChanged?.(this.save.timeMode);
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

    const performResetSave = () => {
      this.save = createDefaultSave();
      this._persistSave();
      this.handlers.onClearGhost?.();
      this.handlers.onGhostSettingChanged?.(this.save.ghostEnabled);
      this.handlers.onReducedFxChanged?.(this.save.reducedScreenFx);
      this.handlers.onQualityChanged?.(this.save.graphicsQuality);
      this.handlers.onCityChanged?.(this.getActiveCity());
      this.handlers.onWeatherChanged?.(this.save.weatherMode);
      this.handlers.onTimeChanged?.(this.save.timeMode);
      this.previewBoardId = this.save.equippedBoard;
      this.previewCharId = this.save.equippedCharacter;
      this.audio.setMuted?.(false);
      this.audio.setMusicMuted?.(false);
      this.audio.setSfxMuted?.(false);
      this.audio.setMusicVolume?.(this.save.musicVolume ?? 0.65);
      this.audio.setSfxVolume?.(this.save.sfxVolume ?? 0.85);
      this._syncMuteButtons();
      this.refreshAllMenus();
      this.handlers.onEquipmentChanged?.(
        this.getEquippedCharacter(),
        this.getEquippedBoard(),
        this.save.baseMultiplier,
        this.getUnlockedPowersForBoard(this.save.equippedBoard)
      );
      if (this.els.settingsDialog.open) this.els.settingsDialog.close();
    };

    this.els.btnResetSave.addEventListener('click', () => {
      const lang = this.save.language || 'en';
      if (this.confirmModal) {
        this.confirmModal.ask({
          previewHtml: '⚠️',
          title: t(lang, 'settings.resetConfirmTitle', 'Reset All Progress?'),
          desc: t(
            lang,
            'settings.resetConfirmDesc',
            'This clears Coins, Keys, Unlocked Runners/Boards, Missions, and High Score.'
          ),
          costText: 'Irreversible Local Save Reset',
          confirmLabel: t(lang, 'settings.resetConfirmBtn', 'Yes, Reset Save'),
          danger: true,
          onConfirm: performResetSave,
        });
      } else {
        performResetSave();
      }
    });

    // Fullscreen toggle (start screen + settings dialog, gracefully hidden if unsupported)
    const fsSupported = Boolean(
      document.fullscreenEnabled || document.webkitFullscreenEnabled
    );
    if (!fsSupported) {
      if (this.els.btnFullscreen) this.els.btnFullscreen.hidden = true;
      if (this.els.btnSettingsFullscreen) this.els.btnSettingsFullscreen.hidden = true;
    } else {
      const updateFsLabel = () => {
        const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        if (this.els.btnFullscreenLabel) {
          this.els.btnFullscreenLabel.textContent = active ? 'Exit Full' : 'Fullscreen';
        }
        if (this.els.btnSettingsFullscreen) {
          this.els.btnSettingsFullscreen.textContent = active
            ? 'Fullscreen Mode: ON'
            : 'Fullscreen Mode: OFF';
        }
      };
      const toggleFullscreen = () => {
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
      };
      this.els.btnFullscreen?.addEventListener('click', toggleFullscreen);
      this.els.btnSettingsFullscreen?.addEventListener('click', toggleFullscreen);
      const fsOpt = this._abortController ? { signal: this._abortController.signal } : undefined;
      document.addEventListener('fullscreenchange', updateFsLabel, fsOpt);
      document.addEventListener('webkitfullscreenchange', updateFsLabel, fsOpt);
      updateFsLabel();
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

    this.els.btnPauseControls?.addEventListener('click', () => {
      this.openControlsGuide();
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
      this.els.profileDialog,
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
    attachTabKeyboard(tabButtons, onSelect);
  }

  _setupDialogFallback() {
    installDialogOutsideDismissFallback();
  }

  _syncMuteButtons() {
    const muted = this.save.muted;
    this.els.btnHudMute.setAttribute('aria-pressed', String(muted));
    this.els.btnHudMute.classList.toggle('is-muted', muted);
    this.els.btnSettingsMute.textContent = muted ? 'Master Audio: MUTED' : 'Master Audio: ON';
    if (this.els.btnSettingsMusicMute) {
      this.els.btnSettingsMusicMute.textContent = this.save.musicMuted ? '🎵 Music: OFF' : '🎵 Music: ON';
    }
    if (this.els.btnSettingsSfxMute) {
      this.els.btnSettingsSfxMute.textContent = this.save.sfxMuted ? '🔊 SFX: OFF' : '🔊 SFX: ON';
    }
    const musPct = Math.round((this.save.musicVolume ?? 0.65) * 100);
    const sfxPct = Math.round((this.save.sfxVolume ?? 0.85) * 100);
    if (this.els.settingsMusicVolume) this.els.settingsMusicVolume.value = String(musPct);
    if (this.els.settingsMusicVal) this.els.settingsMusicVal.textContent = `${musPct}%`;
    if (this.els.settingsSfxVolume) this.els.settingsSfxVolume.value = String(sfxPct);
    if (this.els.settingsSfxVal) this.els.settingsSfxVal.textContent = `${sfxPct}%`;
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
    if (this.els.btnSettingsFps) {
      this.els.btnSettingsFps.textContent = this.save.showFpsCounter
        ? 'Live FPS Counter: ON'
        : 'Live FPS Counter: OFF';
    }
    if (this.els.settingsQualitySelect) {
      this.els.settingsQualitySelect.value = this.save.graphicsQuality || 'auto';
    }
    if (this.els.settingsSwipeSelect) {
      this.els.settingsSwipeSelect.value = this.save.swipeSensitivity || 'normal';
    }
    if (this.els.settingsLangSelect) {
      this.els.settingsLangSelect.value = this.save.language || 'en';
    }
    if (this.els.hudFpsPill) {
      this.els.hudFpsPill.hidden = !this.save.showFpsCounter;
    }
    applyLanguage(this.save.language || 'en', document);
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
    ensureProgressionState(this.save);
    const totalBaseMult = this.save.baseMultiplier + this.getPermanentAlbumBonus();
    const lp = getLevelProgress(this.save.playerXp);
    const playerLevel = lp.level;
    if (this.els.topLevel) this.els.topLevel.textContent = `LV ${playerLevel}`;
    this.els.topKeys.textContent = this.save.keys.toLocaleString();
    this.els.topCoins.textContent = this.save.totalCoins.toLocaleString();
    this.els.topBoards.textContent = this.save.hoverboards.toLocaleString();
    this.els.topMult.textContent = `x${totalBaseMult}`;
    this.els.homeHighScore.textContent = this.save.highScore.toLocaleString();
    this.els.homeEquippedBoard.textContent = this.getEquippedBoard().name;

    const activeCity = this.getActiveCity();
    const activeMode = this.getActiveRunMode();
    const wIcon =
      this.save.weatherMode && this.save.weatherMode !== 'auto'
        ? WEATHER_PRESETS[this.save.weatherMode]?.icon || ''
        : '';
    if (this.els.homeTourIcon) this.els.homeTourIcon.textContent = wIcon || activeCity.icon;
    if (this.els.homeTourLabel) {
      this.els.homeTourLabel.textContent =
        activeMode.id === 'classic' ? activeCity.name.split(' ')[0] : activeMode.name.split(' ')[0];
    }
    this._syncPrerunChips();

    // Daily challenge indicator & notification badge
    const dailyChallengesClaimable = (this.save.dailyChallenges?.items || []).filter(
      (c) => c.completed && !c.claimed
    ).length;
    const dd = this.save.daily?.dailyDistance;
    const wh = this.save.daily?.wordHunt;
    const bc = this.save.daily?.boardChallenge;
    const dailyReadyToClaim =
      dailyChallengesClaimable > 0 ||
      Boolean(wh && !wh.claimed && wh.collected?.every(Boolean)) ||
      Boolean(dd && !dd.claimed && dd.progress >= dd.goal) ||
      Boolean(bc && !bc.claimed && bc.progress >= bc.goal);
    if (this.els.dailyChallengeStatus) {
      const nextDaily = (this.save.dailyChallenges?.items || []).find((c) => !c.claimed);
      if (dailyReadyToClaim) {
        this.els.dailyChallengeStatus.textContent = 'CLAIM!';
      } else if (nextDaily) {
        this.els.dailyChallengeStatus.textContent = `${Math.floor(nextDaily.progress)}/${nextDaily.goal}`;
      } else if (dd && !dd.claimed) {
        this.els.dailyChallengeStatus.textContent = `${Math.floor(dd.progress || 0)}/${dd.goal}m`;
      } else if (wh && !wh.claimed) {
        const got = wh.collected?.filter(Boolean).length || 0;
        this.els.dailyChallengeStatus.textContent = `${wh.word} ${got}/${wh.word.length}`;
      } else {
        this.els.dailyChallengeStatus.textContent = 'DONE ✓';
      }
    }
    if (this.els.badgeDailyChallenge) {
      this.els.badgeDailyChallenge.hidden = !dailyReadyToClaim;
    }

    // Actionable red notification pills ONLY (completed claims or ready rewards — never static nagging counts!)
    const completedMissions = this.save.missions.filter((m) => m.completed).length;
    const weeklyClaimable = (this.save.weeklyMissions || []).filter((m) => m.completed && !m.claimed).length;
    const missionActionable =
      (completedMissions === 3 ? 1 : 0) + weeklyClaimable + dailyChallengesClaimable;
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

  openProfile(tab = null) {
    this.audio.playClick();
    if (tab) this.profileTab = tab;
    const summary = getPlayerProfileSummary(this.save);
    const lp = summary.levelProgress;
    const avatarBase =
      CHARACTERS.find((c) => c.id === summary.avatarCharId) || this.getEquippedCharacter();
    const avatarStyled = resolveCharacterAppearance(
      avatarBase,
      this.save.equippedOutfits?.[avatarBase.id] || 'default'
    );
    const favChar =
      CHARACTERS.find((c) => c.id === summary.favoriteCharacterId) || this.getEquippedCharacter();
    const totalMult = this.save.baseMultiplier + this.getPermanentAlbumBonus();

    if (this.els.profileAvatar) {
      this.els.profileAvatar.innerHTML = renderCharacterThumbSvg(avatarStyled);
    }
    if (this.els.profileName) {
      this.els.profileName.textContent = summary.username;
    }
    if (this.els.profileUsernameInput) {
      this.els.profileUsernameInput.value = summary.username;
    }
    if (this.els.profileFavRunner) {
      this.els.profileFavRunner.textContent = `Favorite Runner: ${favChar.name} · Score x${totalMult}`;
    }
    if (this.els.profileLevelPill) {
      this.els.profileLevelPill.textContent = `Level ${lp.level}`;
    }
    if (this.els.profileXpLabel) {
      this.els.profileXpLabel.textContent = `${lp.currentLevelXp.toLocaleString()} / ${lp.requiredForNext.toLocaleString()} XP to Level ${lp.level + 1} (${lp.totalXp.toLocaleString()} Total XP)`;
    }
    if (this.els.profileXpBar) {
      this.els.profileXpBar.max = lp.requiredForNext;
      this.els.profileXpBar.value = lp.currentLevelXp;
    }
    if (this.els.profileAchCountPill) {
      this.els.profileAchCountPill.textContent = `${summary.unlockedAchievementsCount}/${summary.totalAchievementsCount}`;
    }
    if (this.els.profileAvatarPicker) {
      this.els.profileAvatarPicker.hidden = true;
      this.els.btnProfileAvatarToggle?.setAttribute('aria-expanded', 'false');
    }

    if (this.els.profileStatsGrid) {
      this.els.profileStatsGrid.replaceChildren();
      const metrics = [
        { label: 'Highest Score', val: summary.highestScore.toLocaleString(), accent: 'is-cyan' },
        { label: 'Total Distance', val: `${Math.floor(summary.totalDistance).toLocaleString()}m` },
        { label: 'Total Runs', val: summary.totalRuns.toLocaleString() },
        { label: 'Favorite Runner', val: favChar.name },
        { label: 'Lifetime Coins', val: summary.lifetimeCoins.toLocaleString(), accent: 'coin-text' },
        { label: 'Near Misses (Best)', val: `${summary.nearMisses} (x${summary.maxNearMissCombo})` },
        { label: 'Missions Done', val: summary.missionsCompleted.toLocaleString() },
        {
          label: 'Achievements',
          val: `${summary.unlockedAchievementsCount} / ${summary.totalAchievementsCount}`,
          accent: 'is-cyan',
        },
        { label: 'Cities Explored', val: `${summary.visitedCitiesCount} / 5` },
        { label: 'Secret Routes', val: summary.secretRoutesEntered.toLocaleString() },
      ];
      for (const m of metrics) {
        const card = document.createElement('div');
        card.className = 'go-stat';
        card.innerHTML = `
          <span class="tile-label">${escapeHtml(m.label)}</span>
          <strong class="tile-value ${m.accent || ''}">${escapeHtml(m.val)}</strong>
        `;
        this.els.profileStatsGrid.appendChild(card);
      }
    }

    this._renderProfileSyncBadge();
    this._renderProfileTabs();

    if (this.els.profileDialog && !this.els.profileDialog.open) {
      this.els.profileDialog.showModal();
    }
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
    this.els.homeScreen.classList.remove('is-entering');
    void this.els.homeScreen.offsetWidth;
    this.els.homeScreen.classList.add('is-entering');
    this.refreshAllMenus();
  }

  showHud() {
    this._hudLast = {};
    ensureProgressionState(this.save);
    const activeCityId = this.save.activeCity || 'mumbai';
    if (!this.save.visitedCities.includes(activeCityId)) {
      this.save.visitedCities.push(activeCityId);
      this._evaluateAndNotifyAchievements({ inRun: true });
    }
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
          `<span class="word-chip ${wh.collected?.[i] ? 'is-got' : ''}">${escapeHtml(ch)}</span>`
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
    const powersOpt = this.els.meFilterSelect?.querySelector?.('option[value="powers"]');
    if (powersOpt) {
      powersOpt.hidden = this.meTab !== 'boards';
      powersOpt.disabled = this.meTab !== 'boards';
      if (this.meTab !== 'boards' && this.els.meFilterSelect.value === 'powers') {
        this.els.meFilterSelect.value = 'default';
      }
    }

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
      this._renderCharacterOutfitSlots(charCfg, resolvedPreviewChar);
      this._updateMePrimaryButtonForChar(charCfg);
    } else if (this.meTab === 'upgrades') {
      this.els.meShowcaseTitle.textContent = 'Power-Up Upgrades';
      this.handlers.onShowcaseUpdate?.(this.getEquippedCharacter(), this.getEquippedBoard(), false);
    } else {
      this.els.meShowcaseTitle.textContent = 'Runner Profile & Albums';
      this.handlers.onShowcaseUpdate?.(this.getEquippedCharacter(), this.getEquippedBoard(), true);
    }

    this._renderMeGrid();
  }

  _renderCharacterOutfitSlots(charCfg, resolvedPreview = charCfg) {
    this.els.meBoardAbilities.replaceChildren();
    const isOwned = this.save.ownedCharacters.includes(charCfg.id);
    const unlockedList = this.save.unlockedOutfits?.[charCfg.id] || ['default'];
    const equippedOutfit = this.save.equippedOutfits?.[charCfg.id] || 'default';

    const poseTag = document.createElement('div');
    poseTag.className = 'ability-slot-btn is-unlocked';
    poseTag.title = 'Each outfit triggers a unique 3D idle stance';
    const poseLabel = (resolvedPreview?.idleStyle || charCfg.idleStyle || 'hero').toUpperCase();
    poseTag.innerHTML = `<span>🎭</span><span>Stance: ${escapeHtml(poseLabel)}</span>`;
    this.els.meBoardAbilities.appendChild(poseTag);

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
          <span class="product-name">${escapeHtml(b.name)}</span>
          <span class="card-perks">${escapeHtml(perksSummary)}</span>
          <span class="product-price">${escapeHtml(priceLabel)}</span>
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
          <span class="product-name">${escapeHtml(c.name)}</span>
          <span class="card-perks">${escapeHtml(tokenSub)}</span>
          <span class="product-price">${escapeHtml(priceLabel)}</span>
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
        const nextDur = curDur + cfg.stepDuration;
        const cost = isMax ? 0 : cfg.upgradeCosts[lvl - 1];

        const row = document.createElement('div');
        row.className = 'me-upgrade-card';

        const pipsHtml = Array.from({ length: cfg.maxLevel }, (_, idx) =>
          `<span class="upgrade-pip ${idx < lvl ? 'is-filled' : ''}"></span>`
        ).join('');

        row.innerHTML = `
          <div>
            <div class="product-name">${cfg.icon} ${escapeHtml(cfg.name)} — Lv ${lvl}/${cfg.maxLevel}</div>
            <div class="card-sub-desc">${isMax ? `Maxed (${curDur}s)` : `Duration: ${curDur}s → ${nextDur}s (+${cfg.stepDuration}s)`}</div>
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

    // Runner Profile, Collections & Sticker Book tab
    const list = document.createElement('div');
    list.className = 'me-upgrade-list';

    const profileCard = document.createElement('div');
    profileCard.className = 'me-upgrade-card';
    const seasonLv = Math.min(10, Math.floor((this.save.seasonXp || 0) / 160));
    const totalMult = this.save.baseMultiplier + this.getPermanentAlbumBonus();
    profileCard.innerHTML = `
      <div>
        <div class="product-name">👤 ${escapeHtml(this.getEquippedCharacter().name)} · 🛹 ${escapeHtml(this.getEquippedBoard().name)}</div>
        <div class="card-sub-desc">Best: ${this.save.highScore.toLocaleString()} · Dist: ${Math.floor(this.save.stats.totalDistance).toLocaleString()}m · Mult: x${totalMult} · Season Lv ${seasonLv}</div>
      </div>
    `;
    const backupBtn = document.createElement('button');
    backupBtn.type = 'button';
    backupBtn.className = 'pill-action-btn';
    backupBtn.style.inlineSize = 'auto';
    backupBtn.textContent = '💾 Backup';
    backupBtn.addEventListener('click', () => this.els.btnOpenBackup?.click());
    profileCard.appendChild(backupBtn);
    list.appendChild(profileCard);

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
        this.handlers.onEquipmentChanged?.(
          this.getEquippedCharacter(),
          this.getEquippedBoard(),
          this.save.baseMultiplier,
          this.getUnlockedPowersForBoard(this.save.equippedBoard)
        );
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

  // --- SHOP (Screen 3: Characters, Boards, Cosmetics, Offers, Boosts, Currency) ---
  openShop(tab = 'offers') {
    this.audio.playClick();
    this.shopTab = tab;
    this.shopSelectedKey = null;
    this._clearShopFeedback();
    this._renderShop();
    if (!this.els.shopDialog.open) {
      this.els.shopDialog.showModal();
    }
  }

  _clearShopFeedback() {
    if (this._shopFeedbackTimer) {
      clearTimeout(this._shopFeedbackTimer);
      this._shopFeedbackTimer = null;
    }
    if (this.els.shopFeedback) {
      this.els.shopFeedback.hidden = true;
      this.els.shopFeedback.textContent = '';
      this.els.shopFeedback.classList.remove('is-success');
    }
  }

  _showShopFeedback(message, isSuccess = false) {
    if (!this.els.shopFeedback) return;
    if (this._shopFeedbackTimer) clearTimeout(this._shopFeedbackTimer);
    this.els.shopFeedback.textContent = message;
    this.els.shopFeedback.classList.toggle('is-success', isSuccess);
    this.els.shopFeedback.hidden = false;
    this._shopFeedbackTimer = setTimeout(() => {
      if (this.els.shopFeedback) this.els.shopFeedback.hidden = true;
    }, 3600);
  }

  _checkBalanceOrWarn(coinCost = 0, keyCost = 0, itemName = 'this item') {
    if (coinCost > 0 && this.save.totalCoins < coinCost) {
      const missing = coinCost - this.save.totalCoins;
      this.audio.playError?.() ?? this.audio.playClick();
      this._showShopFeedback(
        `Insufficient Coins: need ${missing.toLocaleString()} more 🪙 for ${itemName} (have ${this.save.totalCoins.toLocaleString()} / ${coinCost.toLocaleString()}).`
      );
      return false;
    }
    if (keyCost > 0 && this.save.keys < keyCost) {
      const missing = keyCost - this.save.keys;
      this.audio.playError?.() ?? this.audio.playClick();
      this._showShopFeedback(
        `Insufficient Keys: need ${missing.toLocaleString()} more 🔑 for ${itemName} (have ${this.save.keys.toLocaleString()} / ${keyCost.toLocaleString()}).`
      );
      return false;
    }
    return true;
  }

  _confirmPurchase({ previewHtml = '', title, desc, coinCost = 0, keyCost = 0, confirmLabel = 'Confirm Purchase', onConfirm }) {
    if (!this._checkBalanceOrWarn(coinCost, keyCost, title)) return;
    const costParts = [];
    const afterParts = [];
    if (coinCost > 0) {
      costParts.push(`${coinCost.toLocaleString()} 🪙`);
      afterParts.push(`${(this.save.totalCoins - coinCost).toLocaleString()} 🪙`);
    }
    if (keyCost > 0) {
      costParts.push(`${keyCost.toLocaleString()} 🔑`);
      afterParts.push(`${(this.save.keys - keyCost).toLocaleString()} 🔑`);
    }
    const costText = costParts.length
      ? `Cost: ${costParts.join(' + ')} · Remaining: ${afterParts.join(' / ')}`
      : 'Free Claim';

    const runPurchase = () => {
      if (!this._checkBalanceOrWarn(coinCost, keyCost, title)) return;
      onConfirm();
      this._showShopFeedback(`Purchased ${title}!`, true);
    };

    if (this.confirmModal) {
      this.confirmModal.ask({
        previewHtml,
        title: `Buy ${title}?`,
        desc,
        costText,
        confirmLabel,
        onConfirm: runPurchase,
      });
    } else {
      runPurchase();
    }
  }

  _filterShopEntries(entries) {
    const q = (this.els.shopSearchInput?.value || '').trim().toLowerCase();
    const filter = this.els.shopFilterSelect?.value || 'all';
    return entries.filter((item) => {
      if (q) {
        const hay = `${item.title} ${item.desc} ${item.searchTags || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'affordable') return !item.owned && !item.insufficient;
      if (filter === 'owned') return Boolean(item.owned);
      if (filter === 'locked') return !item.owned;
      return true;
    });
  }

  _renderShopPreview(item) {
    if (!this.els.shopPreviewCard) return;
    if (!item) {
      this.els.shopPreviewCard.hidden = true;
      this.els.shopPreviewCard.replaceChildren();
      return;
    }
    this.els.shopPreviewCard.hidden = false;
    this.els.shopPreviewCard.replaceChildren();

    const art = document.createElement('div');
    art.className = 'shop-preview-art';
    art.innerHTML = item.visualHtml || item.emoji || '🛍️';

    const meta = document.createElement('div');
    meta.className = 'shop-preview-meta';
    meta.innerHTML = `
      <div class="product-name">${escapeHtml(item.title)}</div>
      <div class="card-sub-desc">${escapeHtml(item.previewDetail || item.desc)}</div>
    `;

    const action = document.createElement('button');
    action.type = 'button';
    action.className = `pill-action-btn ${item.gold ? 'is-purple' : ''} ${
      item.insufficient ? 'is-insufficient' : ''
    } ${item.equipped ? 'is-equipped-btn' : ''}`;
    action.style.inlineSize = 'auto';
    action.style.minInlineSize = '106px';
    action.textContent = item.btnLabel;
    action.disabled = Boolean(item.disabled);
    action.addEventListener('click', item.onClick);

    this.els.shopPreviewCard.append(art, meta, action);
  }

  _renderShop() {
    this.els.shopKeys.textContent = this.save.keys.toLocaleString();
    this.els.shopCoins.textContent = this.save.totalCoins.toLocaleString();
    this.els.shopBoards.textContent = this.save.hoverboards.toLocaleString();

    this.els.shopTabButtons.forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.shopTab === this.shopTab));
    });

    this.els.shopBody.replaceChildren();

    const sections = [];

    if (this.shopTab === 'offers') {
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

      const dailyReady = this._isDailyGiftReady();
      sections.push({
        heading: 'Special Offers',
        items: [
          {
            key: 'offer:daily',
            emoji: '🎁',
            title: 'Daily Gift',
            desc: dailyReady ? 'Free bonus pack!' : 'Ready again soon',
            previewDetail: 'Grants +600 Coins, +2 Keys, and +2 Hoverboards every day.',
            gold: true,
            owned: !dailyReady,
            btnLabel: dailyReady ? 'CLAIM FREE' : 'CLAIMED',
            disabled: !dailyReady,
            onClick: () => this._claimDailyGift(),
          },
          {
            key: 'offer:mystery',
            emoji: '📦',
            title: 'Mystery Box',
            desc: 'Coins, Boards & Boosts',
            previewDetail: 'Roll for +900 Coins, +3 Hoverboards, +2 Keys & Runner Tokens.',
            popular: true,
            insufficient: this.save.totalCoins < SHOP_PACKS.mysteryBoxCost,
            btnLabel: `${SHOP_PACKS.mysteryBoxCost} 🪙`,
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '📦',
                title: 'Mystery Box',
                desc: 'Contains random Coins, Boards, Boosters, and Runner Tokens.',
                coinCost: SHOP_PACKS.mysteryBoxCost,
                onConfirm: () => this._openMysteryBox('coin'),
              }),
          },
          {
            key: 'offer:tokenbox',
            emoji: '🗝️',
            title: 'Token Box',
            desc: 'Big jackpots & Tokens',
            previewDetail: 'High-tier box with +3 Runner Tokens and jackpot Coin/Board rolls.',
            insufficient: this.save.keys < SHOP_PACKS.tokenBoxCost,
            btnLabel: `${SHOP_PACKS.tokenBoxCost} 🔑`,
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '🗝️',
                title: 'Token Box',
                desc: 'Guaranteed +3 Runner Tokens plus big Coin or Hoverboard drops.',
                keyCost: SHOP_PACKS.tokenBoxCost,
                onConfirm: () => this._openMysteryBox('key'),
              }),
          },
          {
            key: 'offer:surferpack',
            emoji: '🎒',
            title: 'Surfer Pack',
            desc: '5 Boards + 2 Boosts + 1 Headstart',
            previewDetail: 'Complete starter run bundle: 5 Hoverboards, 2x +5x Score, 1 Headstart.',
            popular: true,
            insufficient: this.save.totalCoins < 1400,
            btnLabel: '1,400 🪙',
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '🎒',
                title: 'Surfer Pack',
                desc: '+5 Hoverboards, +2 Score Boosters, and +1 Headstart.',
                coinCost: 1400,
                onConfirm: () => {
                  this.save.totalCoins -= 1400;
                  this.save.hoverboards += 5;
                  this.save.scoreBoosters += 2;
                  this.save.headstarts += 1;
                  this._persistSave();
                  this._renderShop();
                  this.refreshAllMenus();
                  this._showReward('🎒', 'Surfer Pack Opened!', '+5 Hoverboards, +2 Score Boosters, and +1 Headstart!');
                },
              }),
          },
        ],
      });
    } else if (this.shopTab === 'characters') {
      sections.push({
        heading: 'Playable Runners',
        items: CHARACTERS.map((c) => {
          const owned = this.save.ownedCharacters.includes(c.id);
          const equipped = this.save.equippedCharacter === c.id;
          const tokensHave = this.save.characterTokens?.[c.id] || 0;
          const tokenReady = !owned && c.tokenCost > 0 && tokensHave >= c.tokenCost;
          const resolved = resolveCharacterAppearance(c, this.save.equippedOutfits?.[c.id] || 'default');
          const visualHtml = renderCharacterThumbSvg(resolved);
          const coinCost = !owned && !tokenReady && c.priceKeys <= 0 ? c.priceCoins : 0;
          const keyCost = !owned && !tokenReady && c.priceKeys > 0 ? c.priceKeys : 0;
          const insufficient = !owned && !tokenReady && (coinCost > 0 ? this.save.totalCoins < coinCost : this.save.keys < keyCost);

          return {
            key: `char:${c.id}`,
            visualHtml,
            title: c.name,
            desc: `${(c.idleStyle || 'hero').toUpperCase()} Stance · ${(c.outfits?.length || 1)} Outfits`,
            previewDetail: c.bio || `${c.name} — Stance ${(c.idleStyle || 'hero').toUpperCase()}.`,
            searchTags: `${c.idleStyle || ''} ${c.outfits?.map((o) => o.name).join(' ') || ''}`,
            owned,
            equipped,
            insufficient,
            btnLabel: equipped
              ? 'EQUIPPED ✓'
              : owned
                ? 'EQUIP'
                : tokenReady
                  ? `CLAIM ${tokensHave}/${c.tokenCost}`
                  : keyCost > 0
                    ? `${keyCost} 🔑`
                    : `${coinCost.toLocaleString()} 🪙`,
            disabled: equipped,
            onClick: () => {
              if (equipped) return;
              if (owned) {
                this.save.equippedCharacter = c.id;
                this._persistSave();
                this.audio.playClick();
                this._renderShop();
                this.refreshAllMenus();
                this._showShopFeedback(`${c.name} equipped!`, true);
                return;
              }
              if (tokenReady) {
                this.save.characterTokens[c.id] = tokensHave - c.tokenCost;
                this.save.ownedCharacters.push(c.id);
                this.save.equippedCharacter = c.id;
                this._persistSave();
                this.audio.playReward();
                this._renderShop();
                this.refreshAllMenus();
                this._showShopFeedback(`Unlocked & equipped ${c.name} via Tokens!`, true);
                return;
              }
              this._confirmPurchase({
                previewHtml: visualHtml,
                title: c.name,
                desc: `Unlock runner ${c.name} and equip immediately.`,
                coinCost,
                keyCost,
                onConfirm: () => {
                  this.save.totalCoins -= coinCost;
                  this.save.keys -= keyCost;
                  this.save.ownedCharacters.push(c.id);
                  this.save.equippedCharacter = c.id;
                  this._persistSave();
                  this.audio.playReward();
                  this._renderShop();
                  this.refreshAllMenus();
                },
              });
            },
          };
        }),
      });
    } else if (this.shopTab === 'boards') {
      sections.push({
        heading: 'Hoverboards & Perks',
        items: BOARDS.map((b) => {
          const owned = this.save.ownedBoards.includes(b.id);
          const equipped = this.save.equippedBoard === b.id;
          const visualHtml = renderBoardThumbSvg(b);
          const coinCost = !owned && b.priceKeys <= 0 ? b.priceCoins : 0;
          const keyCost = !owned && b.priceKeys > 0 ? b.priceKeys : 0;
          const insufficient = !owned && (keyCost > 0 ? this.save.keys < keyCost : this.save.totalCoins < coinCost);
          const perksText = b.abilities
            .map((a) => `${BOARD_ABILITIES[a.id]?.icon || '★'} ${BOARD_ABILITIES[a.id]?.name || a.id}`)
            .join(' · ');

          return {
            key: `board:${b.id}`,
            visualHtml,
            title: b.name,
            desc: perksText || 'Stylish Hoverboard',
            previewDetail: `${b.name} — Unlockable board abilities: ${perksText || 'Classic glide'}.`,
            searchTags: perksText,
            owned,
            equipped,
            insufficient,
            btnLabel: equipped
              ? 'EQUIPPED ✓'
              : owned
                ? 'EQUIP'
                : keyCost > 0
                  ? `${keyCost} 🔑`
                  : `${coinCost.toLocaleString()} 🪙`,
            disabled: equipped,
            onClick: () => {
              if (equipped) return;
              if (owned) {
                this.save.equippedBoard = b.id;
                this._persistSave();
                this.audio.playClick();
                this._renderShop();
                this.refreshAllMenus();
                this._showShopFeedback(`${b.name} equipped!`, true);
                return;
              }
              this._confirmPurchase({
                previewHtml: visualHtml,
                title: b.name,
                desc: `Unlock ${b.name} hoverboard (${perksText || 'Standard'}) and equip now.`,
                coinCost,
                keyCost,
                onConfirm: () => {
                  this.save.totalCoins -= coinCost;
                  this.save.keys -= keyCost;
                  this.save.ownedBoards.push(b.id);
                  this.save.equippedBoard = b.id;
                  this._persistSave();
                  this.audio.playReward();
                  this._renderShop();
                  this.refreshAllMenus();
                },
              });
            },
          };
        }),
      });
    } else if (this.shopTab === 'cosmetics') {
      const outfitEntries = [];
      for (const c of CHARACTERS) {
        const charOwned = this.save.ownedCharacters.includes(c.id);
        const unlockedList = this.save.unlockedOutfits?.[c.id] || ['default'];
        const equippedId = this.save.equippedOutfits?.[c.id] || 'default';
        for (const o of c.outfits || []) {
          if (o.freeDefault) continue;
          const owned = unlockedList.includes(o.id);
          const equipped = charOwned && this.save.equippedCharacter === c.id && equippedId === o.id;
          const resolved = resolveCharacterAppearance(c, o.id);
          const visualHtml = renderCharacterThumbSvg(resolved);
          const keyCost = owned ? 0 : o.priceKeys;
          const insufficient = !owned && this.save.keys < keyCost;

          outfitEntries.push({
            key: `cosmetic:${c.id}:${o.id}`,
            visualHtml,
            title: `${o.name}`,
            desc: `${c.name} Outfit · ${(o.idleStyle || c.idleStyle || 'hero').toUpperCase()}`,
            previewDetail: `Cosmetic outfit for ${c.name}. ${charOwned ? 'Ready to unlock & wear.' : `Requires ${c.name} first.`}`,
            searchTags: `${c.name} ${o.idleStyle || ''} outfit skin`,
            owned,
            equipped,
            insufficient,
            btnLabel: equipped ? 'EQUIPPED ✓' : owned ? 'EQUIP' : `${keyCost} 🔑`,
            disabled: equipped,
            onClick: () => {
              if (equipped) return;
              if (!charOwned) {
                this.audio.playClick();
                this._showShopFeedback(`Unlock runner ${c.name} first in the Characters tab to wear ${o.name}!`);
                return;
              }
              if (owned) {
                if (!this.save.equippedOutfits) this.save.equippedOutfits = {};
                this.save.equippedCharacter = c.id;
                this.save.equippedOutfits[c.id] = o.id;
                this._persistSave();
                this.audio.playClick();
                this._renderShop();
                this.refreshAllMenus();
                this._showShopFeedback(`Equipped ${o.name} on ${c.name}!`, true);
                return;
              }
              this._confirmPurchase({
                previewHtml: visualHtml,
                title: `${o.name} (${c.name})`,
                desc: `Unlock cosmetic outfit ${o.name} for ${c.name} with custom stance.`,
                keyCost,
                onConfirm: () => {
                  this.save.keys -= keyCost;
                  if (!this.save.unlockedOutfits) this.save.unlockedOutfits = {};
                  if (!this.save.unlockedOutfits[c.id]) this.save.unlockedOutfits[c.id] = ['default'];
                  this.save.unlockedOutfits[c.id].push(o.id);
                  if (!this.save.equippedOutfits) this.save.equippedOutfits = {};
                  this.save.equippedOutfits[c.id] = o.id;
                  this.save.equippedCharacter = c.id;
                  this._persistSave();
                  this.audio.playReward();
                  this._renderShop();
                  this.refreshAllMenus();
                },
              });
            },
          });
        }
      }
      sections.push({
        heading: 'Runner Outfits & Cosmetics',
        items: outfitEntries,
      });
    } else if (this.shopTab === 'boosts') {
      sections.push({
        heading: 'Hoverboards & Run Boosts',
        items: [
          {
            key: 'boost:board1',
            emoji: '🛹',
            title: 'Hoverboard',
            desc: '1-hit crash shield',
            previewDetail: 'Activates mid-run via Double-Tap, Shift, or E to absorb a collision.',
            insufficient: this.save.totalCoins < SHOP_PACKS.boardSingleCost,
            btnLabel: `${SHOP_PACKS.boardSingleCost} 🪙`,
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '🛹',
                title: '1x Hoverboard',
                desc: 'Add +1 Hoverboard charge to your inventory.',
                coinCost: SHOP_PACKS.boardSingleCost,
                onConfirm: () => this._buyItem(SHOP_PACKS.boardSingleCost, 0, () => { this.save.hoverboards += 1; }),
              }),
          },
          {
            key: 'boost:board5',
            emoji: '🛹✨',
            title: '5x Hoverboards',
            desc: 'Save 250 Coins!',
            previewDetail: 'Stock up with 5 Hoverboard shield charges at a discount.',
            popular: true,
            insufficient: this.save.totalCoins < SHOP_PACKS.boardFiveCost,
            btnLabel: `${SHOP_PACKS.boardFiveCost.toLocaleString()} 🪙`,
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '🛹✨',
                title: '5x Hoverboards',
                desc: 'Add +5 Hoverboard charges (save 250 Coins).',
                coinCost: SHOP_PACKS.boardFiveCost,
                onConfirm: () => this._buyItem(SHOP_PACKS.boardFiveCost, 0, () => { this.save.hoverboards += 5; }),
              }),
          },
          {
            key: 'boost:score5x',
            emoji: '⭐',
            title: '+5x Score',
            desc: `Owned: ${this.save.scoreBoosters} (+5x/run)`,
            previewDetail: 'Pre-run booster adding +5 to your Score Multiplier for the entire run.',
            insufficient: this.save.totalCoins < SHOP_PACKS.scoreBoosterCost,
            btnLabel: `${SHOP_PACKS.scoreBoosterCost} 🪙`,
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '⭐',
                title: '+5x Score Booster',
                desc: 'Add +1 Score Booster for your next run.',
                coinCost: SHOP_PACKS.scoreBoosterCost,
                onConfirm: () => this._buyItem(SHOP_PACKS.scoreBoosterCost, 0, () => { this.save.scoreBoosters += 1; }),
              }),
          },
          {
            key: 'boost:headstart',
            emoji: '🚀',
            title: 'Headstart',
            desc: `Owned: ${this.save.headstarts} (Rocket start)`,
            previewDetail: 'Blast forward 450m in sky flight right at the start of any run.',
            insufficient: this.save.totalCoins < SHOP_PACKS.headstartCost,
            btnLabel: `${SHOP_PACKS.headstartCost} 🪙`,
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '🚀',
                title: 'Headstart',
                desc: 'Add +1 Headstart jet launch charge.',
                coinCost: SHOP_PACKS.headstartCost,
                onConfirm: () => this._buyItem(SHOP_PACKS.headstartCost, 0, () => { this.save.headstarts += 1; }),
              }),
          },
        ],
      });
    } else {
      // currency ('Coins & Keys')
      sections.push({
        heading: 'Keys & Starter Stash',
        items: [
          {
            key: 'cur:starter',
            emoji: '🎉',
            title: 'Starter Stash',
            desc: '+1,500 Coins & +5 Keys',
            previewDetail: 'One-time welcome vault drop for new Metro Rush runners.',
            gold: true,
            owned: this.save.welcomeBonusClaimed,
            btnLabel: this.save.welcomeBonusClaimed ? 'CLAIMED' : 'FREE GIFT',
            disabled: this.save.welcomeBonusClaimed,
            onClick: () => {
              if (this.save.welcomeBonusClaimed) return;
              this.save.welcomeBonusClaimed = true;
              this.save.totalCoins += 1500;
              this.save.keys += 5;
              this._persistSave();
              this._renderShop();
              this.refreshAllMenus();
              this._showReward('🎉', 'Starter Stash!', '+1,500 Coins and +5 Keys added!');
            },
          },
          {
            key: 'cur:keys3',
            emoji: '🔑',
            title: '3 Keys Pack',
            desc: 'Unlock outfits & board powers',
            insufficient: this.save.totalCoins < 1500,
            btnLabel: '1,500 🪙',
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '🔑',
                title: '3 Keys Pack',
                desc: 'Convert 1,500 Coins into +3 Keys.',
                coinCost: 1500,
                onConfirm: () => this._buyItem(1500, 0, () => { this.save.keys += 3; }),
              }),
          },
          {
            key: 'cur:keys10',
            emoji: '🗝️',
            title: '10 Keys Pouch',
            desc: 'Best Key value!',
            popular: true,
            insufficient: this.save.totalCoins < 4200,
            btnLabel: '4,200 🪙',
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '🗝️',
                title: '10 Keys Pouch',
                desc: 'Convert 4,200 Coins into +10 Keys.',
                coinCost: 4200,
                onConfirm: () => this._buyItem(4200, 0, () => { this.save.keys += 10; }),
              }),
          },
        ],
      });

      sections.push({
        heading: 'Coins Vault',
        items: [
          {
            key: 'cur:coins1200',
            emoji: '🪙',
            title: '1,200 Coins',
            desc: 'Trade 3 Keys',
            insufficient: this.save.keys < 3,
            btnLabel: '3 🔑',
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '🪙',
                title: '1,200 Coins',
                desc: 'Trade 3 Keys for +1,200 Coins.',
                keyCost: 3,
                onConfirm: () => this._buyItem(0, 3, () => { this.save.totalCoins += 1200; }),
              }),
          },
          {
            key: 'cur:coins4500',
            emoji: '💰',
            title: '4,500 Coins',
            desc: 'Trade 10 Keys',
            popular: true,
            insufficient: this.save.keys < 10,
            btnLabel: '10 🔑',
            onClick: () =>
              this._confirmPurchase({
                previewHtml: '💰',
                title: '4,500 Coins',
                desc: 'Trade 10 Keys for +4,500 Coins.',
                keyCost: 10,
                onConfirm: () => this._buyItem(0, 10, () => { this.save.totalCoins += 4500; }),
              }),
          },
        ],
      });
    }

    const filteredSections = sections
      .map((sec) => ({ heading: sec.heading, items: this._filterShopEntries(sec.items) }))
      .filter((sec) => sec.items.length > 0);

    const allVisibleItems = filteredSections.flatMap((sec) => sec.items);
    const activePreviewItem =
      allVisibleItems.find((i) => i.key === this.shopSelectedKey) || allVisibleItems[0] || null;
    if (activePreviewItem && !this.shopSelectedKey) {
      this.shopSelectedKey = activePreviewItem.key;
    }
    this._renderShopPreview(activePreviewItem);

    if (allVisibleItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'shop-empty-state';
      empty.innerHTML = '<div>No items match your current search or filter.</div>';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'pill-action-btn';
      resetBtn.style.inlineSize = 'auto';
      resetBtn.textContent = 'Reset Filters';
      resetBtn.addEventListener('click', () => {
        if (this.els.shopSearchInput) this.els.shopSearchInput.value = '';
        if (this.els.shopFilterSelect) this.els.shopFilterSelect.value = 'all';
        this._renderShop();
      });
      empty.appendChild(resetBtn);
      this.els.shopBody.appendChild(empty);
      return;
    }

    for (const sec of filteredSections) {
      const bar = document.createElement('div');
      bar.className = 'shop-section-bar';
      bar.textContent = sec.heading;
      this.els.shopBody.appendChild(bar);

      const grid = document.createElement('div');
      grid.className = 'shop-cards-3';
      for (const item of sec.items) {
        grid.appendChild(
          this._makeShopCard({
            ...item,
            selected: item.key === activePreviewItem?.key,
            onSelect: () => {
              this.audio.playClick();
              this.shopSelectedKey = item.key;
              this._renderShop();
            },
          })
        );
      }
      this.els.shopBody.appendChild(grid);
    }
  }

  _makeShopCard({
    visualHtml,
    emoji,
    title,
    desc,
    gold = false,
    popular = false,
    selected = false,
    equipped = false,
    insufficient = false,
    btnLabel,
    disabled,
    onSelect,
    onClick,
  }) {
    const card = document.createElement('div');
    card.className = `sunburst-card ${gold ? 'is-gold' : ''} ${popular ? 'is-popular' : ''} ${
      selected ? 'is-selected-preview' : ''
    }`;
    card.innerHTML = `
      <div class="card-emoji-hero" aria-hidden="true">${visualHtml || emoji || '🛍️'}</div>
      <div class="card-label-outline">${escapeHtml(title)}</div>
      <div class="card-sub-desc">${escapeHtml(desc)}</div>
    `;
    if (onSelect) {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        onSelect();
      });
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-action-btn ${gold ? 'is-purple' : ''} ${
      insufficient ? 'is-insufficient' : ''
    } ${equipped ? 'is-equipped-btn' : ''}`;
    btn.textContent = btnLabel;
    btn.disabled = Boolean(disabled);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    card.appendChild(btn);
    return card;
  }

  _buyItem(coinCost, keyCost, applyFn) {
    if (!this._checkBalanceOrWarn(coinCost, keyCost, 'this purchase')) return;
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

    recordRewardHistory(this.save, {
      source: 'box',
      icon,
      title,
      rewardText: desc,
      xp: 35,
    });
    this._evaluateAndNotifyAchievements({ inRun: false });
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
  openMissions(tab = null) {
    this.audio.playClick();
    if (tab) this.missionTab = tab;
    this._renderMissionsContent();
    if (!this.els.missionsDialog.open) {
      this.els.missionsDialog.showModal();
    }
  }

  _renderMissionsContent(justClaimedId = null) {
    this.els.missionsMultVal.textContent = String(
      this.save.baseMultiplier + this.getPermanentAlbumBonus()
    );
    this.els.missionTabButtons.forEach((btn) => {
      btn.setAttribute('aria-selected', String((btn.dataset.missionTab || 'daily') === this.missionTab));
    });
    this.els.missionsList.replaceChildren();

    if (this.missionTab === 'weekly') {
      const weekly = this.save.weeklyMissions || [];
      const doneCount = weekly.filter((m) => m.completed).length;
      const claimableCount = weekly.filter((m) => m.completed && !m.claimed).length;

      const banner = document.createElement('div');
      banner.className = 'mission-set-banner';
      banner.innerHTML = `
        <div>
          <div style="font-weight:900;font-size:0.92rem;">Weekly Challenges (${doneCount}/${weekly.length})</div>
          <div class="card-sub-desc">Resets every Monday · ${claimableCount > 0 ? `${claimableCount} reward(s) ready to claim!` : 'Complete goals for Keys, Coins & Season XP'}</div>
        </div>
        <div style="font-size:1.55rem;" aria-hidden="true">📅</div>
      `;
      this.els.missionsList.appendChild(banner);

      for (const m of weekly) {
        const card = document.createElement('div');
        const animClass = justClaimedId === m.id && m.claimed ? 'is-just-claimed' : '';
        card.className = `mission-card ${m.completed ? 'is-completed' : ''} ${animClass}`;
        const pct = Math.min(m.target, m.progress);
        card.innerHTML = `
          <div class="mission-top">
            <span>${m.claimed ? '🌟' : m.completed ? '✅' : '🗓️'} ${escapeHtml(m.label)}</span>
            <span>${Math.floor(pct).toLocaleString()} / ${m.target.toLocaleString()}</span>
          </div>
          <progress class="mission-progress" max="${m.target}" value="${pct}"></progress>
        `;

        const foot = document.createElement('div');
        foot.className = 'mission-reward-chips';
        foot.innerHTML = `
          <div class="mission-reward-tags">
            <span class="reward-preview-pill">+${m.rewardCoins.toLocaleString()} 🪙</span>
            <span class="reward-preview-pill">+${m.rewardKeys} 🔑</span>
            <span class="reward-preview-pill">+${m.rewardXp} XP</span>
          </div>
        `;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pill-action-btn';
        btn.style.inlineSize = 'auto';
        const ready = m.completed && !m.claimed;
        btn.textContent = m.claimed ? 'CLAIMED ✓' : ready ? 'CLAIM REWARD' : `${Math.floor((pct / m.target) * 100)}%`;
        btn.disabled = !ready;
        btn.addEventListener('click', () => {
          if (!ready) return;
          m.claimed = true;
          this.save.totalCoins += m.rewardCoins;
          this.save.keys += m.rewardKeys;
          const dedupKey = `weekly:${this.save.weeklyWeekKey || getWeekStartKey()}:${m.id}`;
          recordRewardHistory(this.save, {
            dedupKey: `hist:${dedupKey}`,
            source: 'weekly',
            icon: '📅',
            title: `Weekly: ${m.label}`,
            rewardText: `+${m.rewardCoins.toLocaleString()} 🪙 · +${m.rewardKeys} 🔑 · +${m.rewardXp} XP`,
            coins: m.rewardCoins,
            keys: m.rewardKeys,
            xp: m.rewardXp,
          });
          this.grantSeasonXp(m.rewardXp, 'weekly', dedupKey);
          this._evaluateAndNotifyAchievements({ inRun: false });
          this._persistSave();
          this.audio.playReward();
          this.refreshAllMenus();
          this._renderMissionsContent(m.id);
        });
        foot.appendChild(btn);
        card.appendChild(foot);
        this.els.missionsList.appendChild(card);
      }
      return;
    }

    // Daily Challenges (4 rotating challenges: coins, distance, missions, near-miss)
    ensureProgressionState(this.save);
    const dcItems = this.save.dailyChallenges?.items || [];
    const dcDoneCount = dcItems.filter((c) => c.completed).length;
    const dcBanner = document.createElement('div');
    dcBanner.className = 'mission-set-banner';
    dcBanner.innerHTML = `
      <div>
        <div style="font-weight:900;font-size:0.92rem;">Daily Challenges (${dcDoneCount}/${dcItems.length})</div>
        <div class="card-sub-desc">Resets daily (${escapeHtml(this.save.dailyChallenges?.dateKey || '')}) · Claim Coins, Keys &amp; Player XP!</div>
      </div>
      <div style="font-size:1.55rem;" aria-hidden="true">⚡</div>
    `;
    this.els.missionsList.appendChild(dcBanner);

    const dcWrap = document.createElement('div');
    dcWrap.className = 'daily-challenges-section';
    for (const ch of dcItems) {
      const card = document.createElement('div');
      const animClass = justClaimedId === ch.id && ch.claimed ? 'is-just-claimed' : '';
      card.className = `mission-card ${ch.completed ? 'is-completed' : ''} ${animClass}`;
      const pct = Math.min(ch.goal, ch.progress || 0);
      card.innerHTML = `
        <div class="mission-top">
          <span>${ch.claimed ? '🌟' : ch.completed ? '✅' : ch.icon} ${escapeHtml(ch.title)}</span>
          <span>${Math.floor(pct).toLocaleString()} / ${ch.goal.toLocaleString()}</span>
        </div>
        <div class="card-sub-desc">${escapeHtml(ch.desc)}</div>
        <progress class="mission-progress" max="${ch.goal}" value="${pct}"></progress>
      `;

      const foot = document.createElement('div');
      foot.className = 'mission-reward-chips';
      foot.innerHTML = `
        <div class="mission-reward-tags">
          <span class="reward-preview-pill">+${ch.rewardCoins.toLocaleString()} 🪙</span>
          <span class="reward-preview-pill">+${ch.rewardKeys} 🔑</span>
          <span class="reward-preview-pill">+${ch.rewardXp} XP</span>
        </div>
      `;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-action-btn';
      btn.style.inlineSize = 'auto';
      const ready = ch.completed && !ch.claimed;
      btn.textContent = ch.claimed
        ? 'CLAIMED ✓'
        : ready
          ? 'CLAIM REWARD'
          : `${Math.floor((pct / ch.goal) * 100)}%`;
      btn.disabled = !ready;
      btn.addEventListener('click', () => {
        if (!ready) return;
        const claimRes = claimDailyChallenge(this.save, ch.id);
        if (!claimRes.ok) return;
        this._persistSave();
        if (this.onlineClient?.isSignedIn?.()) {
          this.onlineClient
            .syncDailyChallenges({
              dateKey: this.save.dailyChallenges?.dateKey,
              claimChallengeId: ch.id,
            })
            .catch(() => {});
        }
        this.audio.playReward();
        this.refreshAllMenus();
        this._renderMissionsContent(ch.id);
        if (claimRes.levelResult?.leveledUp) {
          this._triggerLevelUpCelebration(claimRes.levelResult, { inRun: false });
        } else if (claimRes.achievements?.length) {
          const a = claimRes.achievements[0];
          this._showReward(a.icon, `Achievement: ${a.name}`, a.rewardText);
        }
      });
      foot.appendChild(btn);
      card.appendChild(foot);
      dcWrap.appendChild(card);
    }
    this.els.missionsList.appendChild(dcWrap);

    // Daily Missions Set (Tiered Multiplier Loop)
    const dailyDone = this.save.missions.filter((m) => m.completed).length;
    const dailyBanner = document.createElement('div');
    dailyBanner.className = 'mission-set-banner';
    dailyBanner.innerHTML = `
      <div>
        <div style="font-weight:900;font-size:0.92rem;">Mission Set #${this.save.missionTier} (${dailyDone}/3 Done)</div>
        <div class="card-sub-desc">Complete all 3 to unlock Set Bonus: +1x Multiplier · +300 🪙 · +60 XP</div>
      </div>
      <div style="font-size:1.55rem;" aria-hidden="true">🎯</div>
    `;
    this.els.missionsList.appendChild(dailyBanner);

    for (const m of this.save.missions) {
      const card = document.createElement('div');
      card.className = `mission-card ${m.completed ? 'is-completed is-just-claimed' : ''}`;
      const pct = Math.min(m.target, m.progress);
      card.innerHTML = `
        <div class="mission-top">
          <span>${m.completed ? '✅' : '🎯'} ${escapeHtml(m.label)}</span>
          <span>${Math.floor(pct).toLocaleString()} / ${m.target.toLocaleString()}</span>
        </div>
        <progress class="mission-progress" max="${m.target}" value="${pct}"></progress>
        <div class="mission-reward-chips">
          <div class="mission-reward-tags">
            <span class="reward-preview-pill">Set +1x Mult</span>
            <span class="reward-preview-pill">+300 🪙 Set Bonus</span>
            <span class="reward-preview-pill">+60 XP</span>
          </div>
          <span class="reward-preview-pill">${m.completed ? 'Completed ✓' : `${Math.floor((pct / m.target) * 100)}%`}</span>
        </div>
      `;
      this.els.missionsList.appendChild(card);
    }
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
      const atmHead = document.createElement('div');
      atmHead.className = 'shop-section-bar';
      atmHead.textContent = 'Weather & Time Conditions';
      this.els.eventsList.appendChild(atmHead);

      const envCard = document.createElement('div');
      envCard.className = 'env-selector-card';

      const wLabel = document.createElement('div');
      wLabel.className = 'card-sub-desc';
      wLabel.textContent = 'Weather';
      const wRow = document.createElement('div');
      wRow.className = 'env-chip-row';
      for (const wKey of VALID_WEATHER_MODES) {
        const active = (this.save.weatherMode || 'auto') === wKey;
        const meta = wKey === 'auto' ? { icon: '🔄', label: 'Dynamic' } : WEATHER_PRESETS[wKey];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `env-chip-btn ${active ? 'is-active' : ''}`;
        btn.textContent = `${meta.icon} ${meta.label}`;
        btn.addEventListener('click', () => {
          this.save.weatherMode = wKey;
          this._persistSave();
          this.audio.playClick();
          this.handlers.onWeatherChanged?.(wKey);
          this.refreshAllMenus();
          this._renderEventsContent();
        });
        wRow.appendChild(btn);
      }

      const tLabel = document.createElement('div');
      tLabel.className = 'card-sub-desc';
      tLabel.textContent = 'Time of Day';
      const tRow = document.createElement('div');
      tRow.className = 'env-chip-row';
      for (const tKey of VALID_TIME_MODES) {
        const active = (this.save.timeMode || 'auto') === tKey;
        const meta = tKey === 'auto' ? { icon: '🕒', label: 'Auto Cycle' } : TIME_PRESETS[tKey];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `env-chip-btn ${active ? 'is-active' : ''}`;
        btn.textContent = `${meta.icon} ${meta.label}`;
        btn.addEventListener('click', () => {
          this.save.timeMode = tKey;
          this._persistSave();
          this.audio.playClick();
          this.handlers.onTimeChanged?.(tKey);
          this.refreshAllMenus();
          this._renderEventsContent();
        });
        tRow.appendChild(btn);
      }

      envCard.append(wLabel, wRow, tLabel, tRow);
      this.els.eventsList.appendChild(envCard);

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
          ensureProgressionState(this.save);
          if (!this.save.visitedCities.includes(city.id)) {
            this.save.visitedCities.push(city.id);
          }
          this._evaluateAndNotifyAchievements({ inRun: false });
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
          this._recordRunAchievement('✅', m.label);
          this._showHudToast(`✅ Mission Done: ${m.label}`);
        }
      }
    }

    for (const wm of this.save.weeklyMissions || []) {
      if (wm.completed) continue;
      if (wm.id === eventId) {
        wm.progress = Math.min(wm.target, wm.progress + amount);
        if (wm.progress >= wm.target) {
          wm.completed = true;
          this._recordRunAchievement('📅', wm.label);
          this._showHudToast(`📅 Weekly Goal Ready: ${wm.label}`);
        }
      }
    }

    this._syncMissionCompletionsDelta();
    this._checkMissionSetComplete();
  }

  _checkMissionSetComplete() {
    if (!this.save.missions.every((m) => m.completed)) return false;
    this.save.missionTier += 1;
    if (this.save.baseMultiplier < 30) {
      this.save.baseMultiplier += 1;
    }
    this.save.totalCoins += 300;
    this.grantSeasonXp(60);
    this.save.missions = generateMissionSet(this.save.missionTier);
    this.audio.playReward();
    this._showHudToast('🌟 Set Complete! +1x Multiplier, +60 XP & +300 Coins!');
    return true;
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
    const prev = this._hudLast || (this._hudLast = {});
    const scoreText = snapshot.score.toLocaleString();
    if (prev.scoreText !== scoreText) {
      prev.scoreText = scoreText;
      this.els.hudScore.textContent = scoreText;
    }
    const coinsText = String(snapshot.coins);
    if (prev.coinsText !== coinsText) {
      prev.coinsText = coinsText;
      this.els.hudCoins.textContent = coinsText;
    }
    const boardsCount = this.save.hoverboards;
    if (prev.boardsCount !== boardsCount) {
      prev.boardsCount = boardsCount;
      this.els.hudBoards.textContent = String(boardsCount);
      this.els.btnHudBoard.disabled = boardsCount <= 0;
    }

    if (snapshot.cameraModeLabel && prev.camLabel !== snapshot.cameraModeLabel) {
      prev.camLabel = snapshot.cameraModeLabel;
      this.els.btnHudCamera.textContent = `📷 ${snapshot.cameraModeLabel}`;
    }
    if (this.els.hudFpsPill) {
      const showFps = Boolean(this.save.showFpsCounter);
      if (prev.showFps !== showFps) {
        prev.showFps = showFps;
        this.els.hudFpsPill.hidden = !showFps;
      }
      if (showFps) {
        const tierLabel = String(snapshot.qualityTier || snapshot.qualityMode || 'high').toUpperCase();
        const fpsText = `${Math.round(snapshot.fps || 60)} FPS · ${tierLabel}`;
        if (prev.fpsText !== fpsText) {
          prev.fpsText = fpsText;
          this.els.hudFpsPill.textContent = fpsText;
        }
      }
    }

    // Focus meter & vignette
    const pct = Math.round(snapshot.focusCharge || 0);
    const focusActive = Boolean(snapshot.focusActive);
    if (prev.focusPct !== pct || prev.focusActive !== focusActive) {
      prev.focusPct = pct;
      prev.focusActive = focusActive;
      this.els.hudFocusBar.value = pct;
      this.els.hudFocusLabel.textContent = focusActive
        ? 'ACTIVE!'
        : pct >= 100
          ? 'READY (F)'
          : `${pct}%`;
      this.els.btnHudFocus.disabled = pct < 100 && !focusActive;
      this.els.btnHudFocus.classList.toggle('is-ready', pct >= 100 && !focusActive);
      this.els.btnHudFocus.classList.toggle('is-active', focusActive);
      this.els.focusVignette.hidden = !focusActive;
    }
    if (this.els.speedFxLayer) {
      const fxIntensity = snapshot.isJetpack
        ? '1.000'
        : Math.min(1, Math.max(0, (snapshot.speedRatio || 0) * 0.9 + (focusActive ? 0.35 : 0))).toFixed(2);
      if (prev.fxIntensity !== fxIntensity) {
        prev.fxIntensity = fxIntensity;
        this.els.speedFxLayer.style.setProperty('--fx-intensity', fxIntensity);
      }
      const isJet = Boolean(snapshot.isJetpack);
      if (prev.isJet !== isJet) {
        prev.isJet = isJet;
        this.els.speedFxLayer.classList.toggle('is-jetpack', isJet);
      }
    }

    const multText = `${snapshot.multiplier}x`;
    const isBoosted = snapshot.multiplier > this.save.baseMultiplier + this.getPermanentAlbumBonus();
    if (prev.multText !== multText || prev.isBoosted !== isBoosted) {
      prev.multText = multText;
      prev.isBoosted = isBoosted;
      this.els.hudMultiplier.textContent = multText;
      this.els.hudMultiplier.classList.toggle('is-boosted', isBoosted);
    }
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
      if (snapshot.secretRouteRemaining > 0) {
        parts.push(`🌀 SECRET ROUTE · ${Math.ceil(snapshot.secretRouteRemaining)}s`);
      }
      const modeText = parts.join(' · ');
      if (prev.modeText !== modeText) {
        prev.modeText = modeText;
        this.els.hudModePill.hidden = parts.length === 0;
        if (parts.length > 0) this.els.hudModePill.textContent = modeText;
      }
    }
    if (this.els.hudGhostPill) {
      const d = snapshot.ghostDeltaMeters;
      const ghostKey = typeof d === 'number' && Number.isFinite(d) ? d.toFixed(1) : 'none';
      if (prev.ghostKey !== ghostKey) {
        prev.ghostKey = ghostKey;
        if (ghostKey !== 'none') {
          const ahead = d >= 0;
          const text = `👻 ${ahead ? '+' : '-'}${Math.abs(d).toFixed(1)}m ${ahead ? 'AHEAD' : 'BEHIND'}`;
          this.els.hudGhostPill.hidden = false;
          this.els.hudGhostPill.textContent = text;
          this.els.hudGhostPill.classList.toggle('is-ahead', ahead);
          this.els.hudGhostPill.classList.toggle('is-behind', !ahead);
        } else {
          this.els.hudGhostPill.hidden = true;
        }
      }
    }
    const stumbleDanger = Boolean(snapshot.stumbleDanger);
    if (prev.stumbleDanger !== stumbleDanger) {
      prev.stumbleDanger = stumbleDanger;
      this.els.stumbleBanner.hidden = !stumbleDanger;
    }
    if (stumbleDanger && this.els.hudStumbleBar) {
      this.els.hudStumbleBar.max = snapshot.stumbleWindow || 4;
      this.els.hudStumbleBar.value = Math.max(0, snapshot.stumbleTimer || 0);
    }

    // Track daily distance & board-challenge progress live
    const distDelta = Math.max(0, snapshot.distance - this.lastRunDistDelta);
    this.lastRunDistDelta = snapshot.distance;
    if (distDelta > 0) {
      const doneDailyDist = advanceDailyChallenge(this.save, 'distance', distDelta);
      if (doneDailyDist && !this._notifiedDailyChallengeIds.has(doneDailyDist.id)) {
        this._notifiedDailyChallengeIds.add(doneDailyDist.id);
        this._showToastBanner(`${doneDailyDist.icon} ${doneDailyDist.title} Ready! Claim in Missions!`);
      }
      for (const wm of this.save.weeklyMissions || []) {
        if (!wm.completed && wm.id === 'distance') {
          wm.progress = Math.min(wm.target, (wm.progress || 0) + distDelta);
          if (wm.progress >= wm.target) {
            wm.completed = true;
            this._showHudToast(`📅 Weekly Goal Ready: ${wm.label}`);
          }
        }
      }
    }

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
    this._syncMissionCompletionsDelta();
    this._checkMissionSetComplete();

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
        entry = { card, progress, timeEl, lastTimeStr: '', lastExpiring: null };
        this.powerUpCards.set(item.id, entry);
      }
      const nextTimeStr = `${item.remaining.toFixed(1)}s`;
      const isExpiring = Boolean(item.expiring);
      if (entry.lastTimeStr !== nextTimeStr) {
        entry.lastTimeStr = nextTimeStr;
        entry.progress.max = item.max;
        entry.progress.value = item.remaining;
        entry.timeEl.textContent = nextTimeStr;
      }
      if (entry.lastExpiring !== isExpiring) {
        entry.lastExpiring = isExpiring;
        entry.card.classList.toggle('is-expiring', isExpiring);
      }
    }
  }

  dispose() {
    this._abortController?.abort();
    this.syncManager?.dispose();
    this._stopReviveCountdown();
    this._clearShopFeedback();
  }

  showPauseDialog() {
    if (!this.els.pauseDialog.open) this.els.pauseDialog.showModal();
  }

  hidePauseDialog() {
    if (this.els.pauseDialog.open) this.els.pauseDialog.close();
  }

  openControlsGuide() {
    this.audio.playClick();
    if (this.els.controlsDialog && !this.els.controlsDialog.open) {
      this.els.controlsDialog.showModal();
    }
  }

  isAnyDialogOpen() {
    return (
      this.els.shopDialog.open ||
      this.els.missionsDialog.open ||
      this.els.eventsDialog.open ||
      this.els.settingsDialog.open ||
      Boolean(this.els.controlsDialog?.open) ||
      Boolean(this.els.backupDialog?.open) ||
      Boolean(this.els.profileDialog?.open) ||
      Boolean(this.els.leaderboardDialog?.open) ||
      Boolean(this.els.confirmDialog?.open) ||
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

  showGameOver({
    score,
    coins,
    distance,
    revivesUsed,
    nearMisses = 0,
    maxNearMissCombo = 0,
    durationSec = undefined,
    modeId = 'classic',
    timedComplete = false,
    highlightDataUrl = null,
    highlightCaption = '',
  }) {
    ensureProgressionState(this.save);
    const newCoins = Math.max(0, coins - this.creditedRunCoins);
    this.creditedRunCoins = coins;
    const deltaDist = Math.max(0, distance - (this.creditedRunDistance || 0));
    this.creditedRunDistance = Math.max(this.creditedRunDistance || 0, distance);
    this.save.totalCoins += newCoins;
    this.save.stats.lifetimeCoins = (this.save.stats.lifetimeCoins || 0) + newCoins;
    this.save.stats.totalDistance += deltaDist;
    this.save.stats.bestDistance = Math.max(this.save.stats.bestDistance || 0, distance);
    if (maxNearMissCombo > 0) {
      this.save.stats.maxNearMissCombo = Math.max(this.save.stats.maxNearMissCombo || 0, maxNearMissCombo);
    }
    if (!this.runCountedCompleted) {
      this.save.stats.runsCompleted = (this.save.stats.runsCompleted || 0) + 1;
      const charId = this.save.equippedCharacter || 'jake';
      this.save.charUsage[charId] = (this.save.charUsage[charId] || 0) + 1;
      this.runCountedCompleted = true;
    }

    const verifiedXp = calculateVerifiedRunXp({
      distance,
      coins,
      score,
      nearMisses,
      missionsCompletedThisRun: this.runMissionsCompletedCount || 0,
      durationSec,
      timedComplete,
    });
    const deltaXp = Math.max(0, verifiedXp.totalXp - (this.creditedRunXp || 0));
    this.creditedRunXp = Math.max(this.creditedRunXp || 0, verifiedXp.totalXp);
    const lvRes = this.grantSeasonXp(deltaXp, 'run', null, { suppressModal: true });
    const achRes = this._evaluateAndNotifyAchievements({ inRun: false, suppressModal: true });
    const totalXpThisRun = Math.max(verifiedXp.totalXp, this.runXpGained || 0);
    const lp = getLevelProgress(this.save.playerXp);
    const leveledUpThisRun = Boolean(lvRes?.leveledUp || achRes?.levelResult?.leveledUp);

    if (modeId === 'rooftop' && distance >= 120) {
      this.unlockSticker('stk_rooftop');
    }

    if (!this.save.modeBestScores) this.save.modeBestScores = {};
    this.save.modeBestScores[modeId] = Math.max(this.save.modeBestScores[modeId] || 0, score);

    const prevBest = this.save.highScore;
    const isNewBest = score > prevBest;
    if (isNewBest) {
      this.save.highScore = score;
      this._recordRunAchievement('🏆', 'New Personal Best!');
      this.audio.playVictory?.();
    }
    if (this.save.stats.runsCompleted === 1) {
      this._recordRunAchievement('🎉', 'First Subway Run');
    }
    if (distance >= 500) {
      this._recordRunAchievement('⚡', '500m Track Sprinter');
    }
    if (coins >= 100) {
      this._recordRunAchievement('🪙', '100 Coin Haul');
    }
    if (timedComplete) {
      this._recordRunAchievement('⏱️', 'Run Mode Completed');
    }
    if (leveledUpThisRun) {
      this._recordRunAchievement('⬆️', `Level Up! LV ${lp.level}`);
    }

    this._persistSave();
    if (this.onlineClient?.isSignedIn?.() && (score > 0 || distance > 0)) {
      const totalMult = this.save.baseMultiplier + this.getPermanentAlbumBonus();
      this.onlineClient
        .submitRun({
          score,
          distance,
          coins,
          nearMisses,
          durationSec: Math.max(0, Math.floor(Number(durationSec) || 0)),
          multiplier: Math.max(1, Math.min(50, totalMult)),
          modeId,
          cityId: this.save.activeCity || 'mumbai',
          runToken: this.runToken || undefined,
        })
        .catch(() => {});
      this.onlineClient.syncAchievements(this.save).catch(() => {});
    }
    this.syncManager?.syncNow?.().catch?.(() => {});

    this.lastRunStats = { score, coins, distance, isNewBest, xpEarned: totalXpThisRun, level: lp.level };

    if (this.els.gameoverTitle) {
      this.els.gameoverTitle.textContent = timedComplete ? 'Mode Complete!' : 'Run Finished!';
    }
    if (this.els.goPbLine) {
      const lvLabel = `LV ${lp.level} (${lp.currentLevelXp}/${lp.requiredForNext} XP)`;
      this.els.goPbLine.textContent = isNewBest
        ? `🔥 Beat previous PB (${prevBest.toLocaleString()}) · ${lvLabel}`
        : `Personal Best: ${this.save.highScore.toLocaleString()} · ${lvLabel}`;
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
    this.els.goCoins.textContent = coins.toLocaleString();
    this.els.goDistance.textContent = `${distance}m`;
    if (this.els.goXp) {
      this.els.goXp.textContent = `+${totalXpThisRun} XP`;
    }
    if (this.els.goAchievementsWrap && this.els.goAchievementsList) {
      const achs = (this.runAchievements || []).slice(0, 6);
      this.els.goAchievementsList.replaceChildren();
      this.els.goAchievementsWrap.hidden = achs.length === 0;
      for (const ach of achs) {
        const chip = document.createElement('span');
        chip.className = 'go-ach-chip';
        chip.innerHTML = `<span aria-hidden="true">${escapeHtml(ach.icon)}</span><span>${escapeHtml(ach.name)}</span>`;
        this.els.goAchievementsList.appendChild(chip);
      }
    }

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
