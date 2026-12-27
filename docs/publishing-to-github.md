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

Easiest way (works today, no setup):

1. On your repository page click **Releases > Create a new release**.
2. Click **Choose a tag**, type `v0.2.0`, and create it.
3. Drag these files into the box: `dist-deb/smart-proxy_0.2.0_amd64.deb` and its `.sha256` file. After you run the **Platform smoke (real OS)** workflow, its run page has the Windows `.exe` and macOS `.dmg` files under **Artifacts**; download and attach them too. You can add the AppImage and `.rpm` as well, with the note that they are less tested.
4. In the description write: "Ubuntu 24.04 + GNOME is tested. Windows and macOS are previews, not yet tested on real machines and unsigned. See docs/getting-started.md."
5. Click **Publish release**.

Automatic way: pushing a tag such as `v0.2.0` runs `.github/workflows/release.yml`, which builds the packages on GitHub and drafts a release. That workflow has been checked for syntax but has **never run on GitHub**, so the first run may need small fixes. Look at the **Actions** tab if it fails.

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
