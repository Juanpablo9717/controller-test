# Contributing

Thanks for helping! Bug reports, controller data, translations and code are all welcome.

## Ground rules

- **Read-only by design.** The tool must never write to a controller: no `sendFeatureReport`, no flash/NVS/calibration/pairing writes. Only GET feature reports and volatile output reports (rumble, lightbar). PRs that add writes will be closed.
- **Offline first.** No CDNs or runtime network dependencies for core features. Vendor what you need under `src/vendor/`.
- **No dependencies.** The only build step is `node scripts/build.mjs` (plain Node 18+, no npm install). It renders the pages per language and fails if a translation key is missing.
- Code, identifiers and comments in English. UI text goes through the translation files, never hard-coded.

## Run it locally

```bash
SITE_URL=http://localhost:8766/ node scripts/build.mjs
python3 bin/server.py 8766
# open http://localhost:8766 (English) or /es/ (Spanish) in Chrome or Edge
```

WebHID needs `http://localhost` or HTTPS; opening the file directly will not work.

No controller at hand? "See a demo" on the home page runs every test on a simulated one (`src/js/demo.js`). Test with real hardware before changing anything in `src/js/devices/`.

## Ways to help

- **Report a controller result**: open an issue with the "Controller report" template (model, board, firmware, OS, browser). Never include MAC addresses.
- **Translations**: copy `src/i18n/en.json` to `src/i18n/<lang>.json`, translate the values, add the language to `LANGS` in `scripts/build.mjs` and open a PR.
- **New controllers** (DualSense, Xbox, Switch Pro): open an issue first to agree on the device module design.

## Pull requests

1. Fork the repo and create a branch from `main`.
2. Keep PRs focused; describe how you tested (OS, browser, controller, USB/Bluetooth).
3. Every merge to `main` deploys automatically to the public site.

By contributing you agree your work is released under the MIT License.
