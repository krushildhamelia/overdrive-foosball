# Overdrive Foosball 3D

A tactile, neon-accented **3D arcade foosball game** built with **Three.js**, **Vite 6** (single-file bundle), and **Capacitor Android** — featuring dynamic **Arena Twists**, **6 Powerups**, **Same-Device Multi-Touch 2P**, **Same Wi-Fi Multiplayer**, and a **compile-time-omitted QA Admin Account**.

## Play Modes

- **Solo vs AI**: Rookie, Pro, and Turbo AI difficulties with dynamic broadcast 3D camera.
- **Same Device (2P Split Multi-Touch)**: Play head-to-head on one iPad/phone or desktop! Independent `pointerId` tracking drives both touch bars simultaneously (top player UI rotates 180° for tabletop tablet play).
- **Wi-Fi Multiplayer (Same Network)**:
  - **Direct P2P (WebRTC)**: Zero server needed — works straight from HTTPS / GitHub Pages by exchanging Host/Reply codes over local Wi-Fi.
  - **LAN Server (`npm run lan`)**: Lightweight zero-dependency WebSocket room relay (`scripts/lan-server.mjs`) that prints your local `http://<LAN-IP>:4173` URL for 4-letter room codes.
  - **2-Tab Browser Test**: Uses `BroadcastChannel` to test host-authoritative sync across two browser tabs right away.
  - *Child-safe*: Anonymous room codes and preset safe emotes only (`GG!`, `Nice shot!`, `Whoa!`, `Rematch!`) — no free-text or voice chat.

## Twists & Powerups

### Dynamic Arena Twists (trigger every ~22s)
- 🌙 **Low-G Float**: Reduced friction, bouncier lofted shots.
- 🌀 **Mag-Curve Pitch**: Center magnetic vortex curves ball trajectories.
- 🚨 **Overdrive Goals**: Mechanical shutters slide open to widen both goals!
- 🔥 **Multiball Frenzy**: Launches a second chrome ball into active play.

### Floating Pitch Powerups
- ⚡ **Thunder Shot**: Next kick blasts at 1.85× speed with shockwave VFX.
- 🧊 **Freeze Rods**: Locks opponent outfield rods in ice briefly.
- 🛡️ **Goal Shield**: Sweeping energy barrier blocks half your goal.
- ⚽ **Gold Ball**: Drops a bonus **2-point** golden ball.
- 🧲 **Magnet Curve**: Curves shots toward the rival goal mouth.
- ↔️ **Giant Keepers**: Expands your figures by 1.5× width.

## Controls

- **Touch / iPad / Android**: Drag your horizontal slide pad to shift rods; tap **KICK** for a snap shot or hold briefly to charge a **Turbo Spin Shot**.
- **Desktop Keyboard**:
  - Solo / Wi-Fi: `A`/`D` or `←`/`→` to move, `Space` / `W` / `↑` to kick/charge.
  - Same Device 2P: Player 1 (Blue) `A`/`D` + `Space`/`W`; Player 2 (Red) `←`/`→` + `Enter`/`↑`.

## Dev / QA Admin Account (Omitted from Release Builds)

A full testing panel (**Admin QA Control Deck**) is compiled **ONLY** when `VITE_ENABLE_ADMIN=true`:

- **Start QA Dev Server**: `npm run dev` (includes `🔑 Admin` button).
- **Default local QA credentials**: `admin` / `foos-admin` (override via `VITE_ADMIN_PASSCODE`).
- **QA capabilities**: Unlock all arenas/skins, `+5,000` coins, spawn any powerup, trigger any Arena Twist, adjust live physics (`speedMult`, `kickPowerMult`, `restitution`, simulated LAN latency), instant goals / match point, telemetry HUD overlay, and age/parental gate bypass.
- **Release Safety Guarantee**: `npm run build` / `npm run build:release` / GitHub Pages / Release APKs alias `@admin-module` to an empty stub (`src/game/admin.noop.js`) so Rollup completely omits the admin login UI, credentials, and cheat code. Verify anytime with:

```bash
npm run test
```

## Quick Commands

```bash
npm install
npm run dev              # Dev server WITH QA Admin login
npm run build:release    # Production single-file bundle (NO admin code)
npm run test:physics     # Deterministic physics invariant tests
npm run test:release     # Asserts dist/index.html has zero admin tokens
npm run lan              # Local Wi-Fi WebSocket server on port 4173
npx cap sync android     # Sync web dist into Capacitor Android project
```

## Documentation

- [RELEASING.md](./RELEASING.md) — Git flow, Android APK signing, GitHub Actions, Play Store checklist, and troubleshooting.
- [COMPLIANCE_AND_MONETIZATION.md](./COMPLIANCE_AND_MONETIZATION.md) — Feature-flagged ads/billing, 4-layer child safety, COPPA/GDPR-K/PIPEDA/Google Play Families notes.
