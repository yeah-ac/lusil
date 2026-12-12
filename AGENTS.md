# Lusil development

Lusil is the product. The starter exists only to start a gallery.

- Implement shared features and fixes once in the distributed package under `packages/studio/`. Use the Astro integration for shared behaviour on gallery pages, including development controls. Preserve each photographer’s configuration and custom layout.
- Existing galleries must be able to receive improvements by updating `@lusil/studio`. A change that requires copying starter files, replacing a layout or recreating a gallery has missed that goal. If a migration is unavoidable, explain why and agree on a plan before introducing a breaking change.
- Reserve `starter/`, `lusil-starter` and `create-lusil` for scaffolding, initial defaults and user-owned files. Keep scaffolding minimal. Do not duplicate package functionality in templates.
- Before calling a product change complete, test the packed npm archive against an existing gallery with unchanged source and configuration. Verify the requested behaviour and add a regression check. For development-only features, verify they stay out of production builds.
- Test locally before release. Batch related improvements and keep publishing separate from implementation. When preparing a release, verify the version and contents of the actual archives.
