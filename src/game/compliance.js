import { GAME_CONFIG } from './config.js';

const AGE_KEY = 'overdrive_foosball_age_band_v1';

/**
 * Valid age bands stored strictly locally on-device (never sent to a server).
 */
export const AGE_BANDS = {
  UNDER13: 'under13',
  TEEN: 'teen13_17',
  ADULT: 'adult18',
};

let adminBypassAgeGate = false;

export function setComplianceAdminBypass(enabled) {
  adminBypassAgeGate = Boolean(enabled);
}

export function getSavedAgeBand() {
  try {
    const val = localStorage.getItem(AGE_KEY);
    if (val === AGE_BANDS.UNDER13 || val === AGE_BANDS.TEEN || val === AGE_BANDS.ADULT) {
      return val;
    }
  } catch {
    // ignore storage failures
  }
  return null;
}

export function hasCompletedAgeScreen() {
  if (adminBypassAgeGate) return true;
  return getSavedAgeBand() !== null;
}

export function saveAgeBand(band) {
  if (band !== AGE_BANDS.UNDER13 && band !== AGE_BANDS.TEEN && band !== AGE_BANDS.ADULT) {
    return;
  }
  try {
    localStorage.setItem(AGE_KEY, band);
  } catch {
    // ignore storage failures
  }
}

export function resetAgeBand() {
  try {
    localStorage.removeItem(AGE_KEY);
  } catch {
    // ignore storage failures
  }
}

/**
 * Returns child-safety ad flags (fails safe to under13).
 * Complies with COPPA (TFCD), GDPR-K (TFUA), PIPEDA, and Google Play Families.
 */
export function getAdComplianceParams() {
  const band = getSavedAgeBand() || AGE_BANDS.UNDER13;
  const strict = GAME_CONFIG.forceChildSafeAds || band === AGE_BANDS.UNDER13;
  const minor = strict || band === AGE_BANDS.TEEN;

  return {
    ageBand: band,
    tagForChildDirectedTreatment: strict ? 1 : 0, // TFCD
    tagForUnderAgeOfConsent: minor ? 1 : 0, // TFUA
    maxAdContentRating: strict ? 'G' : 'PG',
    nonPersonalizedAdsOnly: strict ? true : minor,
    npa: strict || minor ? 1 : 0,
  };
}

/**
 * Generates a randomized arithmetic challenge for the Parental Gate.
 * Required before real-money purchases, Remove Ads, Restore Purchases, or external links.
 */
export function createParentalGateChallenge() {
  const a = 4 + Math.floor(Math.random() * 6); // 4..9
  const b = 3 + Math.floor(Math.random() * 7); // 3..9
  const multiply = Math.random() > 0.45;
  if (multiply) {
    return {
      prompt: `What is ${a} × ${b}?`,
      answer: a * b,
    };
  }
  const c = 12 + Math.floor(Math.random() * 14);
  return {
    prompt: `What is ${c} + ${b}?`,
    answer: c + b,
  };
}

export function shouldBypassParentalGate() {
  return adminBypassAgeGate;
}
