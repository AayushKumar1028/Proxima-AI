# Contributing to Proxima

## Before you open a pull request

Run the same checks as the **CI Quality Gate** locally:

1. Backend tests:

   ```bash
   python -m pip install -r backend/requirements-dev.txt
   python -m pytest backend/tests -q
   ```

2. Frontend syntax and build checks:

   ```bash
   node --check web/sw.js
   node --input-type=module --check < web/js/local-pptx.js
   node --input-type=module --check < web/js/local-stl.js
   node --input-type=module --check < web/js/openscad-worker.js
   cd desktop
   npm run check:js   # main.js, quick.js, diagnostics.js, workers/openscad-worker.js
   npm ci
   npm run build
   ```

3. Tauri config and committed-artifact checks:

   ```bash
   python scripts/ci_quality_gate.py config
   python scripts/ci_quality_gate.py artifacts
   ```

The GitHub Actions workflow `.github/workflows/ci.yml` runs these checks on every push to `main` and every pull request. It has three fast jobs:

- **Backend tests (pytest)** — installs Python and desktop Node dependencies, then runs `pytest backend/tests/`.
- **Frontend syntax and build** — checks web JavaScript syntax and runs `npm run check:js`, installs desktop dependencies with `npm ci`, and builds the Vite frontend.
- **Config and secret scan** — parses `desktop/src-tauri/tauri.conf.json`, requires `bundle.createUpdaterArtifacts: true`, rejects private keys and placeholders, and fails if `.env` (other than `.env.example`), `*.key`, `browser_profile/`, or `*.db` files are tracked in Git.

`.github/workflows/release.yml` is separate and runs only when a version tag is pushed. Do not add signing keys or secrets to the repository. Keep `release.yml` focused on signed release builds.

## Release flow

1. Merge your changes to `main` and wait for the **CI Quality Gate** workflow to pass.
2. Confirm the production updater public key is in `desktop/src-tauri/tauri.conf.json` under `plugins.updater.pubkey`. The checked-in value is an example key; replace it with the contents of your `proxima-updater.key.pub` before signing a release. Confirm `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` are set in GitHub Actions secrets. See **Signing keys and GitHub Secrets** in `README.md`.
3. Bump the version in `desktop/package.json`, `desktop/package-lock.json`, `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml`, and `desktop/src-tauri/Cargo.lock`, then merge or push that commit to `main`.
4. Create and push the version tag:

   ```bash
   git tag -a vX.Y.Z -m "Proxima vX.Y.Z" && git push origin vX.Y.Z
   ```

   For example, to release version `1.5.1`:

   ```bash
   git tag -a v1.5.1 -m "Proxima v1.5.1" && git push origin v1.5.1
   ```

   Use an annotated tag so the tag carries the release message. README shows the same command.

5. Open **GitHub → Actions → Release Proxima Desktop** and wait for both matrix jobs. Confirm the GitHub Release has the Windows NSIS installer and `.sig` files, the Linux AppImage and `.deb` packages, and `latest.json`.
6. Install the older version and check that the new release appears in the update toast. Updates only install after the user chooses **Update & Restart**.

To re-run a failed release, delete the tag and GitHub Release, fix the issue on `main`, and push the tag again on a green commit. Never rotate the updater signing key without shipping a fresh installer that embeds the new public key.
