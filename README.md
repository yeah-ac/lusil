# Lusil

**A home for your photography.** Curate photographs locally in Lusil Studio and publish a static gallery on your own domain.

[Project](https://lusil.yeah.ac/) · [Documentation](https://lusil.yeah.ac/docs/) · [Demo](https://demo.lusil.yeah.ac/) · [Starter](https://github.com/yeah-ac/lusil-starter)

## What lives here

- [Studio](packages/studio/) is the npm package `@lusil/studio`. It runs the local editor, processes images and integrates with Astro.
- [The gallery](starter/) is the editable Astro site. Development links Studio from this checkout. The [template exporter](scripts/template.mjs) pins the matching npm version and excludes maintainer tooling.
- [The website](website/) hosts the product pages and documentation.

## Start a gallery

After the first npm release, choose **Use this template** on [lusil-starter](https://github.com/yeah-ac/lusil-starter) or run `npm create lusil@latest my-photos`. Both produce the same files. In the new gallery run `npm install`, `npm run setup` and `npm run dev`.

## Development

Use Node.js 24, npm and Git. Run these commands from the project root.

```sh
npm run bootstrap
npm run verify
npm run dev --prefix starter
```

Studio runs on port 4322 alongside the Astro gallery on port 4321. For a temporary demo, use `npm run demo --prefix starter`. Keep your own photographs in a separate checkout.

## Releases

Read [RELEASE.md](RELEASE.md) for repository, package and hosting setup. The product and template have separate Git histories. The MIT licence covers the code. Images and third-party assets retain their own licences.
