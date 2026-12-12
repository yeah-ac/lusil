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

Use two separate static hosting projects linked to `yeah-ac/lusil` on main. The product project uses `node scripts/site.mjs` and output `dist/site`. The demo project uses `npm ci --prefix starter && node starter/tools/demo.mjs --export` and output `starter/dist-demo`. Use Node 24. Never publish the repository root or the package output directory.

Connect `lusil.yeah.ac` to the product project and `demo.lusil.yeah.ac` to the demo project. Use the DNS targets supplied by the host. Check that the certificate covers the nested demo hostname. Verify HTTPS, /docs/, the demo photo credits and the 404 response before announcing the release. The demo and landing page load photography from Unsplash.
