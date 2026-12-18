# Releasing Lusil Studio

The manual **Stage Lusil Studio on npm** workflow accepts only the version in `packages/studio/package.json` on `yeah-ac/lusil` main. It tests and packs without publishing credentials. A separate job checks the archive digest and submits only `@lusil/studio` for approval. The GitHub environment is named `npm`.

## First release

1. In GitHub Settings → Environments create `npm`. Restrict deployment branches to `main`. Protect changes to the workflow on main.
2. On npm create a temporary granular token with package read/write for the `@lusil` scope only. Leave bypass 2FA off. Give it the shortest practical lifetime. Save it as the GitHub environment secret `NPM_BOOTSTRAP_TOKEN`.
3. In Actions run the workflow on main with version `0.1.0` and **First release only** checked. npm creates a public placeholder for a new package. Review the staged archive on npm and approve with 2FA.
4. Revoke the token and delete the environment secret. In the npm package settings disable token publishing and require 2FA.
5. When ready for the next release, configure a GitHub Actions trusted publisher on npm with owner `yeah-ac`, repository `lusil`, workflow `publish.yml` and environment `npm`. Allow staging only. Complete the first trusted release within npm’s two-day validation window.

## Subsequent releases

Bump Studio and refresh the Studio and starter development lockfiles. Review and push the changes. Run the workflow from main with the new version and leave the first-release checkbox off. GitHub authenticates with OIDC. Review and approve the staged version on npm with 2FA.

## Gallery distribution

After Studio is available, run `npm run verify` and generate a clean gallery with `node dist/packages/create-lusil/index.mjs ../new-gallery`. Test `npm install` and `npm run build` there. Sync the source files to the starter repository and review the diff. After pushing, run `node scripts/github.mjs` to enable and verify template mode. The unscoped `create-lusil` CLI has a separate release process.

## Hosting

Use branch `main` and Node 24. Leave the root directory blank for both projects. Keep the product site and demo on separate deployments.

### Product website (Pages)

Build with `node scripts/site.mjs`, output `dist/site`. The same deployment serves /docs/.

### Field Notes demo (Workers Builds)

- Build command: `npm ci --prefix starter && node starter/tools/demo.mjs --export`
- Deploy command: `npm run deploy:demo -- --name YOUR_DEMO_WORKER`. Replace the placeholder with the name shown on the demo Worker, not its domain.
- Build watch paths: leave the include default `*` or use `demo/*`, `website/*`, `starter/*`, `packages/studio/*`, `package.json` and `wrangler.demo.jsonc`. These match files in Git. Never put the generated output folder here.
- If preview builds are enabled, give their upload command the same config and Worker name: `starter/node_modules/.bin/wrangler versions upload --config wrangler.demo.jsonc --name YOUR_DEMO_WORKER`.

The deploy script uses the Wrangler installed during the build. Its explicit config serves only `starter/dist-demo`. For a local check, run the build first, then append `--dry-run` to the deploy command. If the demo is a Pages project instead, use the same build command and set the output directory to `starter/dist-demo`. There is no separate deploy command on Pages.

Deploy the latest commit after changing the settings. Check the demo Worker URL first. Its title should be Field Notes and /search-index.json should contain eight photos. If that works but the custom domain shows Lusil Studio, check the domain association, DNS target and any redirect rules. Never publish the repository root or package output.

Connect `lusil.yeah.ac` to the product project and `demo.lusil.yeah.ac` to the demo project. Use the DNS targets supplied by the host. Check that the certificate covers the nested demo hostname. Verify HTTPS, /docs/, the demo photo credits and the 404 response before announcing the release. The demo uses six landscapes from Unsplash and two local AI-generated portraits. The product site serves local screenshots.

The demo includes a browser-only Studio playground at `/play/`. Its build copies the inspector and UI styles from the package. When Studio dependencies are absent, it installs only the locked Preact, HTM and Leaflet packages from `demo/` in a temporary directory. No model or Studio server is required. Check that accepting June, changing a caption and choosing a theme carry through to `/preview/`, and that Reset clears the preview. Neither route belongs in a user's gallery.
