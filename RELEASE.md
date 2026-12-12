# Releasing Lusil

1. Bump the Studio version in `packages/studio` and refresh both development lockfiles. Run `npm run bootstrap` and `npm run verify` from the repository root.
2. Review the two archives under `dist/packages`. Publish the Studio archive first with `npm publish ./dist/packages/lusil-studio-VERSION.tgz --access public`. Confirm that the exact version is available on npm.
3. Run `node dist/packages/create-lusil/index.mjs ../new-gallery` into an empty directory. Test `npm install` and `npm run build` there. Sync those generated source files to a clean `yeah-ac/lusil-starter` checkout, excluding install and build output. Review and commit the diff.
4. Push each repository manually. Run `node scripts/github.mjs` with an authenticated GitHub CLI to enable and verify **Template repository** on the starter. This command never pushes code.
5. Publish the matching `create-lusil` archive. Check the GitHub template and CLI produce identical source files. Each gallery creates its own lockfile on first install.

## Hosting

Use two separate static hosting projects linked to `yeah-ac/lusil` on main. The product project uses `node scripts/site.mjs` and output `dist/site`. The demo project uses `npm ci --prefix starter && node starter/tools/demo.mjs --export` and output `starter/dist-demo`. Use Node 24. Never publish the repository root or the package output directory.

Connect `lusil.yeah.ac` to the product project and `demo.lusil.yeah.ac` to the demo project. Use the DNS targets supplied by the host. Check that the certificate covers the nested demo hostname. Verify HTTPS, /docs/, the demo photo credits and the 404 response before announcing the release. The demo and landing page load photography from Unsplash.
