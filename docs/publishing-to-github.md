# Publishing this project on GitHub (step by step)

You need a free GitHub account (https://github.com/signup) and `git` installed (`sudo apt install git`).

## A. Put the code on GitHub

1. On GitHub click **+ > New repository**. Name it `smart-proxy`. Choose **Public** if anyone should download it. Do **not** tick "Add a README" (we already have one). Click **Create repository**.
2. In a terminal, from the project folder:
   ```bash
   cd /var/project/personal-projects/proxy-service
   git init -b main
   git add .
   git commit -m "Smart Proxy 0.2.0"
   git remote add origin https://github.com/YOUR-NAME/smart-proxy.git
   git push -u origin main
   ```
   GitHub asks you to sign in. Use a **personal access token** as the password (GitHub > Settings > Developer settings > Personal access tokens), or install the GitHub CLI and run `gh auth login`.
3. Large build files (`.deb`, `.rpm`, `.AppImage`) are deliberately **not** committed; they go on the Releases page.

## B. Let people download the installer

**The Releases page stays empty until you publish a release.** The installers are not stored in the code (they are too big); they are attached to a release. Your Releases page is <https://github.com/vikaschauhan1/openshelfproxy/releases>.

### The automatic way (recommended)

Pushing a version tag makes GitHub build the Ubuntu `.deb`, the Windows `.exe` and both macOS `.dmg` files on its own machines and attach them to a **draft** release:

```bash
cd /var/project/personal-projects/proxy-service
git tag v0.2.0
git push origin v0.2.0
```

1. Open the repository's **Actions** tab and wait for the **Release** workflow to finish (about 10 minutes). If a job is red, open it and send me the log.
2. Open the **Releases** page. A **draft** release `v0.2.0` appears with the installers and a `SHA256SUMS` file attached.
3. Click the pencil (Edit), write a note such as "Ubuntu 24.04 + GNOME is tested. Windows and macOS are previews: not yet tested on real machines and unsigned. See docs/getting-started.md.", then click **Publish release**.

The tests must pass before anything is attached, so a red build means no installer for that system, which is the intended safety net.

### The manual way

1. On the repository page click **Releases > Create a new release**, choose **Choose a tag**, type `v0.2.0` and create it.
2. Drag in the files. The `.deb` is in `dist-deb/` on the computer where it was built. The Windows `.exe` and macOS `.dmg` come from the **Actions** tab: open a finished **Platform smoke (real OS)** run and download them under **Artifacts** (they are zipped; unzip first).
3. Only attach a Windows or macOS file if that system's checks in the run are green.
4. Click **Publish release**.

## C. Make the project page friendly

- On the repository page, **About** (gear icon): add a one-line description and topics like `proxy`, `ubuntu`, `gnome`.
- The first thing visitors see is `README.md`. It links to `docs/getting-started.md`, written for non-technical people.
- Add a `SECURITY` note (see `docs/security.md`) and keep the **Issues** tab on for bug reports.

## D. Releasing a new version later

1. `node scripts/release/bump-version.mjs 0.2.1`, update `CHANGELOG.md`.
2. `npm run build:ubuntu-deb`
3. `git add . && git commit -m "0.2.1" && git tag v0.2.1 && git push && git push --tags`
4. Create the release as in section B with the new `.deb`.

## E. Before you tell people it is ready

Run the checks listed as NOT RUN in `DEVELOPMENT_STATUS.md` that matter to you (a real phone, Firefox, upgrading from an older version). Say clearly on the release page which systems are supported.

## F. Licence

The project uses the MIT licence (`LICENSE`). Change it before publishing if you want different terms.
