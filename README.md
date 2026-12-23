# Lusil

**A home for your photography.** Curate photographs locally in Lusil Studio and publish a static gallery on your own domain.

[Project](https://lusil.yeah.ac/) · [Documentation](https://lusil.yeah.ac/docs/) · [Demo](https://demo.lusil.yeah.ac/) · [Starter](https://github.com/yeah-ac/lusil-starter)

**Lusil Studio runs on your computer.** You open it in a browser, alongside a local preview of your gallery. We recommend **Cloudflare Pages connected to GitHub** for the public site. Once you publish, you can close Studio and turn off your computer. Your gallery stays online.

## From a shoot to an album

Keep your RAW files and backups in your usual photo library. Finish the edit in Lightroom, Capture One or your preferred editor, then export the frames you want to share as JPEGs. In Studio, group them into an album, pick your favourites, write captions and check which names and places visitors will see.

## Start on your computer

Use your own copy of the starter for your photos. This repository contains the Studio source and the Lusil website. [Developing Lusil?](#development)

1. Install [Node.js 24](https://nodejs.org/) and [Git](https://git-scm.com/). Sign in to GitHub and [Cloudflare](https://dash.cloudflare.com/). You can start without buying a domain.
2. On [lusil-starter](https://github.com/yeah-ac/lusil-starter), choose **Use this template → Create a new repository**. Make your own copy private. Clone it with GitHub Desktop or Git.
3. In a terminal, open your copy’s top-level folder, the one containing `package.json`. Run each command in order. Setup asks for your gallery name and details. Leave the address blank if you don’t have one yet, and keep public coordinates off unless you want to share them.

```sh
npm install
npm run setup
npm run dev
```

Open the local address Astro prints and click **Open Studio** in the header. Studio opens in a second tab. Keep the terminal running. Choose **Add photos → New album**, import your JPEGs and give the album a title. Select a photo and press **P** to pick it. Check the gallery tab. Optional models can wait.

## Publish with Cloudflare Pages (recommended)

### Check your first album

In a second terminal in the same folder, run the following commands. Open the preview address and check the photos, captions, names and locations. Press **Ctrl+C** to stop the preview.

```sh
npm run build
npm run preview
```

In GitHub Desktop or Git, commit and push your setup changes to `main`, including `site.config.mjs` and any changed `package.json` or `package-lock.json`. In Studio, click **Publish**, review the selected photos and warnings, write a message and choose **Commit and push**. If Studio can only commit, publish your branch to GitHub in your Git client and push it. Check GitHub for the new commit. Keep `public/original/`, `.lusil/` and secrets out of Git.

### Connect your gallery once

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open **Workers & Pages → Create application**. Follow the **Get started** or **Continue to Pages** link for **Pages**, then choose **Import an existing Git repository**.
2. Connect GitHub, grant access to your private gallery repository and select it. Choose a project name. If you see a **Deploy command** such as `npx wrangler deploy`, go back and choose Pages.
3. Use these settings for the gallery you created from the template.

| Pages setting | Value |
| --- | --- |
| Production branch | `main` |
| Framework preset | Astro |
| Root directory | Leave blank (repository root) |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node.js | 24 via the included `.node-version`. If overriding it, set `NODE_VERSION` to `24`. |

4. Choose **Save and Deploy**. When the build succeeds, open the assigned `https://your-project.pages.dev` address in a private window. A private GitHub repository can serve a public gallery. Only the built site is served. **Open Studio** appears only during local development.
5. For your own address, open **Custom domains → Set up a custom domain** in the Pages project. Add the hostname there first, follow the DNS instructions and wait for HTTPS to work. You can also keep the Pages address.
6. Set `url` in `site.config.mjs` to the final HTTPS address without a trailing slash. Commit and push that file so the sitemap and shared links use the right address.

## After the next shoot

Run `npm run dev` in the same gallery folder, open Studio and add your next exports. **Publish → Commit and push** sends the selected changes to GitHub. Cloudflare rebuilds automatically on pushes to `main`. Check **Deployments** and open the new album on your public site.

[Studio guide](https://lusil.yeah.ac/docs/) · [Cloudflare setup and troubleshooting](https://lusil.yeah.ac/docs/#cloudflare) · [Custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)

## What lives here

- [Studio](packages/studio/) is the npm package `@lusil/studio`. It runs the local editor, processes images and integrates with Astro.
- [The gallery](starter/) is the editable Astro site. Development links Studio from this checkout. The [template exporter](scripts/template.mjs) pins the matching npm version and excludes maintainer tooling.
- [The website](website/) hosts the product pages and documentation.

## Development

Use Node.js 24, npm and Git. Run these commands from the project root.

```sh
npm run dev
```

Open the gallery address printed in the terminal (usually [localhost:4321](http://localhost:4321/)) and choose **Open Studio**. Studio normally runs at [127.0.0.1:4322](http://127.0.0.1:4322/). Press Ctrl+C to stop both.

The first launch needs internet access to download the six Unsplash landscapes. It also imports the two Paris portraits. All eight have local originals for Develop. Edits, imports and optional model downloads stay in `starter/.lusil/dev/` across restarts. This test gallery has no publishing remote. Keep personal photos in a separate checkout.

Run `npm run verify` for the project checks. Use `npm run demo --prefix starter` to preview the public playground.

## Releases

Read [RELEASE.md](RELEASE.md) for repository, package and hosting setup. The product and template have separate Git histories. The MIT licence covers the code. Images and third-party assets retain their own licences.
