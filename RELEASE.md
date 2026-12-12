# Releasing Lusil

Use the main repository as the source of truth. Make changes to the blank template in `starter/`, never in a personal gallery. Review and commit the source before building packages.

## GitHub

Create empty repositories `yeah-ac/lusil` and `yeah-ac/lusil-starter`. Push each local main branch to its matching origin. Mark the starter as a template. The two first commits should have no parents. Do not copy any personal repository history. For subsequent starter updates, compare the CLI output with a clean template checkout and review the diff before committing it.

## npm

Use an account authorised for the `lusil` npm organisation. Check ownership of the unscoped `create-lusil` name separately. Run `npm run bootstrap` then `npm run verify`. Inspect the tarballs in `dist/packages/` and confirm their version matches `starter/admin/package.json`. Set the version in the Studio manifest and lockfile before a new release. Publish the exact reviewed archives with `npm publish ./dist/packages/FILE.tgz --access public`, in this order.

1. `@lusil/core` exports the image pipeline and metadata helpers.
2. `@lusil/themes` exports theme definitions, CSS and font assets.
3. `@lusil/studio` supplies the local application and build command.
4. `@lusil/astro` exposes the Studio integration and depends on the matching Studio version.
5. `create-lusil` provides `npm create lusil@latest my-photos`.

The starter uses local sources for builds so it works before npm publication. The release step packages shared code directly from those sources. No registry tokens belong in this repository.

## Hosting

Use two separate static hosting projects linked to `yeah-ac/lusil` on main. The product project uses `node scripts/site.mjs` and output `dist/site`. The demo project uses `npm ci --prefix starter && node starter/tools/demo.mjs --export` and output `starter/dist-demo`. Use Node 24. Never publish the repository root or the package output directory.

Connect `lusil.yeah.ac` to the product project and `demo.lusil.yeah.ac` to the demo project. Use the DNS targets supplied by the host. Check that the certificate covers the nested demo hostname. Verify HTTPS, /docs/, the demo photo credits and the 404 response before announcing the release. The demo and landing page load photography from Unsplash.

With both clean local repositories side by side and GitHub CLI signed in, `node scripts/github.mjs --public` creates the public repositories, pushes main and marks the starter as a template. It does not publish npm packages or change DNS.
