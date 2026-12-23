# Contributing to Lusil

Submit changes to this repository, including changes to the template under `starter/`. Describe the photographer’s problem and include a regression test where possible. Use synthetic photos and remove personal information from screenshots and logs.

Use Node 24. Run `npm run bootstrap`, stage the intended starter files so the CLI can read them, then run `npm run verify`. Run the sample and Studio checks in a disposable checkout. For layout changes, check keyboard access and small screens.

The photo editor has browser tests in `tests/browser`. Run `npm run browsers` once to download the test browsers, then `npm run test:browser` after changing the editor. They run in Chromium, Firefox and WebKit, each on a temporary copy of a small gallery and a free port. Add `-- --project=firefox` for one browser or `-- -g "Match all"` for one test. To test an unpacked Studio archive instead, install its dependencies and set `LUSIL_STUDIO` to its folder. Playwright belongs to that folder alone. Never add it to Studio or the starter: `npm run verify` checks.

See [RELEASE.md](RELEASE.md) for template synchronisation.
