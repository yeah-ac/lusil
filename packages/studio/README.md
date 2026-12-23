# Lusil Studio

A local app for adding photos to a static photo site and curating them. It handles tags, people, places, picks and dates, then publishes by committing to git. Everything runs on your machine. Publishing may push commits or upload to configured object storage. Backup targets can also be remote.

```bash
npm run admin                        # from the site: starts Studio
npx lusil-studio                # project in the current folder → http://127.0.0.1:4322
npx lusil-studio --root ../site --port 5000 --no-ai
```

Install Studio in your gallery with `npm install @lusil/studio`.

The app only listens on 127.0.0.1 and has no login. Phone upload opens a second, LAN-only listener; see below.

### URLs

Every place in the app has its own URL, so reloading, Back/Forward, bookmarks and ⌘-click into a new tab all work:

| URL | |
|---|---|
| `/` · `/albums/33` · `/tags/beach` | photos, one album, one tag; add `?filter=untagged`, `?q=…`, `?photo=small/33/a.jpg` (selected), `&large` (large view), `?review` |
| `/people` · `/people/jon` | people, one person |
| `/map` · `/similar` · `/tags` · `/needs-attention` | map (keeps `album`, `tag`, `filter`, `q`), similar shots, tag list, problems |
| `/settings/privacy` | a Settings section (`/settings` opens the last one used) |

Places are history entries. Search, selection and stepping through photos update the current entry. Back closes the large view and review mode. `public/js/router.js` holds the mapping. The server returns the app for any path outside `/api`, `/app`, `/vendor`, `/media`, `/thumb` and `/face`.

### From a shoot to a gallery

Choose **Edit photo** (E) in the library or on an open photo. Use **Compare** (Shift+C) for two frames or **Survey** (N) for up to six directly from the grid. Check frames in the filmstrip to choose a set. Use **Linked 1:1** and drag to inspect the same area in each original. Arrow keys move between frames. Use **P** to pick, **X** to reject, **U** to clear, **0–5** to rate and **J** to toggle clipping. The histogram describes the preview. **Suggest sharpest** compares edge detail and clipped pixels. Grain, texture and framing affect that estimate. It never rejects a frame. In Similar shots, **Keep only pick** rejects the rest of the group.

Open **Filters** to save a smart collection. To group selected frames, choose **+ Collection** or **Stack** in the details panel. A stack leaves its first frame in the filmstrip. Open the stack by name to see the others.

**Edit photo** draws every change on the photo as you make it. The tools are **Edit**, **Crop**, **Mask**, **Presets**, **History** and **Export**.

- **Edit** has light, colour, a colour mixer, colour grading, a tone curve for each channel, detail and effects. Exposure is in stops. **Auto** sets the light, and **Pick a neutral** sets the white balance from something grey or white in the photo. Double-click a slider to reset it, or click its number to type a value.
- **Crop** shows the finished frame while you work. Drag the corners to crop, inside to move and outside to turn. **Level** straightens a photo when it can find a clear horizon, and leaves it alone when it can't.
- **Mask** limits a change to part of the photo: subject, background, object, brush, linear or radial gradient, brightness range or colour range. A photo can have eight masks, each with its own light, colour and detail. **Change colour** gives what is selected a new colour and keeps its folds and texture, **Hue** shifts the colours it has, and **Mask strength** turns everything the mask does up or down. Subject and background need the portrait download, and object needs the object download.
- **Object** masks select whatever you click: a person, a jacket, a flower, the sky. Open **Mask** and click the photo. Click something else to add it, and hold Option (Alt on Windows) to take something away. Every click leaves a dot with settings of its own: click the dot to choose **Whole**, **Part** or **Detail**, to switch between adding and taking away, or to remove it. Taking away starts with the smallest thing under the click, so you can click a pair of glasses and then take away the frame, piece by piece, to keep the lens. For anything the clicks miss, switch to **Brush** (or press B) and paint it in, or hold Option to paint it out. What you paint stays when you change the clicks. Studio keeps each selection beside the edit, so it stays the same without the model or after a better one replaces it.
- **Presets** shows each look on your photo. Point at one to try it, click to keep it, then set its strength. Presets never change the crop or masks.
- **History** lists each step and the saved versions, and restores the original.

The quickest way to edit is to hold a key and drag across the photo, scroll or press the arrow keys: **Q** exposure, **W** contrast, **A** highlights, **S** shadows, **E** temperature, **D** vibrance. **Z** zooms, **\\** shows the photo before your changes and **Y** splits the two. ⌘Z undoes. Press **?** for the rest.

Edits save as you work, separately from your gallery. Close Studio and they are still there. **Apply to gallery** replaces the gallery copies at their existing URLs, so check the result before publishing as usual. To edit a set, check the photos in the filmstrip and choose **Match all checked photos** in **Presets**, or copy and paste a look with ⌘C and ⌘V. Each photo keeps its own crop and masks. **Apply all** then updates every edited photo, one at a time. If one fails, the photos before it stay applied.

Apply needs a local original and the standard image pipeline. **Export** downloads a JPEG without embedded metadata. Web limits the long edge to 2,048 pixels, print to 6,000 and full keeps the edited dimensions. **16-bit TIFF** keeps the most tones for further editing or printing.

Your graphics chip draws the live view and paints finished files. Studio frames the photo, checks a few rows of the result against its own, and saves it. If the chip can't do it, or the result doesn't match, Studio paints the file on your processor cores instead. Live drawing needs WebGL 2. Without it, Studio renders each change, which is slower.

The picture maths lives once, in `public/js/kernel.js`, and runs as a shader on the graphics chip and as JavaScript on the processor. Change it there so the two cannot drift apart.

If you finish pictures in Lightroom or Capture One, set up a watch folder in **Settings → Importing** and choose **Use folder name**. For revisions use **Edit photo → History → Pair RAW or re-export** on the existing photo. Select **Read XMP** to review keywords, rating and colour label. Studio leaves externally edited sidecars alone and uses a separate `.lusil.xmp` when needed.

**Add photos** accepts RAW files and uses a local installation of darktable. Set `LUSIL_DARKTABLE` to the path of `darktable-cli` if Studio cannot find it. Camera support depends on that installation. Studio develops the file in 16 bits, so strong changes to highlights and shadows stay smooth, and keeps a JPEG with the same look for the gallery. A photo added as RAW opens from its 16-bit version. Pairing a RAW with an existing photo switches your edit to it; **History → Files** switches back. Anything the sensor itself clipped can't be recovered. The 16-bit versions are large, about 145 MB for 24 megapixels, so Studio keeps the latest 24 in `.lusil/cache/raw` and develops older ones again when you open them. If darktable can't supply 16 bits, Studio edits its JPEG. The `sources` and `develop` directories and `collections.json` live under `.lusil` by default. Studio folder backups copy them into `workspace`. Include these paths yourself if you run a custom backup command.

### Downloads

Choose **Library and portrait tools** for faces, similar shots, available place names and portrait masks (about 36 MB in total). **Click to select** (78 MB) and **Visual search and suggestions** are separate, optional downloads. The size shown excludes files you already have. Skip any of them and return to **Settings → Downloads** later, or expand **Individual downloads** to choose just one tool. The public playground does not download these models.

| Download | Size | Needed for | After it arrives |
|---|---|---|---|
| Face recognition (face-api.js weights) | 12 MB | People, names on faces | scans every photo for faces |
| Photo similarity (MobileNet v2, TF Hub) | 14 MB | Similar shots, tags from similar photos | indexes every photo |
| Place names (GeoNames cities15000, CC BY 4.0) | 3.4 MB | town and country tags | refreshes suggestions |
| Portrait masks ([MODNet](https://huggingface.co/Xenova/modnet), quantised) | 6.6 MB | Subject and background masks | runs when you select a mask |
| Object masks ([SAM 2.1 Tiny](https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX), Apache 2.0) | 78 MB | Clicking anything in Develop to select it | studies a photo when you open **Mask** and looks closer at whatever you click, on the graphics chip if it can |
| Image understanding (CLIP, Hugging Face), optional | 156 MB | describe-to-search, tags from the image | indexes every photo |

Without any of them, tag suggestions still come from photos taken the same day or nearby. `lib/assets.mjs` lists the downloads; the client gates features by the ids in each entry's `features`.

## Features

| | |
|---|---|
| **Adding photos** | Drag in files or folders, use a file picker, a **watch folder** (any cloud-drive sync folder, a camera card, an inbox) or **phone upload** over Wi-Fi with a QR code. Exact duplicates are skipped, name clashes are renamed, and unreadable files are refused. |
| **Tags** | Autocomplete. **Suggestions** borrow tags from photos taken the same day, nearby, or that look similar, plus city/country from GPS (offline). **From the image** (CLIP, optional): ideas from the picture alone, scored against a ~330-word photo vocabulary (`lib/vocabulary.mjs`) plus your own tags, then mapped onto an existing tag where one means the same (spelling, singular/plural, synonyms — “ocean” → your “sea”) or written in your naming style when new (case, separator, and singular/plural learned from your tags). Also **presets**, rename/merge/delete, and copy/paste metadata (⌘⇧C / ⌘⇧V). |
| **People** | Faces are detected locally (face-api.js) and matched to people. In **People**: review suggested faces (confirm / not this person), choose a cover face, rename, move faces between people, and name groups of unnamed faces at once. |
| **Places** | Map editor with search and "nearby in time", a **Map** view where you drag photos onto the map, and **GPX geotagging** with automatic camera-clock offset detection. |
| **Privacy zones** | Inside a zone (e.g. home), GPS is removed from the published image files and the site shows no location, or one rounded to about 1 km. A check reports any already-published photos that break the rules. |
| **Curation** | Pick / reject / 0–5 stars, a full-screen **Review** mode (P, X, U, 0–5), **Similar shots** (bursts and near-duplicates: keep the best, reject the rest), **hide from site** without deleting, album titles and notes, date editing and time shifting. |
| **Search** | Text search, plus optional **describe-to-search** ("dog on the beach") with a local CLIP model. |
| **Publishing** | Commits exactly the chosen photos and the curated data files, then optionally pushes. Rejected, hidden and name-clash photos are left out by default. If the remote has newer commits (a dependency bot, another computer), yours are replayed on top of them in git's object store and pushed, with no force and no checkout, so uncommitted work is never touched; the local branch then catches up with `reset --keep`, or stays put and says which uncommitted files are in the way. A real clash, or a push that fails, keeps the commit and explains what to do. Needs git 2.40+ (older versions push as before). |
| **Safety nets** | Undo for everything, including undoing changes out of order. XMP sidecars next to originals (tags, caption, rating, GPS, named face regions in MWG format). Backup to a folder or with any command (rclone etc.). |

## How suggestions work

These approaches were measured on the author's library (about 870 photos) by hiding each photo's tags and checking what would have been suggested:

| | Precision | Photos helped |
|---|---|---|
| Tags: similar-looking photos only (the old `auto-tag` script, ≥0.6) | 57% | 8% |
| Tags: same day + nearby + similar (admin), a quarter of the shoot tagged first | 83% | 94% |
| People: the old `auto-tag` script (every person under 0.65 per face) | 11% | — |
| People: admin matcher, whole album held out | ~76–82% | recall ~37% |

The people matcher:
- builds profiles from faces you name, plus photos with exactly one usable face and one person tag;
- also uses photos where the number of faces equals the number of person tags;
- matches each face to at most one person by the mean of their 3 nearest samples, and only when the best match clearly beats the runner-up;
- ignores faces smaller than 5% of the photo.

About a quarter of photos tagged with people have no detectable face (backs of heads, sunglasses, distance), which caps recall. Naming faces in Studio is the biggest remaining improvement.

`src/data/face-index.json` holds face descriptors (biometric data): it's gitignored and stays on your machine. `face-labels.json` holds only the names and boxes you give faces, and stays local by default. Names copied into photo metadata can still be published.

## Running with an Astro site

`@lusil/studio/astro` is an Astro integration. Add it to `astro.config.mjs` and `astro dev` adds **Open Studio** to the gallery header. It opens the editor in a new tab. Studio uses port 4322 by default, reuses an editor for the same project and picks a free port if another project is running there. It also adds a **Lusil Studio** app to Astro's dev toolbar:
- Open the photo, tag or map you're looking at in Studio.
- See the chosen site theme, and preview the others on the page you're on.

```js
import { defineConfig } from 'astro/config';
import studio from '@lusil/studio/astro';
export default defineConfig({ integrations: [studio()] });
```

Under `astro build` it does nothing, and Astro never ships the dev toolbar, so the production site contains no trace of Studio. Set `LUSIL_STUDIO=off` to keep the toolbar app but not start Studio. Photo pages mark themselves for the app with a dev-only `data-studio-key` (the photo's key without the leading slash).

## Configuration

Put `lusil.config.mjs` (or `.js` / `.json`) in the project root. Every key is optional, and paths are relative to the project root.

```js
export default {
  publicDir: 'public',               // photo entry paths ("/small/1/a.jpg") resolve against this
  originalsDir: 'public/original',   // one sub-folder per album
  data: {                            // committed: photos, overrides, taxonomy, suggestions, studio, faceLabels
    photos: 'src/data/photos.json',
    overrides: 'src/data/photo-overrides.json',
    taxonomy: 'src/data/tag-taxonomy.json',
    suggestions: 'src/data/tag-suggestions.json',
    studio: 'src/data/studio.json',          // album titles, picks/rejects, ratings, presets
    faceLabels: 'src/data/face-labels.json', // names given to faces (no biometric data)
    faceIndex: 'src/data/face-index.json',   // face descriptors — biometric, keep out of git
    contentIndex: 'src/data/content-index.json',
  },
  localDir: '.lusil',       // machine-local settings, caches and models — gitignore it
  modelsDir: 'models/face-api',
  people: [],                        // person tags until tag-taxonomy.json has a "people" list
  site: { name: 'My photos', url: 'http://localhost:4321', photoUrl: '/photo/{slug}/', themes: [] }, // url: where "View on site" opens
  map: { tiles: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '© OpenStreetMap contributors' },
  geocoder: { search: 'https://nominatim.openstreetmap.org/search' }, // null = no network place search
  albums: { naming: 'number' },      // or 'month' (YYYY-MM)
  locale: 'en-GB',
  ui: { captionHint: '' },           // shown under the caption field
  publish: { extraFiles: [] },
  places: { case: undefined },       // 'lower' | 'title' for suggested place tags; inferred by default
  clip: { model: 'Xenova/clip-vit-base-patch32' },
  // Settings → Storage measures against these (defaults shown: Cloudflare Pages free, GitHub's guidance)
  limits: { deployFiles: 20000, repoBytes: 5 * 1024 ** 3, pagesPerPhoto: 1, otherFiles: null /* tags + 50 */ },
  ideas: { top: 4, minZ: 3 },        // image-only ideas: at most `top`, only concepts ≥ minZ standard deviations above the photo's average
  defaultPipeline: {                 // the built-in pipeline: JPEG width and quality, AVIF quality
    display: { dir: 'public/photography', width: 3200, quality: 90, avif: 68 }, // the full-size version
    thumb: { dir: 'public/small', width: 1200, quality: 60, avif: 55 },
  },
  pipeline: null,                    // a custom adapter, see below
};
```

Settings that belong to one computer, or are sensitive, live in `<localDir>/settings.json` and are edited in **Settings** (Importing, Privacy, Backup, Faces & similarity, Search & places, Downloads). **Settings → Storage** shows the repository size, the deploy's file count against `limits.deployFiles` (and how many more photos fit, from the adapter's outputs per photo), and whether the originals have a backup. That covers privacy zones (they contain home coordinates), watch folders, the backup target and the phone-upload port. `ai.workers` in the config sets the analysis pool size (default: CPU cores − 2, at most 4).

## The image pipeline and the site build

The built-in pipeline (`lib/images.mjs`) makes, for each original, a full-size and a grid-size JPEG with an AVIF copy of each. It writes a photo entry with the EXIF data, a five-colour palette, RGB histograms, a blurred placeholder and the served widths. It needs only sharp, exifr, piexifjs, get-rgba-palette.

The site build runs the same code, so what Studio shows is what the build publishes:

```bash
npx lusil-studio-build metadata   # every photo in thumb.dir → photos.json; what `npm run build` runs
npx lusil-studio-build images     # resize originals that have no copies yet
npx lusil-studio-build            # both
```

`build.mjs` reads the same config file (`defaultPipeline`, `locale`, `data`), leaves out photos whose override says `hidden: true`, and adds new tags to the taxonomy. It matches file extensions in any case (`.JPG` too), so a Linux build includes the same photos as a Mac.

## Pipeline adapters

If your site already has its own build step, supply an adapter instead, so the app produces exactly what your build does.

```js
export default {
  async pipeline({ root, config }) {
    return {
      name: 'my-site',
      key: (rel) => `/small/${rel}`,            // the entry's smallFile for originals/<rel>
      rel: (key) => key.replace(/^\/small\//, ''),
      previewPath: (rel) => `${root}/public/small/${rel}`, // used for previews, faces, similarity
      outputs: (rel) => [/* every file the pipeline creates, absolute paths */],
      processOriginal: async (rel, { force }) => {},       // make the derived files
      describe: async (rel, { overrides }) => ({ /* photo entry, overrides spread on top */ }),
      formatDate: (date) => ({ date: '…', time: '…' }),   // optional
    };
  },
};
```

A photo entry needs:
- `id` (`album/name`), `slug`, `smallFile` and `file`;
- `CreateDate` (ISO), `date` and `time`;
- `Keywords`, `ImageDescription`, `latitude` and `longitude`;
- `ExifImageWidth` and `ExifImageHeight`.

`Make`, `Model`, `ISO`, `FNumber`, `ExposureTime`, `FocalLength` and `colors` are optional.

Edits are stored in the overrides file and must be spread over the entry by your build. A build should also skip entries where `hidden` is true.

## Data and privacy

- **Committed:** photo overrides, taxonomy and `studio.json`. Review names and edits even for excluded images. `photos.json` is committed too unless your `.gitignore` excludes it, which is right for sites that rebuild it at build time.
- **Never commit:** `face-index.json`, which holds 128-number face descriptors (biometric data), and the `localDir`.
- **Network use:** map tiles, and place search unless `geocoder` is null. The optional one-time downloads above, only when asked. Publishing and backup use the destinations you configure.

## Requirements

Use the Node version from the site’s `.node-version` and Git 2.40+ for publishing. Studio runs MobileNet and face analysis with TensorFlow.js and WebAssembly. Models are read from disk after download. CI exercises import, metadata, duplicate detection, object staging and local Git publication on macOS, Windows and Linux.

For HEIC and HEIF imports, Studio tries sharp, macOS sips, then ImageMagick with HEIC support. Keep the original and the converted JPEG together. Use JPEG or PNG if no decoder is installed.

## Package entry points

The npm package `@lusil/studio` exposes the `lusil-studio` and `lusil-studio-build` commands, plus `@lusil/studio/astro`, `@lusil/studio/config` and `@lusil/studio/pipeline`. The starter imports the integration from this package.
