import { POWERUP_DEFS, TWIST_DEFS } from './constants.js';
import { setComplianceAdminBypass, resetAgeBand } from './compliance.js';

/**
 * Dev / QA Admin Account Module.
 * EXCLUDED from release builds via Vite alias (@admin-module -> admin.noop.js).
 * Passcode is ONLY for local QA/testing and can be overridden with VITE_ADMIN_PASSCODE.
 */
export const ADMIN_MODULE_AVAILABLE = true;

const QA_SESSION_KEY = 'overdrive_foos_qa_session';
const QA_USER = (import.meta.env?.VITE_ADMIN_USER || 'admin').toLowerCase();
const QA_PASS = import.meta.env?.VITE_ADMIN_PASSCODE || 'foos-admin';

export function createAdminController({ hooks, openDialog, closeDialog, notify }) {
  let authed = false;
  let drawerEl = null;
  let menuBtnEl = null;
  let debugOverlayEnabled = false;
  let simulatedLatencyMs = 0;

  try {
    authed = sessionStorage.getItem(QA_SESSION_KEY) === '1';
  } catch {
    authed = false;
  }

  function setAuthed(val) {
    authed = val;
    try {
      if (val) sessionStorage.setItem(QA_SESSION_KEY, '1');
      else sessionStorage.removeItem(QA_SESSION_KEY);
    } catch {
      // ignore
    }
    setComplianceAdminBypass(val);
    if (menuBtnEl) {
      menuBtnEl.textContent = val ? '🛠 QA Panel' : '🔑 Admin';
      menuBtnEl.classList.toggle('is-authed', val);
    }
  }

  function mountButton(container) {
    if (!container) return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn admin-pill ${authed ? 'is-authed' : ''}`;
    btn.textContent = authed ? '🛠 QA Panel' : '🔑 Admin';
    btn.setAttribute('aria-label', authed ? 'Open Admin QA Testing Panel' : 'Admin QA Login');
    btn.addEventListener('click', () => {
      if (authed) openPanel();
      else openLogin();
    });
    container.appendChild(btn);
    menuBtnEl = btn;
    return btn;
  }

  function openLogin() {
    const wrap = document.createElement('div');
    wrap.className = 'modal-body admin-login-body';
    wrap.innerHTML = `
      <div class="qa-badge">DEV / QA BUILD ONLY — OMITTED IN RELEASE</div>
      <p class="modal-lead">Sign in to unlock all arenas, skins, powerups, twists, physics tuning, and debug tools for testing.</p>
      <form class="admin-form" autocomplete="off">
        <label>
          <span>Username</span>
          <input name="user" type="text" placeholder="admin" value="" required />
        </label>
        <label>
          <span>Passcode</span>
          <input name="pass" type="password" placeholder="Enter QA passcode" required />
        </label>
        <div class="form-hint">Default local QA credentials: <code>${QA_USER}</code> / <code>${QA_PASS}</code></div>
        <div class="form-error" role="alert" hidden></div>
        <div class="modal-actions">
          <button type="submit" class="btn-primary">Unlock QA Access</button>
          <button type="button" class="btn-secondary" data-cancel>Cancel</button>
        </div>
      </form>
    `;

    const form = wrap.querySelector('form');
    const errEl = wrap.querySelector('.form-error');
    wrap.querySelector('[data-cancel]').addEventListener('click', closeDialog);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const user = String(fd.get('user') || '').trim().toLowerCase();
      const pass = String(fd.get('pass') || '');
      if (user === QA_USER && pass === QA_PASS) {
        setAuthed(true);
        hooks.unlockAll?.();
        closeDialog();
        notify('QA Admin unlocked — all features enabled');
        openPanel();
      } else {
        errEl.textContent = 'Invalid QA username or passcode.';
        errEl.hidden = false;
      }
    });

    openDialog({ title: 'Admin QA Login', content: wrap });
  }

  function renderPanelBody() {
    const body = document.createElement('div');
    body.className = 'admin-panel-grid';

    const state = hooks.getPhysicsConfig();

    const powerupButtons = POWERUP_DEFS.map(
      (p) => `<button type="button" class="chip-btn" data-spawn-powerup="${p.id}">${p.icon} ${p.label}</button>`
    ).join('');

    const twistButtons = TWIST_DEFS.map(
      (t) => `<button type="button" class="chip-btn" data-trigger-twist="${t.id}">${t.icon} ${t.label}</button>`
    ).join('');

    body.innerHTML = `
      <div class="qa-badge">ADMIN QA SANDBOX ACTIVE — FULL TEST ACCESS</div>

      <section class="qa-section">
        <h4>Account & Economy</h4>
        <div class="chip-row">
          <button type="button" class="chip-btn" data-action="unlock-all">🔓 Unlock All Arenas & Skins</button>
          <button type="button" class="chip-btn" data-action="add-coins">🪙 +5,000 Coins</button>
          <button type="button" class="chip-btn" data-action="toggle-ads-removed">🚫 Toggle Ads Removed</button>
          <button type="button" class="chip-btn" data-action="bypass-gates">⏭ Bypass Age/Parental Gate</button>
          <button type="button" class="chip-btn" data-action="reset-age">🔄 Reset Age Screen</button>
          <button type="button" class="chip-btn" data-action="reset-save">⚠️ Reset Save</button>
        </div>
      </section>

      <section class="qa-section">
        <h4>Match Controls</h4>
        <div class="chip-row">
          <button type="button" class="chip-btn" data-action="goal-p1">⚽ Goal Blue (+1)</button>
          <button type="button" class="chip-btn" data-action="goal-p2">⚽ Goal Red (+1)</button>
          <button type="button" class="chip-btn" data-action="match-point">🔥 Match Point (6-6)</button>
          <button type="button" class="chip-btn" data-action="spawn-ball">➕ Spawn Extra Ball</button>
          <button type="button" class="chip-btn" data-action="clear-effects">🧹 Clear Twists/Buffs</button>
          <button type="button" class="chip-btn" data-action="reset-ball">🎯 Center Ball</button>
          <button type="button" class="chip-btn" data-action="reset-match">↺ Restart Match</button>
        </div>
      </section>

      <section class="qa-section">
        <h4>Spawn Powerup Immediately</h4>
        <div class="chip-row">${powerupButtons}</div>
      </section>

      <section class="qa-section">
        <h4>Trigger Arena Twist</h4>
        <div class="chip-row">${twistButtons}</div>
      </section>

      <section class="qa-section">
        <h4>Live Physics Tuning</h4>
        <label class="slider-row">
          <span>Speed Multiplier: <strong data-val="speed">${state.speedMult.toFixed(2)}×</strong></span>
          <input type="range" min="0.5" max="2.2" step="0.05" value="${state.speedMult}" data-tune="speedMult" />
        </label>
        <label class="slider-row">
          <span>Kick Power: <strong data-val="kick">${state.kickPowerMult.toFixed(2)}×</strong></span>
          <input type="range" min="0.6" max="2.2" step="0.05" value="${state.kickPowerMult}" data-tune="kickPowerMult" />
        </label>
        <label class="slider-row">
          <span>Bounce / Restitution: <strong data-val="rest">${state.restitution.toFixed(2)}</strong></span>
          <input type="range" min="0.4" max="0.99" step="0.02" value="${state.restitution}" data-tune="restitution" />
        </label>
        <label class="slider-row">
          <span>Simulated LAN Latency: <strong data-val="lat">${simulatedLatencyMs} ms</strong></span>
          <input type="range" min="0" max="250" step="10" value="${simulatedLatencyMs}" data-tune="latency" />
        </label>
        <div class="chip-row">
          <button type="button" class="chip-btn" data-action="toggle-debug">${debugOverlayEnabled ? '✅' : '⬜'} HUD Telemetry Overlay</button>
          <button type="button" class="chip-btn" data-action="logout">🚪 Sign Out QA</button>
        </div>
      </section>
    `;

    body.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const pu = btn.getAttribute('data-spawn-powerup');
      if (pu) {
        hooks.spawnPowerup(pu);
        notify(`Spawned powerup: ${pu}`);
        return;
      }
      const tw = btn.getAttribute('data-trigger-twist');
      if (tw) {
        hooks.triggerTwist(tw);
        notify(`Triggered twist: ${tw}`);
        return;
      }
      const act = btn.getAttribute('data-action');
      switch (act) {
        case 'unlock-all':
          hooks.unlockAll();
          notify('Unlocked all arenas & ball skins');
          break;
        case 'add-coins':
          hooks.addCoins(5000);
          notify('Added 5,000 test coins');
          break;
        case 'toggle-ads-removed':
          hooks.toggleAdsRemoved();
          notify('Toggled Ads Removed flag');
          break;
        case 'bypass-gates':
          setComplianceAdminBypass(true);
          notify('Age & Parental Gates bypassed for this session');
          break;
        case 'reset-age':
          setComplianceAdminBypass(false);
          resetAgeBand();
          notify('Age screen reset (reopen to test)');
          break;
        case 'reset-save':
          hooks.resetSave();
          notify('Local save reset to defaults');
          break;
        case 'goal-p1':
          hooks.awardGoal(1);
          break;
        case 'goal-p2':
          hooks.awardGoal(2);
          break;
        case 'match-point':
          hooks.setMatchPoint();
          notify('Match set to 6–6 Match Point!');
          break;
        case 'spawn-ball':
          hooks.spawnExtraBall();
          notify('Extra ball dropped!');
          break;
        case 'clear-effects':
          hooks.clearEffects();
          notify('Cleared active twists & powerups');
          break;
        case 'reset-ball':
          hooks.resetBall();
          break;
        case 'reset-match':
          hooks.restartMatch();
          closeDialog();
          break;
        case 'toggle-debug':
          debugOverlayEnabled = !debugOverlayEnabled;
          hooks.setDebugOverlay(debugOverlayEnabled);
          btn.textContent = `${debugOverlayEnabled ? '✅' : '⬜'} HUD Telemetry Overlay`;
          break;
        case 'logout':
          setAuthed(false);
          hooks.setDebugOverlay(false);
          hooks.setLatencyMs(0);
          closeDialog();
          notify('Signed out of QA Admin');
          break;
      }
    });

    body.addEventListener('input', (e) => {
      const input = e.target;
      const key = input.getAttribute('data-tune');
      if (!key) return;
      const num = parseFloat(input.value);
      if (key === 'latency') {
        simulatedLatencyMs = num;
        hooks.setLatencyMs(num);
        body.querySelector('[data-val="lat"]').textContent = `${num} ms`;
        return;
      }
      hooks.updatePhysicsConfig({ [key]: num });
      if (key === 'speedMult') body.querySelector('[data-val="speed"]').textContent = `${num.toFixed(2)}×`;
      if (key === 'kickPowerMult') body.querySelector('[data-val="kick"]').textContent = `${num.toFixed(2)}×`;
      if (key === 'restitution') body.querySelector('[data-val="rest"]').textContent = `${num.toFixed(2)}`;
    });

    return body;
  }

  function openPanel() {
    if (!authed) {
      openLogin();
      return;
    }
    drawerEl = renderPanelBody();
    openDialog({ title: 'Admin QA Control Deck', content: drawerEl, wide: true });
  }

  return {
    available: true,
    isAuthenticated: () => authed,
    mountButton,
    openLogin,
    openPanel,
    dispose: () => {
      menuBtnEl?.remove();
    },
  };
}
