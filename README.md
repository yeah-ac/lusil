# Lusil

**A home for your photography.** Curate photographs locally in Lusil Studio and publish a static gallery on your own domain.

[Project](https://lusil.yeah.ac/) · [Documentation](https://lusil.yeah.ac/docs/) · [Demo](https://demo.lusil.yeah.ac/) · [Starter](https://github.com/yeah-ac/lusil-starter)

## Start a gallery

Use the [starter template](https://github.com/yeah-ac/lusil-starter) to create a private repository. Clone it, then run `npm ci`, `npm run setup` and `npm run dev`. Import a JPEG in [Lusil Studio](http://127.0.0.1:4322/). Preview your gallery at [localhost:4321](http://localhost:4321/). Run `npm run build` and deploy only `dist/`.

After the first npm release, `npm create lusil@latest` will prompt for a folder. Use `npm create lusil@latest my-photos` to specify one directly.

## Development

Use Node.js 24, npm and Git. Run these commands from the project root.

```sh
npm run bootstrap
npm run verify
npm run dev --prefix starter
```

Studio runs on port 4322 alongside the Astro gallery on port 4321. For a temporary demo, use `npm run demo --prefix starter`. Keep your own photographs in a separate checkout.

## Structure

- [starter](starter/) is the source for the separate template repository and the CLI. Its [README](starter/README.md) covers importing, themes, privacy and deployment.
- [starter/admin](starter/admin/) contains the local app, analysis workers, image processing and Astro integration.
- [website](website/) contains the product site and getting started guide. It shares the starter’s fonts and icon.
- [scripts](scripts/) builds release archives. The CLI includes both lockfiles and runs without a network connection. Installing dependencies still requires npm or a populated cache.

## Releases

Read [RELEASE.md](RELEASE.md) for repository, package and hosting setup. The product and template have separate Git histories. The MIT licence covers the code. Images and third-party assets retain their own licences.
