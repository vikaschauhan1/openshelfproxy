# Publish to npm using GitHub

This publishes the npm package, not the `.deb`, `.exe`, or `.dmg` installers.
The [Stage npm package](https://github.com/vikaschauhan1/openshelfproxy/actions/workflows/npm-publish.yml) workflow runs Linux checks and builds an archive. Windows and macOS still need separate testing before claiming they work. Do not approve a package you have not reviewed.

## First release

1. Create an [npm account](https://www.npmjs.com/signup), verify your email, and enable two-factor authentication. Confirm that `openshelf-proxy` is still available; someone else could claim the name first.
2. On npm, open your profile menu > **Access Tokens** > **Generate New Token**. Create a **granular access token** with a short expiration. Under **Packages and scopes**, choose **Read and write (stage only)**. For a brand-new unscoped package, choose **All Packages** if the new name is not selectable. Do not enable bypass 2FA. This token may grant access to your other packages, so revoke it immediately after bootstrapping. Copy it; never put it in a repository file or chat.
3. On GitHub, open the repository > **Settings** > **Secrets and variables** > **Actions** > **New repository secret**. Name it `NPM_STAGE_TOKEN`, paste the token as its value, and save.
4. Open [Actions > Stage npm package](https://github.com/vikaschauhan1/openshelfproxy/actions/workflows/npm-publish.yml) > **Run workflow**. Select branch **main**, choose authentication **bootstrap**, and click **Run workflow**.
5. Open the new run. If it fails, do not approve anything; open the failed job for its error. If it succeeds, npm creates a public placeholder version `0.0.0-stage`, but the actual version is not installable yet.
6. On npm, open your account's **Staged Packages** tab. Review `openshelf-proxy`, its version, and its contents, then click **Approve** and complete the 2FA challenge. Only then is that version public at [npmjs.com/package/openshelf-proxy](https://www.npmjs.com/package/openshelf-proxy).
7. Revoke the temporary token in npm **Access Tokens** and delete `NPM_STAGE_TOKEN` from GitHub Actions secrets.

## Later releases without a token

1. In the repository, update the version in the root and workspace manifests and lockfile using `node scripts/release/bump-version.mjs <new-version>`, review the changes, and push them to `main`. Every release needs a new version.
2. When ready to stage that release, open the package's **Settings** on npm > **Trusted publishing** > **GitHub Actions**. Enter:
   - Organization or user: `vikaschauhan1`
   - Repository: `openshelfproxy`
   - Workflow filename: `npm-publish.yml`
   - Environment: leave blank
   - Leave direct `npm publish` disabled; staging is allowed.
3. Save, then within two days run **Actions > Stage npm package > Run workflow**, select **main** and authentication **trusted**. A new trust configuration expires if it is not successfully used within two days. The existing configuration can be reused after it is validated.
4. Review and approve the staged version on npm with 2FA as above.

For extra protection after trusted publishing is working, set the package's **Publishing access** to **Require two-factor authentication and disallow tokens**. This does not block the trusted publisher.

Sources: [npm staged publishing](https://docs.npmjs.com/staged-publishing/) and [trusted publishing](https://docs.npmjs.com/trusted-publishers/).
