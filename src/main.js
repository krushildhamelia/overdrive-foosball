import './styles.css';
import { ARENA_THEMES, BALL_SKINS, SAFE_EMOTES, GAME_CONFIG } from './game/config.js';
import { TABLE, POWERUP_DEFS } from './game/constants.js';
import { FoosballSimulation } from './game/physics.js';
import { FoosballRenderer3D } from './game/renderer3d.js';
import { SoundEngine } from './game/audio.js';
import { MonetizationStore } from './game/monetization.js';
import { WifiMultiplayer } from './game/network.js';
import {
  AGE_BANDS,
  hasCompletedAgeScreen,
  saveAgeBand,
  getSavedAgeBand,
  getAdComplianceParams,
  createParentalGateChallenge,
  shouldBypassParentalGate,
} from './game/compliance.js';
import { createAdminController } from '@admin-module';

// ---------- Mobile/iPad Safari Touch & Zoom Hardening ----------
function installTouchGuards() {
  for (const evt of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(evt, (e) => e.preventDefault(), { passive: false });
  }
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1) {
        e.preventDefault();
        return;
      }
      if (!e.target.closest('.dialog-content')) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  let lastTouchEndAt = 0;
  document.addEventListener(
    'touchend',
    (e) => {
      const now = Date.now();
      const tag = e.target?.tagName;
      if (now - lastTouchEndAt <= 320 && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
      }
      lastTouchEndAt = now;
    },
    { passive: false }
  );

  const root = document.getElementById('game-root');
  root?.addEventListener('dblclick', (e) => e.preventDefault());
}

installTouchGuards();

// ---------- Core Systems ----------
const canvas = document.getElementById('game-canvas');
const uiLayer = document.getElementById('ui-layer');
const store = new MonetizationStore();
const sfx = new SoundEngine();
sfx.setMuted(store.muted);

let paused = false;
let selectedDifficulty = 'pro';
let localRole = 'solo'; // 'solo' | 'local2p' | 'lan_host' | 'lan_guest'
let cameraIndex = 0;
const cameraPresets = ['broadcast', 'topdown', 'side'];
let debugHudVisible = false;
let netSendAcc = 0;
let fpsSamples = [];
let toastTimer = null;
let noticeTimer = null;

// Simulation & Renderer (avoid TDZ by passing callbacks cleanly)
let renderer = null;
const sim = new FoosballSimulation({
  mode: 'ai',
  aiDifficulty: selectedDifficulty,
  onEvent: (ev) => handleSimEvent(ev),
});
sim.phase = 'menu';

renderer = new FoosballRenderer3D(canvas, store.getSelectedArena(), store.getSelectedBall());

// Wi-Fi Multiplayer
const net = new WifiMultiplayer({
  onStatus: (text) => {
    const el = document.getElementById('wifi-status-text');
    if (el) el.textContent = text;
  },
  onPeerReady: ({ role }) => {
    closeDialog();
    startWifiMatch(role);
    showNotice(role === 'host' ? 'Opponent connected! Match live!' : 'Joined Host! You play RED');
  },
  onPeerClosed: () => {
    if (localRole === 'lan_host' || localRole === 'lan_guest') {
      showNotice('Opponent left the Wi-Fi match');
      returnToMenu();
    }
  },
  onMessage: (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'guest_input' && localRole === 'lan_host') {
      sim.setPlayerInput(2, { slide: msg.slide, kickPressed: msg.kick });
    } else if (msg.type === 'guest_back_kick' && localRole === 'lan_host') {
      sim.triggerKick(2, msg.power || 0.72, -1);
    } else if (msg.type === 'guest_fwd_kick' && localRole === 'lan_host') {
      sim.triggerKick(2, msg.power || 0.72, 1);
    } else if (msg.type === 'snapshot' && localRole === 'lan_guest') {
      sim.applySnapshot(msg.snap, 0.65);
      updateHud();
    } else if (msg.type === 'emote') {
      showCenterToast(`${msg.from === 1 ? 'BLUE' : 'RED'}: ${msg.text}`, 1400);
      sfx.playEmote();
    } else if (msg.type === 'rematch' && localRole === 'lan_host') {
      sim.resetMatch();
      closeDialog();
    }
  },
});

// ---------- Build Static HUD Shell ----------
uiLayer.innerHTML = `
  <div class="top-bar">
    <div class="pill-group" id="left-pills">
      <div class="stat-pill coin-pill" id="coin-display">🪙 0</div>
      <button type="button" class="pill-btn" id="btn-shop" aria-label="Open Arena and Ball Shop">🎨 Shop</button>
      <button type="button" class="pill-btn" id="btn-cam" aria-label="Switch Camera Angle">🎥 3D</button>
    </div>

    <div class="hud-score" id="hud-score" hidden>
      <div class="score-team blue"><span class="score-tag">BLUE</span><span id="score-1">0</span></div>
      <div class="score-divider" id="score-meta">TO 7</div>
      <div class="score-team red"><span id="score-2">0</span><span class="score-tag">RED</span></div>
    </div>

    <div class="pill-group" id="right-pills">
      <button type="button" class="pill-btn" id="btn-mute" aria-label="Toggle Sound">
        <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.5 8.5a5 5 0 0 1 0 7"></path><path d="M19 5a9 9 0 0 1 0 14"></path></svg>
      </button>
      <button type="button" class="pill-btn" id="btn-pause" aria-label="Pause Game" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="8" y1="5" x2="8" y2="19"></line><line x1="16" y1="5" x2="16" y2="19"></line></svg>
      </button>
      <button type="button" class="pill-btn" id="btn-settings" aria-label="Privacy and Settings">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01A1.65 1.65 0 0 0 10 3.09V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
      </button>
    </div>
  </div>

  <div class="twist-banner" id="twist-banner" hidden></div>
  <div class="touch-bar top-player" id="touch-p2" hidden>
    <div class="slide-pad red" data-team="2"><span>DRAG TO SLIDE</span><div class="slide-thumb"></div></div>
    <button type="button" class="rev-btn" data-rev="2" aria-label="Red Back Kick">▼ BACK</button>
    <button type="button" class="kick-btn red" data-kick="2" aria-label="Red Forward Kick"><div class="kick-charge-fill" id="charge-2"></div><span>▲ KICK</span></button>
  </div>

  <div class="menu-overlay" id="menu-overlay">
    <div class="title-block">
      <h1>OVERDRIVE <span>FOOSBALL</span></h1>
      <div class="subtitle-badge">3D · POWERUPS · ARENA TWISTS</div>
    </div>
    <div class="menu-card">
      <div class="diff-row" role="radiogroup" aria-label="AI Difficulty">
        <button type="button" class="diff-chip" data-diff="rookie">Rookie AI</button>
        <button type="button" class="diff-chip active" data-diff="pro">Pro AI</button>
        <button type="button" class="diff-chip" data-diff="turbo">Turbo AI</button>
      </div>
      <button type="button" class="btn-primary" id="btn-play-ai">▶ PLAY SOLO (VS AI)</button>
      <button type="button" class="btn-accent" id="btn-play-local">👥 SAME DEVICE (2P)</button>
      <button type="button" class="btn-secondary" id="btn-play-wifi">📶 WI-FI MULTIPLAYER</button>
    </div>
  </div>

  <div style="position:relative;z-index:20;display:flex;flex-direction:column;gap:0.3rem;margin-top:auto;pointer-events:none;">
    <div class="pill-group" style="justify-content:space-between;align-items:center;pointer-events:auto;" id="match-footer-pills" hidden>
      <div class="effect-strip" id="effects-p1"></div>
      <div class="emote-row" id="emote-bar"></div>
      <div class="effect-strip" id="effects-p2"></div>
    </div>

    <div class="touch-bar bottom-player" id="touch-p1" hidden>
      <div class="slide-pad blue" data-team="1"><span>DRAG TO SLIDE</span><div class="slide-thumb"></div></div>
      <button type="button" class="rev-btn" data-rev="1" aria-label="Blue Back Kick">▼ BACK</button>
      <button type="button" class="kick-btn blue" data-kick="1" aria-label="Blue Forward Kick"><div class="kick-charge-fill" id="charge-1"></div><span>▲ KICK</span></button>
    </div>

    <div class="key-hint" id="key-hint" hidden>Drag pitch to slide · Flick up/down to kick · A/D · Space/W (Fwd) · S (Back)</div>
  </div>

  <div class="center-toast" id="center-toast" hidden></div>
  <div class="notice-toast" id="notice-toast" hidden></div>
  <div class="debug-hud" id="debug-hud" hidden></div>
`;

// Mount native modal dialog directly under #game-root so it never inherits pointer-events: none
const dialogShell = document.createElement('dialog');
dialogShell.className = 'game-dialog';
dialogShell.id = 'game-dialog';
dialogShell.setAttribute('closedby', 'any');
dialogShell.setAttribute('aria-labelledby', 'dialog-title');
dialogShell.innerHTML = `
  <div class="dialog-head">
    <h2 id="dialog-title">Menu</h2>
    <button type="button" class="dialog-close" id="dialog-close" aria-label="Close dialog">✕</button>
  </div>
  <div class="dialog-content" id="dialog-content"></div>
`;
document.getElementById('game-root').appendChild(dialogShell);

// Elements
const coinDisplay = document.getElementById('coin-display');
const hudScore = document.getElementById('hud-score');
const score1El = document.getElementById('score-1');
const score2El = document.getElementById('score-2');
const scoreMetaEl = document.getElementById('score-meta');
const twistBanner = document.getElementById('twist-banner');
const menuOverlay = document.getElementById('menu-overlay');
const btnMute = document.getElementById('btn-mute');
const btnPause = document.getElementById('btn-pause');
const btnCam = document.getElementById('btn-cam');
const touchP1 = document.getElementById('touch-p1');
const touchP2 = document.getElementById('touch-p2');
const matchFooter = document.getElementById('match-footer-pills');
const keyHint = document.getElementById('key-hint');
const effectsP1 = document.getElementById('effects-p1');
const effectsP2 = document.getElementById('effects-p2');
const centerToast = document.getElementById('center-toast');
const noticeToast = document.getElementById('notice-toast');
const debugHud = document.getElementById('debug-hud');
const dialog = document.getElementById('game-dialog');
const dialogTitle = document.getElementById('dialog-title');
const dialogContent = document.getElementById('dialog-content');

// Light-dismiss fallback for browsers without native closedby support (Safari)
if (!('closedBy' in HTMLDialogElement.prototype)) {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      rect.top <= event.clientY &&
      event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX &&
      event.clientX <= rect.left + rect.width;
    if (!inside) dialog.close();
  });
}

document.getElementById('dialog-close').addEventListener('click', closeDialog);

function openDialog({ title, content, wide = false, dismissible = true }) {
  dialogTitle.textContent = title;
  dialogContent.innerHTML = '';
  if (typeof content === 'string') dialogContent.innerHTML = content;
  else dialogContent.appendChild(content);
  dialog.classList.toggle('is-wide', Boolean(wide));
  dialog.setAttribute('closedby', dismissible ? 'any' : 'none');
  document.getElementById('dialog-close').hidden = !dismissible;
  if (!dialog.open) dialog.showModal();
}

function closeDialog() {
  if (dialog.open) dialog.close();
}

function showCenterToast(text, duration = 1200) {
  clearTimeout(toastTimer);
  centerToast.textContent = text;
  centerToast.hidden = false;
  toastTimer = setTimeout(() => {
    centerToast.hidden = true;
  }, duration);
}

function showNotice(text, duration = 2600) {
  clearTimeout(noticeTimer);
  noticeToast.textContent = text;
  noticeToast.hidden = false;
  noticeTimer = setTimeout(() => {
    noticeToast.hidden = true;
  }, duration);
}

// Render preset safe emotes (child-safe: zero free text chat)
const emoteBar = document.getElementById('emote-bar');
for (const emote of SAFE_EMOTES) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'emote-btn';
  b.textContent = emote;
  b.addEventListener('click', () => {
    sfx.unlock();
    sfx.playEmote();
    const myTeam = localRole === 'lan_guest' ? 2 : 1;
    showCenterToast(`${myTeam === 1 ? 'BLUE' : 'RED'}: ${emote}`, 1200);
    if (localRole === 'lan_host' || localRole === 'lan_guest') {
      net.send({ type: 'emote', from: myTeam, text: emote });
    }
  });
  emoteBar.appendChild(b);
}

// ---------- Admin Controller (No-op stub in release builds!) ----------
const admin = createAdminController({
  openDialog,
  closeDialog,
  notify: showNotice,
  hooks: {
    getPhysicsConfig: () => ({ ...sim.tuning }),
    updatePhysicsConfig: (patch) => Object.assign(sim.tuning, patch),
    unlockAll: () => {
      store.setUnlockAllOverride(true);
      store.unlockAllCosmetics();
    },
    addCoins: (amt) => store.addCoins(amt),
    toggleAdsRemoved: () => store.setAdsRemoved(!store.adsRemoved),
    resetSave: () => {
      store.resetProgress();
      renderer.applyTheme(store.getSelectedArena(), store.getSelectedBall());
    },
    spawnPowerup: (id) => sim.spawnPowerup(id),
    triggerTwist: (id) => sim.triggerTwist(id),
    awardGoal: (team) => sim.awardGoal(team),
    setMatchPoint: () => {
      sim.score[1] = sim.targetScore - 1;
      sim.score[2] = sim.targetScore - 1;
      updateHud();
    },
    spawnExtraBall: () => sim.spawnBall({ kind: 'gold', x: 0, z: 0, y: 2.3, vx: (Math.random() - 0.5) * 6, vz: 6 }),
    clearEffects: () => sim.clearEffects(),
    resetBall: () => {
      if (sim.balls[0]) {
        sim.balls[0].x = 0;
        sim.balls[0].z = 0;
        sim.balls[0].vx = 0;
        sim.balls[0].vz = 0;
        sim.balls[0].y = 1.6;
      }
    },
    restartMatch: () => sim.resetMatch(),
    setDebugOverlay: (on) => {
      debugHudVisible = on;
      debugHud.hidden = !on;
    },
    setLatencyMs: (ms) => net.setLatencyMs(ms),
  },
});

if (admin.available) {
  admin.mountButton(document.getElementById('right-pills'));
}

// ---------- Store UI & Sync ----------
const ICON_SOUND_ON = '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.5 8.5a5 5 0 0 1 0 7"></path><path d="M19 5a9 9 0 0 1 0 14"></path></svg>';
const ICON_SOUND_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>';

function syncStoreUi() {
  coinDisplay.textContent = `🪙 ${store.coins}`;
  btnMute.innerHTML = store.muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
  btnMute.setAttribute('aria-pressed', String(store.muted));
  sfx.setMuted(store.muted);
}
store.subscribe(syncStoreUi);
syncStoreUi();

// ---------- Simulation Event Effects ----------
function handleSimEvent(ev) {
  if (ev.type === 'kick') sfx.playKick(ev.power);
  else if (ev.type === 'thunder_kick') {
    sfx.playThunderKick();
    renderer?.spawnBurst(ev.x, ev.z, '#38e8ff', 22, 12);
    renderer?.spawnShockwave(ev.x, ev.z, '#38e8ff', 3.4);
  } else if (ev.type === 'player_hit') {
    sfx.playWallHit(ev.speed * 0.9);
    if (ev.speed > 12) renderer?.spawnBurst(ev.x, ev.z, ev.team === 1 ? '#64b5ff' : '#ff8a80', 5, 5);
  } else if (ev.type === 'wall') {
    sfx.playWallHit(ev.speed);
  } else if (ev.type === 'post') {
    sfx.playPostPing();
    renderer?.spawnBurst(ev.x, ev.z, '#ffd54f', 10, 7);
  } else if (ev.type === 'shield_block') {
    sfx.playShieldBlock();
    renderer?.spawnBurst(ev.x, ev.z, '#45f59e', 12, 8);
  } else if (ev.type === 'powerup_spawn') {
    sfx.playPowerupSpawn();
    renderer?.spawnShockwave(ev.orb.x, ev.orb.z, ev.def.color, 2.5);
  } else if (ev.type === 'powerup_pickup') {
    sfx.playPowerupPickup();
    showCenterToast(`${ev.def.icon} ${ev.def.label.toUpperCase()}`, 1200);
    renderer?.spawnBurst(0, 0, ev.def.color, 14, 7);
  } else if (ev.type === 'twist_start') {
    sfx.playTwistStart();
    showCenterToast(`${ev.twist.icon} ${ev.twist.label}`, 1700);
    renderer?.spawnShockwave(0, 0, ev.twist.color, 7.5);
  } else if (ev.type === 'goal') {
    sfx.playGoal();
    renderer?.spawnGoalConfetti(ev.team);
    const label = ev.points > 1 ? `GOLD GOAL! +${ev.points}` : 'GOAL!';
    showCenterToast(`${ev.team === 1 ? 'BLUE' : 'RED'} ${label}`, 1500);
  } else if (ev.type === 'gameover') {
    const p1Won = ev.winner === 1;
    sfx.playGameOver(localRole === 'lan_guest' ? !p1Won : p1Won);
    const myGoals = localRole === 'lan_guest' ? sim.score[2] : sim.score[1];
    const earned = store.recordMatchResult({
      won: localRole === 'lan_guest' ? !p1Won : p1Won,
      goalsScored: myGoals,
      mode: localRole === 'solo' ? 'ai' : 'multi',
    });
    openGameOverDialog(ev.winner, earned);
  }
}

// ---------- Match Modes ----------
function setPlayingChrome(active) {
  menuOverlay.hidden = active;
  hudScore.hidden = !active;
  btnPause.hidden = !active;
  matchFooter.hidden = !active;
  keyHint.hidden = !active;

  if (!active) {
    touchP1.hidden = true;
    touchP2.hidden = true;
    twistBanner.hidden = true;
    return;
  }

  touchP1.hidden = localRole === 'lan_guest';
  touchP2.hidden = localRole !== 'local2p' && localRole !== 'lan_guest';
  touchP2.classList.toggle('top-player', localRole === 'local2p');
  keyHint.textContent =
    localRole === 'local2p'
      ? 'P1 (Blue): A/D · W/Space (Fwd) · S (Back)  |  P2 (Red): ←/→ · ↑/Enter (Fwd) · ↓ (Back)'
      : 'Drag pitch or A/D to slide · Flick ↑/↓ · Space/W (Fwd Kick) · S/↓ (Back Kick)';
}

function startSoloMatch() {
  sfx.unlock();
  paused = false;
  localRole = 'solo';
  sim.setMode('ai', selectedDifficulty);
  sim.resetMatch();
  setPlayingChrome(true);
  renderer.setCameraPreset('broadcast');
  showCenterToast('KICKOFF!', 900);
}

function startLocal2PMatch() {
  sfx.unlock();
  paused = false;
  localRole = 'local2p';
  sim.setMode('local2p');
  sim.resetMatch();
  setPlayingChrome(true);
  renderer.setCameraPreset('topdown');
  showCenterToast('2P MATCH!', 950);
}

function startWifiMatch(role) {
  sfx.unlock();
  paused = false;
  localRole = role === 'host' ? 'lan_host' : 'lan_guest';
  sim.setMode(role === 'host' ? 'lan_host' : 'lan_client');
  sim.resetMatch();
  setPlayingChrome(true);
  renderer.setCameraPreset('broadcast');
  showCenterToast(role === 'host' ? 'YOU ARE BLUE' : 'YOU ARE RED', 1200);
}

function returnToMenu() {
  paused = false;
  net.disconnect();
  localRole = 'solo';
  sim.phase = 'menu';
  setPlayingChrome(false);
  closeDialog();
}

// ---------- Modals (Age Screen, Parental Gate, Shop, Wi-Fi, Pause, Game Over) ----------
function openAgeScreen() {
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <p class="modal-lead">Select your age group. Stored on this device only to keep ads and links age-appropriate.</p>
    <div class="age-buttons">
      <button type="button" class="age-btn" data-age="${AGE_BANDS.UNDER13}">Under 13</button>
      <button type="button" class="age-btn" data-age="${AGE_BANDS.TEEN}">13 – 17</button>
      <button type="button" class="age-btn" data-age="${AGE_BANDS.ADULT}">18+</button>
    </div>
  `;
  wrap.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-age]');
    if (!btn) return;
    sfx.unlock();
    saveAgeBand(btn.getAttribute('data-age'));
    closeDialog();
    showNotice('Preference saved on device');
  });
  openDialog({ title: 'Welcome to Overdrive Foosball', content: wrap, dismissible: false });
}

function runWithParentalGate(actionName, onPass) {
  if (shouldBypassParentalGate()) {
    onPass();
    return;
  }
  const ch = createParentalGateChallenge();
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <p class="modal-lead">Ask a grown-up to solve this check before continuing to <strong>${actionName}</strong>.</p>
    <form class="admin-form">
      <label>
        <span>${ch.prompt}</span>
        <input name="ans" type="number" inputmode="numeric" placeholder="Answer" required />
      </label>
      <div class="form-error" hidden></div>
      <div class="modal-actions">
        <button type="submit" class="btn-accent">Verify</button>
        <button type="button" class="btn-secondary" data-cancel>Cancel</button>
      </div>
    </form>
  `;
  const form = wrap.querySelector('form');
  const errEl = wrap.querySelector('.form-error');
  wrap.querySelector('[data-cancel]').addEventListener('click', closeDialog);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = Number(new FormData(form).get('ans'));
    if (val === ch.answer) {
      closeDialog();
      onPass();
    } else {
      errEl.textContent = 'Incorrect answer. Please try again.';
      errEl.hidden = false;
    }
  });
  openDialog({ title: 'Parental Gate', content: wrap });
}

function openShopDialog() {
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';

  const arenaCards = ARENA_THEMES.map((a) => {
    const owned = store.ownsArena(a.id);
    const equipped = store.state.selectedArena === a.id;
    return `
      <div class="shop-card ${equipped ? 'equipped' : ''}">
        <div class="swatch-dot" style="background:linear-gradient(135deg, ${a.pitch} 50%, ${a.accent} 50%);"></div>
        <strong>${a.name}</strong>
        <button type="button" class="chip-btn" data-arena="${a.id}">
          ${equipped ? '✓ Equipped' : owned ? 'Equip' : `🪙 ${a.cost}`}
        </button>
      </div>
    `;
  }).join('');

  const ballCards = BALL_SKINS.map((b) => {
    const owned = store.ownsBall(b.id);
    const equipped = store.state.selectedBall === b.id;
    return `
      <div class="shop-card ${equipped ? 'equipped' : ''}">
        <div class="swatch-dot" style="background:radial-gradient(circle at 35% 35%, ${b.color}, ${b.pattern});"></div>
        <strong>${b.name}</strong>
        <button type="button" class="chip-btn" data-ball="${b.id}">
          ${equipped ? '✓ Equipped' : owned ? 'Equip' : `🪙 ${b.cost}`}
        </button>
      </div>
    `;
  }).join('');

  wrap.innerHTML = `
    <p class="modal-lead">Earn coins by playing matches — all arenas & balls are unlockable free! Balance: <strong>🪙 ${store.coins}</strong></p>
    <h4 style="margin:0;">Arenas</h4>
    <div class="shop-grid">${arenaCards}</div>
    <h4 style="margin:0.35rem 0 0;">Ball Skins</h4>
    <div class="shop-grid">${ballCards}</div>
    <div class="qa-section">
      <h4>Optional Store (Disabled Until Approved)</h4>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" data-store-action="remove_ads">
          ${store.adsRemoved ? '✓ Ads Removed' : 'Remove Ads'}
        </button>
        <button type="button" class="btn-secondary" data-store-action="restore">Restore Purchases</button>
      </div>
      <div class="form-hint">${GAME_CONFIG.billingEnabled ? 'Store ready' : 'All ads and in-app billing are currently OFF in this build.'}</div>
    </div>
  `;

  wrap.addEventListener('click', (e) => {
    const arenaBtn = e.target.closest('[data-arena]');
    if (arenaBtn) {
      const res = store.selectOrBuyArena(arenaBtn.getAttribute('data-arena'));
      if (!res.ok) showNotice('Need more coins — win matches to earn!');
      else {
        renderer.applyTheme(store.getSelectedArena(), store.getSelectedBall());
        openShopDialog();
      }
      return;
    }
    const ballBtn = e.target.closest('[data-ball]');
    if (ballBtn) {
      const res = store.selectOrBuyBall(ballBtn.getAttribute('data-ball'));
      if (!res.ok) showNotice('Need more coins — win matches to earn!');
      else {
        renderer.applyTheme(store.getSelectedArena(), store.getSelectedBall());
        openShopDialog();
      }
      return;
    }
    const sAct = e.target.closest('[data-store-action]')?.getAttribute('data-store-action');
    if (sAct === 'remove_ads') {
      runWithParentalGate('Remove Ads', async () => {
        const res = await store.purchaseSku(GAME_CONFIG.skus.removeAds);
        showNotice(res.ok ? 'Ads removed!' : 'Store billing is disabled until approval');
      });
    } else if (sAct === 'restore') {
      runWithParentalGate('Restore Purchases', async () => {
        const res = await store.restorePurchases();
        showNotice(res.ok ? 'Purchases checked' : 'Store billing is disabled until approval');
      });
    }
  });

  openDialog({ title: 'Shop & Customization', content: wrap, wide: true });
}

function openWifiDialog() {
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <p class="modal-lead">Play across two devices on the same Wi-Fi! Choose your connection mode (anonymous room codes only — no free-text chat).</p>
    <div class="tab-row">
      <button type="button" class="diff-chip active" data-tab="p2p">Direct P2P</button>
      <button type="button" class="diff-chip" data-tab="lan">LAN Server</button>
      <button type="button" class="diff-chip" data-tab="tab">2-Tab Test</button>
    </div>
    <div id="wifi-pane"></div>
    <div class="form-hint" id="wifi-status-text">Ready to host or join.</div>
  `;

  const pane = wrap.querySelector('#wifi-pane');
  const setStatus = (t) => {
    const el = wrap.querySelector('#wifi-status-text');
    if (el) el.textContent = t;
  };

  const renderTab = (tab) => {
    wrap.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
    if (tab === 'p2p') {
      pane.innerHTML = `
        <div class="modal-body">
          <div class="modal-actions">
            <button type="button" class="btn-primary" id="p2p-host">Create Host Code</button>
            <button type="button" class="btn-secondary" id="p2p-join-btn">Accept Host Code</button>
          </div>
          <label class="field-label">
            <span>Host / Reply Code</span>
            <textarea class="code-area" id="p2p-code" placeholder="Paste code from other device here…"></textarea>
          </label>
          <button type="button" class="btn-accent" id="p2p-paste-reply" hidden>Connect Using Reply Code</button>
          <div class="form-hint">Zero server needed — works over local Wi-Fi directly on GitHub Pages HTTPS!</div>
        </div>
      `;
      pane.querySelector('#p2p-host').addEventListener('click', async () => {
        try {
          setStatus('Generating local Wi-Fi P2P offer…');
          const code = await net.createWebRTCHostCode();
          pane.querySelector('#p2p-code').value = code;
          pane.querySelector('#p2p-paste-reply').hidden = false;
          navigator.clipboard?.writeText(code).catch(() => {});
          setStatus('Host Code generated (& copied). Share it with Player 2, then paste their Reply Code below.');
        } catch (err) {
          setStatus(err.message);
        }
      });
      pane.querySelector('#p2p-join-btn').addEventListener('click', async () => {
        try {
          const offer = pane.querySelector('#p2p-code').value.trim();
          if (!offer) return setStatus('Paste the Host Code into the box first.');
          const answer = await net.acceptWebRTCOfferCreateAnswer(offer);
          pane.querySelector('#p2p-code').value = answer;
          navigator.clipboard?.writeText(answer).catch(() => {});
          setStatus('Reply Code generated (& copied). Send it back to the Host to start!');
        } catch (err) {
          setStatus(err.message);
        }
      });
      pane.querySelector('#p2p-paste-reply').addEventListener('click', async () => {
        try {
          const reply = pane.querySelector('#p2p-code').value.trim();
          await net.acceptWebRTCAnswer(reply);
        } catch (err) {
          setStatus(err.message);
        }
      });
    } else if (tab === 'lan') {
      pane.innerHTML = `
        <div class="modal-body">
          <label class="field-label">
            <span>4-Letter Room Code</span>
            <input class="text-input" id="lan-room" value="FOOS" maxlength="8" style="text-transform:uppercase;" />
          </label>
          <div class="modal-actions">
            <button type="button" class="btn-primary" id="lan-host">Host Room</button>
            <button type="button" class="btn-accent" id="lan-join">Join Room</button>
          </div>
          <div class="form-hint">Run <code>npm run build && npm run lan</code> on one device on your Wi-Fi, then open its printed URL on both devices.</div>
        </div>
      `;
      pane.querySelector('#lan-host').addEventListener('click', async () => {
        const room = pane.querySelector('#lan-room').value.trim() || 'FOOS';
        try {
          await net.connectWs({ role: 'host', roomCode: room });
        } catch (err) {
          setStatus(err.message);
        }
      });
      pane.querySelector('#lan-join').addEventListener('click', async () => {
        const room = pane.querySelector('#lan-room').value.trim() || 'FOOS';
        try {
          await net.connectWs({ role: 'guest', roomCode: room });
        } catch (err) {
          setStatus(err.message);
        }
      });
    } else {
      pane.innerHTML = `
        <div class="modal-body">
          <label class="field-label">
            <span>Shared Tab Code</span>
            <input class="text-input" id="tab-room" value="TEST" maxlength="8" style="text-transform:uppercase;" />
          </label>
          <div class="modal-actions">
            <button type="button" class="btn-primary" id="tab-host">Host in This Tab</button>
            <button type="button" class="btn-accent" id="tab-join">Join in Other Tab</button>
          </div>
          <div class="form-hint">Open this game in 2 browser tabs side by side to test host-authoritative sync immediately!</div>
        </div>
      `;
      pane.querySelector('#tab-host').addEventListener('click', () => {
        net.connectBroadcast({ role: 'host', roomCode: pane.querySelector('#tab-room').value.trim() || 'TEST' });
      });
      pane.querySelector('#tab-join').addEventListener('click', () => {
        net.connectBroadcast({ role: 'guest', roomCode: pane.querySelector('#tab-room').value.trim() || 'TEST' });
      });
    }
  };

  wrap.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]')?.getAttribute('data-tab');
    if (t) renderTab(t);
  });

  renderTab('p2p');
  openDialog({ title: 'Wi-Fi Multiplayer Lobby', content: wrap, wide: true });
}

function openSettingsDialog() {
  const compliance = getAdComplianceParams();
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <p class="modal-lead"><strong>${GAME_CONFIG.appName}</strong> v${GAME_CONFIG.version} · Build: <code>${GAME_CONFIG.buildChannel}</code></p>
    <div class="qa-section">
      <h4>Safety & Compliance</h4>
      <div class="form-hint">
        Age band (local only): <strong>${getSavedAgeBand() || 'unset'}</strong><br />
        TFCD: <strong>${compliance.tagForChildDirectedTreatment}</strong> · TFUA: <strong>${compliance.tagForUnderAgeOfConsent}</strong> · Max Ad Rating: <strong>${compliance.maxAdContentRating}</strong> · NPA: <strong>${compliance.npa}</strong>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" id="set-change-age">Change Age Group</button>
        <button type="button" class="btn-secondary" id="set-privacy">Privacy Policy</button>
      </div>
    </div>
    <div class="qa-section">
      <h4>Match Stats</h4>
      <div class="form-hint">Matches: <strong>${store.state.matches}</strong> · Wins: <strong>${store.state.wins}</strong> · Goals: <strong>${store.state.goalsScored}</strong></div>
    </div>
  `;
  wrap.querySelector('#set-change-age').addEventListener('click', () => openAgeScreen());
  wrap.querySelector('#set-privacy').addEventListener('click', () => {
    runWithParentalGate('Privacy Policy', () => {
      window.open(GAME_CONFIG.privacyPolicyUrl, '_blank', 'noopener,noreferrer');
    });
  });
  openDialog({ title: 'Settings & Safety', content: wrap });
}

function openPauseDialog() {
  paused = true;
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <div class="modal-actions" style="flex-direction:column;">
      <button type="button" class="btn-primary" id="pz-resume">▶ Resume Match</button>
      <button type="button" class="btn-secondary" id="pz-restart">↺ Restart Match</button>
      <button type="button" class="btn-danger" id="pz-menu">⌂ Main Menu</button>
    </div>
  `;
  wrap.querySelector('#pz-resume').addEventListener('click', () => {
    paused = false;
    closeDialog();
  });
  wrap.querySelector('#pz-restart').addEventListener('click', () => {
    paused = false;
    sim.resetMatch();
    closeDialog();
  });
  wrap.querySelector('#pz-menu').addEventListener('click', returnToMenu);
  openDialog({ title: 'Paused', content: wrap });
}

dialog.addEventListener('close', () => {
  if (paused && sim.phase !== 'menu' && sim.phase !== 'gameover') paused = false;
});

function openGameOverDialog(winner, earnedCoins) {
  const isBlueWin = winner === 1;
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <div style="text-align:center;">
      <div style="font-size:2.4rem;">🏆</div>
      <h3 style="margin:0.2rem 0;font-size:1.5rem;color:${isBlueWin ? '#60b4ff' : '#ff7f75'};">${isBlueWin ? 'BLUE TEAM WINS!' : 'RED TEAM WINS!'}</h3>
      <p class="modal-lead">Final Score: <strong>${sim.score[1]} – ${sim.score[2]}</strong> · Earned <strong>+${earnedCoins} coins</strong></p>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn-primary" id="go-rematch">↺ Rematch</button>
      <button type="button" class="btn-secondary" id="go-menu">⌂ Main Menu</button>
    </div>
  `;
  wrap.querySelector('#go-rematch').addEventListener('click', async () => {
    await store.maybeShowInterstitial('post_match');
    closeDialog();
    if (localRole === 'lan_guest') {
      net.send({ type: 'rematch' });
    } else {
      sim.resetMatch();
    }
  });
  wrap.querySelector('#go-menu').addEventListener('click', returnToMenu);
  openDialog({ title: 'Match Complete', content: wrap, dismissible: false });
}

// ---------- Wire Main Menu & Utility Buttons ----------
document.getElementById('btn-play-ai').addEventListener('click', startSoloMatch);
document.getElementById('btn-play-local').addEventListener('click', startLocal2PMatch);
document.getElementById('btn-play-wifi').addEventListener('click', () => {
  sfx.unlock();
  openWifiDialog();
});
document.getElementById('btn-shop').addEventListener('click', () => {
  sfx.unlock();
  openShopDialog();
});
document.getElementById('btn-settings').addEventListener('click', openSettingsDialog);
btnPause.addEventListener('click', openPauseDialog);
btnMute.addEventListener('click', () => {
  sfx.unlock();
  store.setMuted(!store.muted);
});
btnCam.addEventListener('click', () => {
  cameraIndex = (cameraIndex + 1) % cameraPresets.length;
  const preset = cameraPresets[cameraIndex];
  renderer.setCameraPreset(preset);
  btnCam.textContent = preset === 'broadcast' ? '🎥 3D' : preset === 'topdown' ? '🎥 Top' : '🎥 Side';
});

document.querySelectorAll('.diff-chip[data-diff]').forEach((chip) => {
  chip.addEventListener('click', () => {
    selectedDifficulty = chip.getAttribute('data-diff');
    document.querySelectorAll('.diff-chip[data-diff]').forEach((c) => c.classList.toggle('active', c === chip));
  });
});

// ---------- Simultaneous Multi-Touch Controls + Direct On-Canvas Drag & Flick ----------
const slideState = { 1: 0, 2: 0 };
const kickHeld = { 1: false, 2: false };
const chargeFillEls = {
  1: document.getElementById('charge-1'),
  2: document.getElementById('charge-2'),
};
const slideThumbs = {
  1: touchP1.querySelector('.slide-thumb'),
  2: touchP2.querySelector('.slide-thumb'),
};

function syncSlideThumb(team) {
  const thumb = slideThumbs[team];
  if (!thumb) return;
  const pct = (slideState[team] * 0.42 + 0.5) * 100;
  thumb.style.left = `${pct}%`;
}

function setSlideValue(team, nextVal) {
  slideState[team] = Math.max(-1, Math.min(1, nextVal));
  syncSlideThumb(team);
  if (localRole === 'lan_guest' && team === 2) {
    // Streamed on network tick
    return;
  }
  sim.setPlayerInput(team, { slide: slideState[team], kickPressed: kickHeld[team] });
}

function fireDirectionalKick(team, dir = 1, power = 0.72) {
  if (localRole === 'lan_guest' && team === 2) {
    net.send({ type: dir < 0 ? 'guest_back_kick' : 'guest_fwd_kick', power });
    return;
  }
  sim.triggerKick(team, power, dir);
}

function wireTouchBar(barEl, team) {
  const pad = barEl.querySelector('.slide-pad');
  const kickBtn = barEl.querySelector('.kick-btn');
  const revBtn = barEl.querySelector('.rev-btn');
  const isRotatedTop = barEl.classList.contains('top-player');

  let activePointer = null;
  let lastClientX = 0;

  // Smooth RELATIVE dragging — rods never snap/teleport when your finger lands!
  pad.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    activePointer = e.pointerId;
    lastClientX = e.clientX;
    pad.setPointerCapture(e.pointerId);
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointer) return;
    const rect = pad.getBoundingClientRect();
    const dx = e.clientX - lastClientX;
    lastClientX = e.clientX;
    // Slight gain boost (1.6x) lets full rod travel happen comfortably with one thumb
    const normDelta = (dx / Math.max(120, rect.width)) * 2.0 * 1.35;
    const oriented = isRotatedTop ? -normDelta : normDelta;
    setSlideValue(team, slideState[team] + oriented);
  });
  const endSlide = (e) => {
    if (e.pointerId !== activePointer) return;
    activePointer = null;
  };
  pad.addEventListener('pointerup', endSlide);
  pad.addEventListener('pointercancel', endSlide);

  // Dedicated BACK-KICK button (reverse/clear toward own side)
  revBtn.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    e.preventDefault();
    fireDirectionalKick(team, -1, 0.72);
  });

  // Hold-to-charge, snap-on-release FORWARD KICK button
  let kickPointer = null;
  kickBtn.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    e.preventDefault();
    kickPointer = e.pointerId;
    kickBtn.setPointerCapture(e.pointerId);
    kickHeld[team] = true;
    kickBtn.classList.add('charging');
    if (localRole !== 'lan_guest') {
      sim.setPlayerInput(team, { slide: slideState[team], kickPressed: true });
    }
  });
  const endKick = (e) => {
    if (kickPointer !== null && e.pointerId !== undefined && e.pointerId !== kickPointer) return;
    kickPointer = null;
    if (!kickHeld[team]) return;
    kickHeld[team] = false;
    kickBtn.classList.remove('charging');
    if (localRole !== 'lan_guest') {
      sim.setPlayerInput(team, { slide: slideState[team], kickPressed: false });
    } else if (team === 2) {
      fireDirectionalKick(2, 1, 0.72);
    }
  };
  kickBtn.addEventListener('pointerup', endKick);
  kickBtn.addEventListener('pointercancel', endKick);
}

wireTouchBar(touchP1, 1);
wireTouchBar(touchP2, 2);

// Direct On-Canvas Touch / Mouse Drag & Flick Gestures (feels effortless on iPad, phone, & mouse!)
const canvasPointers = new Map(); // pointerId -> { team, startX, startY, lastX, startTime, kicked, maxMove }

canvas.addEventListener('pointerdown', (e) => {
  if (sim.phase === 'menu' || sim.phase === 'gameover' || paused) return;
  sfx.unlock();
  const rect = canvas.getBoundingClientRect();
  const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
  let team = 1;
  if (localRole === 'lan_guest') {
    team = 2;
  } else if (localRole === 'local2p' && relY < 0.5) {
    team = 2;
  }
  canvas.setPointerCapture(e.pointerId);
  canvasPointers.set(e.pointerId, {
    team,
    startX: e.clientX,
    startY: e.clientY,
    lastX: e.clientX,
    startTime: performance.now(),
    kicked: false,
    maxMove: 0,
  });
});

canvas.addEventListener('pointermove', (e) => {
  const ptr = canvasPointers.get(e.pointerId);
  if (!ptr || sim.phase === 'menu' || paused) return;
  const dx = e.clientX - ptr.lastX;
  ptr.lastX = e.clientX;
  const totalDx = e.clientX - ptr.startX;
  const totalDy = e.clientY - ptr.startY;
  ptr.maxMove = Math.max(ptr.maxMove, Math.hypot(totalDx, totalDy));

  // Smooth 1:1 horizontal drag across the 3D table
  const normW = Math.min(360, canvas.clientWidth * 0.55);
  const deltaSlide = (dx / Math.max(120, normW)) * 2.0;
  setSlideValue(ptr.team, slideState[ptr.team] + deltaSlide);

  // Flick UP or DOWN to fire crisp directional kicks!
  if (!ptr.kicked && Math.abs(totalDy) > 36 && Math.abs(totalDy) > Math.abs(totalDx) * 0.8) {
    const power = Math.max(0.5, Math.min(1.0, Math.abs(totalDy) / 95));
    // For Blue (bottom): flick UP (-dy) = forward kick (+1), flick DOWN (+dy) = back kick (-1).
    // For Red in 2P (top): flick DOWN (+dy) = forward kick (+1 toward Blue), flick UP (-dy) = back kick (-1).
    const isTopRed2P = localRole === 'local2p' && ptr.team === 2;
    const kickDir = isTopRed2P ? (totalDy > 0 ? 1 : -1) : (totalDy < 0 ? 1 : -1);
    fireDirectionalKick(ptr.team, kickDir, power);
    ptr.kicked = true;
  }
});

const endCanvasPointer = (e) => {
  const ptr = canvasPointers.get(e.pointerId);
  if (!ptr) return;
  canvasPointers.delete(e.pointerId);
  const elapsed = performance.now() - ptr.startTime;
  // Quick crisp tap anywhere on your half fires a forward snap kick!
  if (!ptr.kicked && ptr.maxMove < 14 && elapsed < 260 && sim.phase === 'playing') {
    fireDirectionalKick(ptr.team, 1, 0.65);
  }
};
canvas.addEventListener('pointerup', endCanvasPointer);
canvas.addEventListener('pointercancel', endCanvasPointer);

// ---------- Keyboard Controls (Simultaneous Two-Way P1 & P2) ----------
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  sfx.unlock();
  if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) {
    e.preventDefault();
  }
  if (!keys.has(e.code)) {
    // One-shot back-kick on keydown of S / ArrowDown
    if (e.code === 'KeyS') {
      fireDirectionalKick(localRole === 'lan_guest' ? 2 : 1, -1, 0.72);
    } else if (e.code === 'ArrowDown') {
      if (localRole === 'local2p') fireDirectionalKick(2, -1, 0.72);
      else fireDirectionalKick(localRole === 'lan_guest' ? 2 : 1, -1, 0.72);
    }
  }
  keys.add(e.code);
  if (e.code === 'Escape' && sim.phase !== 'menu' && sim.phase !== 'gameover' && !dialog.open) {
    openPauseDialog();
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

function applyKeyboardInputs(dt) {
  const speed = 2.85;
  // Team 1 (Blue): A/D + W/Space (fwd hold-to-charge), S (back-kick)
  const p1Left = keys.has('KeyA') || (localRole !== 'local2p' && localRole !== 'lan_guest' && keys.has('ArrowLeft'));
  const p1Right = keys.has('KeyD') || (localRole !== 'local2p' && localRole !== 'lan_guest' && keys.has('ArrowRight'));
  const p1Kick = keys.has('Space') || keys.has('KeyW') || (localRole !== 'local2p' && localRole !== 'lan_guest' && keys.has('ArrowUp'));

  if (localRole !== 'lan_guest') {
    if (p1Left) slideState[1] = Math.max(-1, slideState[1] - speed * dt);
    if (p1Right) slideState[1] = Math.min(1, slideState[1] + speed * dt);
    if (p1Left || p1Right) syncSlideThumb(1);
    sim.setPlayerInput(1, { slide: slideState[1], kickPressed: p1Kick || kickHeld[1] });
  }

  // Team 2 (Red): Arrow keys + Enter/Up (fwd), Down (back-kick) in Same Device 2P
  if (localRole === 'local2p') {
    const p2Left = keys.has('ArrowLeft');
    const p2Right = keys.has('ArrowRight');
    if (p2Left) slideState[2] = Math.max(-1, slideState[2] - speed * dt);
    if (p2Right) slideState[2] = Math.min(1, slideState[2] + speed * dt);
    if (p2Left || p2Right) syncSlideThumb(2);
    sim.setPlayerInput(2, { slide: slideState[2], kickPressed: keys.has('Enter') || keys.has('ArrowUp') || kickHeld[2] });
  } else if (localRole === 'lan_guest') {
    const gLeft = keys.has('KeyA') || keys.has('ArrowLeft');
    const gRight = keys.has('KeyD') || keys.has('ArrowRight');
    if (gLeft) slideState[2] = Math.max(-1, slideState[2] - speed * dt);
    if (gRight) slideState[2] = Math.min(1, slideState[2] + speed * dt);
    if (gLeft || gRight) syncSlideThumb(2);
  }
}

function getGuestKickInput() {
  return kickHeld[2] || keys.has('Space') || keys.has('ArrowUp') || keys.has('KeyW');
}

// ---------- HUD Updater ----------
function renderTeamEffects(el, eff) {
  const badges = [];
  for (const def of POWERUP_DEFS) {
    const val = eff[def.id];
    if (val && val > 0.05) {
      badges.push(`<span class="effect-badge">${def.icon} ${Math.ceil(val)}s</span>`);
    }
  }
  el.innerHTML = badges.join('');
}

function updateHud() {
  score1El.textContent = String(sim.score[1]);
  score2El.textContent = String(sim.score[2]);
  scoreMetaEl.textContent = `TO ${sim.targetScore}`;

  if (sim.activeTwist) {
    twistBanner.hidden = false;
    twistBanner.style.borderColor = sim.activeTwist.color;
    twistBanner.textContent = `${sim.activeTwist.icon} ${sim.activeTwist.label} · ${Math.ceil(sim.activeTwist.timeLeft)}s`;
  } else {
    twistBanner.hidden = true;
  }

  // Live charge meter fill inside Kick buttons
  for (const t of [1, 2]) {
    if (chargeFillEls[t]) {
      const pct = Math.round((sim.inputs[t]?.charge || 0) * 100);
      chargeFillEls[t].style.height = `${pct}%`;
    }
  }

  renderTeamEffects(effectsP1, sim.effects[1]);
  renderTeamEffects(effectsP2, sim.effects[2]);
}

// ---------- Auto-Pause on Tab/App Background ----------
document.addEventListener('visibilitychange', () => {
  if (document.hidden && sim.phase === 'playing' && localRole !== 'lan_host' && localRole !== 'lan_guest') {
    openPauseDialog();
  }
});

window.addEventListener('resize', () => renderer.resize());

// ---------- Fixed-Timestep Main Loop ----------
let lastTime = performance.now();
let accumulator = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (rawDt > 0) {
    fpsSamples.push(1 / rawDt);
    if (fpsSamples.length > 30) fpsSamples.shift();
  }

  if (!paused) {
    applyKeyboardInputs(rawDt);

    if (localRole === 'lan_guest') {
      // Guest renders host snapshots and streams local controls at ~30 Hz
      netSendAcc += rawDt;
      if (netSendAcc >= 0.033) {
        netSendAcc = 0;
        net.send({ type: 'guest_input', slide: slideState[2], kick: getGuestKickInput() });
      }
    } else {
      accumulator += rawDt;
      let steps = 0;
      while (accumulator >= TABLE.fixedDt && steps < 4) {
        sim.step(TABLE.fixedDt);
        accumulator -= TABLE.fixedDt;
        steps += 1;
      }

      if (localRole === 'lan_host') {
        netSendAcc += rawDt;
        if (netSendAcc >= 0.04) {
          netSendAcc = 0;
          net.send({ type: 'snapshot', snap: sim.getSnapshot() });
        }
      }
    }
  }

  renderer.render(sim, rawDt);
  if (sim.phase !== 'menu') updateHud();

  if (debugHudVisible) {
    const fps = fpsSamples.reduce((a, b) => a + b, 0) / Math.max(1, fpsSamples.length);
    const b0 = sim.balls[0];
    debugHud.textContent = `FPS ${fps.toFixed(0)} | Balls ${sim.balls.length} | Phase ${sim.phase} | Twist ${sim.activeTwist?.id || 'none'} | Ball (${b0 ? `${b0.x.toFixed(1)},${b0.z.toFixed(1)}` : '-'}) | Build ${GAME_CONFIG.buildChannel}`;
  }
}

// First-launch Neutral Age Screen (skips automatically if already saved or QA bypass)
if (!hasCompletedAgeScreen()) {
  openAgeScreen();
}

requestAnimationFrame(frame);
