# Compliance & Monetization Guide

> **Disclaimer:** This document provides engineering architecture guidance for all-ages game compliance — it is **not legal advice**. Review requirements with qualified counsel before publishing commercially.

## Current Default State (Safe by Default)

All external ad SDKs and in-app billing are **OFF** in `src/game/config.js`:

- `adsEnabled: false`
- `adProvider: 'none'`
- `adsTestMode: true`
- `forceChildSafeAds: true`
- `billingEnabled: false`

No external ad scripts or tracking SDKs load while `adsEnabled` is `false`.

## Platform Ad Rules

- **Android / Google Play Store**: Must use **Google AdMob** (`@capacitor-community/admob`). Do **not** embed standard AdSense inside a native WebView.
- **Web / GitHub Pages**: Use **AdSense H5 Games Ads** (`window.adBreak`) once approved.

## 4-Layer Child-Safety Defense (COPPA / GDPR-K / PIPEDA / Google Play Families)

1. **Neutral Age Screen** (`src/game/compliance.js`): Equal-sized buttons (`Under 13`, `13 – 17`, `18+`) with zero nudging. Stored **locally on-device only** (never transmitted to a server).
2. **Code-Level Safe Flags** (`getAdComplianceParams()`): Fails safe to `under13` and emits:
   - `tagForChildDirectedTreatment: 1` (COPPA / TFCD)
   - `tagForUnderAgeOfConsent: 1` (GDPR-K / TFUA)
   - `maxAdContentRating: 'G'` (strict mode)
   - `nonPersonalizedAdsOnly: true` (`npa: 1`)
3. **Ad Console Controls**: After AdMob/AdSense approval, set maximum ad content rating to **`G`** and block sensitive categories (gambling, dating, alcohol, weapons, politics, mature games, etc.).
4. **UX & Multiplayer Safety**:
   - Interstitials **only between matches** (never mid-gameplay), honoring `!adsRemoved` and `interstitialCooldownSec` (120s).
   - Rewarded ads strictly **opt-in**.
   - **Parental Gate** (randomized arithmetic prompt) required before real-money purchases, Remove Ads, Restore Purchases, or external links (Privacy Policy).
   - **Anonymous Multiplayer Only**: Random room codes and preset safe emotes (`GG!`, `Nice shot!`, `Whoa!`, `Rematch!`). Zero free-text chat, zero voice chat, zero public profiles.

## Earned vs Real-Money Items

- **Earned-currency items (free)**: All arenas and ball skins are unlockable using match coins without spending money.
- **Optional Real-Money SKUs**: `remove_ads` (non-consumable), `pro_arenas_bundle`, `coins_500`. Always paired with **Restore Purchases** behind the Parental Gate.

## Flipping Feature Flags After Approval

1. Install `@capacitor-community/admob` (and/or Play Billing plugin) and run `npx cap sync android`.
2. Add your public AdMob App ID to `android/app/src/main/AndroidManifest.xml` (or approved H5 script to `index.html`).
3. Populate public IDs in `src/game/config.js`, set `adsEnabled: true`, `adProvider: 'admob'` (or `'adsense_h5'`).
4. Keep `adsTestMode: true` and `forceChildSafeAds: true` during QA on real devices (never click live ads!).
5. Set `adsTestMode: false`, update Play Console **Ads** + **Data safety** declarations, and trigger **Bump Version & Release**.
