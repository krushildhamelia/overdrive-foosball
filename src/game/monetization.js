import { GAME_CONFIG, ARENA_THEMES, BALL_SKINS } from './config.js';
import { getAdComplianceParams } from './compliance.js';

const SAVE_KEY = 'overdrive_foosball_save_v1';

const DEFAULT_SAVE = {
  coins: 120,
  wins: 0,
  matches: 0,
  goalsScored: 0,
  stageCleared: 1,
  adsRemoved: false,
  ownedArenas: ['classic'],
  ownedBalls: ['classic'],
  selectedArena: 'classic',
  selectedBall: 'classic',
  consumables: {
    powerStart: 1, // free starting thunder boost charge
  },
  lastInterstitialAt: 0,
  muted: false,
};

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return structuredClone(DEFAULT_SAVE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_SAVE),
      ...parsed,
      consumables: {
        ...DEFAULT_SAVE.consumables,
        ...(parsed.consumables || {}),
      },
      ownedArenas: Array.isArray(parsed.ownedArenas) ? Array.from(new Set(['classic', ...parsed.ownedArenas])) : ['classic'],
      ownedBalls: Array.isArray(parsed.ownedBalls) ? Array.from(new Set(['classic', ...parsed.ownedBalls])) : ['classic'],
    };
  } catch {
    return structuredClone(DEFAULT_SAVE);
  }
}

export class MonetizationStore {
  constructor() {
    this.state = loadSave();
    this.listeners = new Set();
    this.unlockAllOverride = false;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore storage quota errors
    }
    for (const fn of this.listeners) fn(this.state);
  }

  setUnlockAllOverride(enabled) {
    this.unlockAllOverride = Boolean(enabled);
    this.emit();
  }

  get coins() {
    return this.state.coins;
  }

  get adsRemoved() {
    return this.state.adsRemoved;
  }

  get muted() {
    return this.state.muted;
  }

  setMuted(muted) {
    this.state.muted = Boolean(muted);
    this.emit();
  }

  addCoins(amount) {
    this.state.coins = Math.max(0, this.state.coins + Math.round(amount));
    this.emit();
  }

  setAdsRemoved(val) {
    this.state.adsRemoved = Boolean(val);
    this.emit();
  }

  unlockAllCosmetics() {
    this.state.ownedArenas = ARENA_THEMES.map((a) => a.id);
    this.state.ownedBalls = BALL_SKINS.map((b) => b.id);
    this.emit();
  }

  ownsArena(id) {
    return this.unlockAllOverride || this.state.ownedArenas.includes(id);
  }

  ownsBall(id) {
    return this.unlockAllOverride || this.state.ownedBalls.includes(id);
  }

  selectOrBuyArena(id) {
    const theme = ARENA_THEMES.find((a) => a.id === id);
    if (!theme) return { ok: false, reason: 'not_found' };
    if (this.ownsArena(id)) {
      this.state.selectedArena = id;
      this.emit();
      return { ok: true, equipped: true };
    }
    if (this.state.coins < theme.cost) {
      return { ok: false, reason: 'insufficient_coins' };
    }
    this.state.coins -= theme.cost;
    this.state.ownedArenas.push(id);
    this.state.selectedArena = id;
    this.emit();
    return { ok: true, purchased: true };
  }

  selectOrBuyBall(id) {
    const skin = BALL_SKINS.find((b) => b.id === id);
    if (!skin) return { ok: false, reason: 'not_found' };
    if (this.ownsBall(id)) {
      this.state.selectedBall = id;
      this.emit();
      return { ok: true, equipped: true };
    }
    if (this.state.coins < skin.cost) {
      return { ok: false, reason: 'insufficient_coins' };
    }
    this.state.coins -= skin.cost;
    this.state.ownedBalls.push(id);
    this.state.selectedBall = id;
    this.emit();
    return { ok: true, purchased: true };
  }

  recordMatchResult({ won, goalsScored, mode }) {
    this.state.matches += 1;
    this.state.goalsScored += goalsScored;
    let earned = 15 + goalsScored * 5;
    if (won) {
      this.state.wins += 1;
      earned += mode === 'ai' ? 35 : 25;
      if (mode === 'ai') {
        this.state.stageCleared = Math.min(12, this.state.stageCleared + 1);
      }
    }
    this.state.coins += earned;
    this.emit();
    return earned;
  }

  getSelectedArena() {
    return ARENA_THEMES.find((a) => a.id === this.state.selectedArena) || ARENA_THEMES[0];
  }

  getSelectedBall() {
    return BALL_SKINS.find((b) => b.id === this.state.selectedBall) || BALL_SKINS[0];
  }

  resetProgress() {
    this.state = structuredClone(DEFAULT_SAVE);
    this.emit();
  }

  // ---------- Ad Adapter Hooks (No-op while adsEnabled === false) ----------

  canShowInterstitial() {
    if (!GAME_CONFIG.adsEnabled || GAME_CONFIG.adProvider === 'none') return false;
    if (this.state.adsRemoved) return false;
    if (this.state.matches < GAME_CONFIG.interstitialMinStage) return false;
    const elapsedSec = (Date.now() - this.state.lastInterstitialAt) / 1000;
    return elapsedSec >= GAME_CONFIG.interstitialCooldownSec;
  }

  async maybeShowInterstitial(placement = 'between_matches') {
    if (!this.canShowInterstitial()) return { shown: false, reason: 'gated' };
    const compliance = getAdComplianceParams();
    if (GAME_CONFIG.adsTestMode) {
      this.state.lastInterstitialAt = Date.now();
      this.emit();
      return { shown: true, testMode: true, placement, compliance };
    }
    // Live AdMob / AdSense H5 adapter plugs in here after approval.
    return { shown: false, reason: 'provider_not_initialized', compliance };
  }

  async showRewardedAd(rewardCoins = 40) {
    if (!GAME_CONFIG.adsEnabled || GAME_CONFIG.adProvider === 'none') {
      return { ok: false, reason: 'ads_disabled' };
    }
    const compliance = getAdComplianceParams();
    if (GAME_CONFIG.adsTestMode) {
      this.addCoins(rewardCoins);
      return { ok: true, testMode: true, rewardCoins, compliance };
    }
    return { ok: false, reason: 'provider_not_initialized', compliance };
  }

  // ---------- Billing Adapter Hooks (No-op while billingEnabled === false) ----------

  async purchaseSku(sku) {
    if (!GAME_CONFIG.billingEnabled) {
      return { ok: false, reason: 'billing_disabled' };
    }
    if (GAME_CONFIG.billingSandboxMode) {
      if (sku === GAME_CONFIG.skus.removeAds) this.setAdsRemoved(true);
      if (sku === GAME_CONFIG.skus.proBundle) {
        this.setAdsRemoved(true);
        this.unlockAllCosmetics();
      }
      if (sku === GAME_CONFIG.skus.coinPackSmall) this.addCoins(500);
      return { ok: true, sandbox: true, sku };
    }
    return { ok: false, reason: 'store_not_connected' };
  }

  async restorePurchases() {
    if (!GAME_CONFIG.billingEnabled) {
      return { ok: false, reason: 'billing_disabled' };
    }
    return { ok: true, restored: this.state.adsRemoved ? [GAME_CONFIG.skus.removeAds] : [] };
  }
}
