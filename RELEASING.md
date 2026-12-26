# Releasing Overdrive Foosball

This guide covers everyday development, GitHub Actions deployments, Android APK builds, signing keys, and Google Play release steps.

## Workflows Summary

| Workflow | Trigger | Purpose | Admin Code |
| --- | --- | --- | --- |
| `.github/workflows/pages.yml` | Push to `main`, manual | Runs physics tests, builds release bundle, verifies admin omission, deploys GitHub Pages | **OMITTED** |
| `.github/workflows/build-apk.yml` | Manual / called by release | Builds installable debug APK or signed release APK and attaches to GitHub Release | **OMITTED** by default (optional flag on debug only) |
| `.github/workflows/bump-and-release.yml` | Manual | Bumps `package.json` + Android `versionCode`/`versionName`, tags `vX.Y.Z`, creates GitHub Release, chains `build-apk.yml` | **OMITTED** |

## Everyday Git Flow

Use feature branches or direct commits to `main` with clear prefixes:

- `feat:` new gameplay feature, powerup, twist, or UI
- `fix:` bug fix or physics invariant correction
- `chore:` config, dependencies, docs, release bump

Always run verification before pushing:

```bash
npm run test
```

## Local Android Build (Capacitor)

```bash
npm run build:release
npm run test:release
npx cap sync android
cd android && ./gradlew assembleDebug
```

## Manual APK Build on GitHub Actions

Via **Actions → Build Android APK → Run workflow**, or via CLI:

```bash
gh workflow run build-apk.yml -f create_release=true -f release_type=debug
```

## Version Bump & Release

Run **Actions → Bump Version & Release** with `bump` (`patch` | `minor` | `major`), `build_apk: true`, `release_type: release`, and optional `release_notes`.

## Android Release Signing Keystore

Generate a release keystore **once** (never commit `*.keystore` or `*.jks`):

```bash
keytool -genkey -v -keystore overdrive-release.keystore \
  -alias overdrive -keyalg RSA -keysize 2048 -validity 10000
base64 -w 0 overdrive-release.keystore > keystore.b64
```

Add these 4 repository secrets under **Settings → Secrets and variables → Actions**:

1. `ANDROID_KEYSTORE_BASE64` — contents of `keystore.b64`
2. `ANDROID_KEYSTORE_PASSWORD` — keystore password
3. `ANDROID_KEY_ALIAS` — alias (e.g. `overdrive`)
4. `ANDROID_KEY_PASSWORD` — key password

## Google Play Store Checklist

- Upload a signed `.aab` (`./gradlew bundleRelease`) instead of `.apk` for Play Store submissions.
- Replace placeholder adaptive launcher icons and splash screens under `android/app/src/main/res/`.
- Host a public Privacy Policy URL and update `GAME_CONFIG.privacyPolicyUrl` in `src/game/config.js`.
- Complete **App Content → Ads**, **Target audience and content**, and **Data safety** declarations.
- Verify `VITE_ENABLE_ADMIN=false` is used (enforced automatically by `build:release` and `test:release`).

## Troubleshooting

- **Branch protection blocks push**: push a feature branch and open a PR (`gh pr create`).
- **Lockfile mismatch in CI (`npm ci`)**: run `npm install` locally and commit `package-lock.json`.
- **Android signature mismatch on reinstall**: uninstall the existing debug APK before installing a signed release APK (different keys cannot overwrite in place).
- **Local Wi-Fi LAN server unreachable**: verify both devices share the same Wi-Fi network and allow port `4173` on the host firewall. If running over GitHub Pages HTTPS, use **Direct P2P** WebRTC mode.
