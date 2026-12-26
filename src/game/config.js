/**
 * Central feature flags and store/ad configuration.
 * ALL monetization and external ad scripts are OFF by default until approved.
 */
export const GAME_CONFIG = {
  appName: 'Overdrive Foosball',
  version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0',
  buildChannel: typeof __BUILD_CHANNEL__ !== 'undefined' ? __BUILD_CHANNEL__ : 'release',
  defaultTargetScore: 7,
  matchTimeOptions: [0, 90, 180], // 0 = first to targetScore

  // Ads (OFF until approved by AdMob / AdSense)
  adsEnabled: false,
  adProvider: 'none', // 'none' | 'admob' | 'adsense_h5'
  adsTestMode: true,
  forceChildSafeAds: true,
  interstitialCooldownSec: 120,
  interstitialMinStage: 2,

  // Billing (OFF until Play Store / store setup is approved)
  billingEnabled: false,
  billingSandboxMode: false,

  // Public IDs (placeholders only — never store secret keys client-side)
  adsenseClientId: '',
  admob: {
    androidAppId: '',
    interstitialUnitId: '',
    rewardedUnitId: '',
  },

  skus: {
    removeAds: 'com.overdrivefoosball.remove_ads',
    proBundle: 'com.overdrivefoosball.pro_arenas_bundle',
    coinPackSmall: 'com.overdrivefoosball.coins_500',
  },

  privacyPolicyUrl: 'https://example.com/overdrive-foosball/privacy',
};

export const ARENA_THEMES = [
  {
    id: 'classic',
    name: 'Emerald Turf',
    cost: 0,
    pitch: '#167a54',
    stripe: '#19895e',
    line: '#eafaf2',
    cabinet: '#4b2d1b',
    trim: '#c9a66b',
    bg: '#0c2329',
    accent: '#28d8a1',
    ambient: 0xffffff,
    p1: '#1d78f2',
    p2: '#f04e42',
  },
  {
    id: 'cyber',
    name: 'Neon Stadium',
    cost: 120,
    pitch: '#10243d',
    stripe: '#142d4c',
    line: '#45f5e5',
    cabinet: '#1c2233',
    trim: '#557099',
    bg: '#07111f',
    accent: '#45f5e5',
    ambient: 0xcde8ff,
    p1: '#00d2ff',
    p2: '#ff4f8b',
  },
  {
    id: 'frost',
    name: 'Glacier Rink',
    cost: 220,
    pitch: '#28718c',
    stripe: '#2e819f',
    line: '#f2fbff',
    cabinet: '#233b4a',
    trim: '#9fd7ea',
    bg: '#0f2736',
    accent: '#7fe3ff',
    ambient: 0xe6f8ff,
    p1: '#2161e8',
    p2: '#ff6f3d',
  },
  {
    id: 'sunset',
    name: 'Gold Championship',
    cost: 350,
    pitch: '#1c6d56',
    stripe: '#217d63',
    line: '#fff2cc',
    cabinet: '#3d2219',
    trim: '#e4b75c',
    bg: '#231618',
    accent: '#ffbc42',
    ambient: 0xffe8c9,
    p1: '#26a69a',
    p2: '#f4511e',
  },
];

export const BALL_SKINS = [
  { id: 'classic', name: 'Classic Match', cost: 0, color: '#ffffff', pattern: '#1b222a', emissive: '#000000', trail: '#ffffff' },
  { id: 'plasma', name: 'Cyan Plasma', cost: 100, color: '#c4faff', pattern: '#0082a8', emissive: '#00c4ff', trail: '#38e8ff' },
  { id: 'golden', name: 'Crown Gold', cost: 200, color: '#ffe382', pattern: '#9e6200', emissive: '#ffb300', trail: '#ffd54f' },
  { id: 'magma', name: 'Solar Strike', cost: 300, color: '#ffb899', pattern: '#8c1d00', emissive: '#ff5100', trail: '#ff6e40' },
];

export const SAFE_EMOTES = ['GG!', 'Nice shot!', 'Whoa!', 'Rematch!'];
