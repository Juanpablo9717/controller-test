# Controller Test

Open-source controller tester that runs in the browser. It does a full **DualShock 4** checkup: stick drift, range and circularity, return to center, buttons, triggers, touchpad, gyro and accelerometer, rumble, lightbar, USB/Bluetooth link quality, battery, and authenticity signs. It is **read-only**, works offline, and needs no install or account.

**Live:** https://juanpablo9717.github.io/controller-test/ (Spanish: `/es/`)

## What you can do

- **Full test**: a guided run of about 4 minutes that ends in a report you can copy, print or compare.
- **One test**: open any test from the list, repeat it, or go back to what is missing.
- **Side by side**: watch several controllers side by side, each with its own lightbar color.
- **Technical details**: hardware version, firmware and an estimated main board (JDM) per controller, with what is read, what is estimated and what USB cannot tell (the charging board).
- **Confirmed by opening**: an illustrated guide to open the controller and tell its board, and a dated record of what was found (JDM, JDS, battery, replaced parts, notes) kept with that controller.
- **My controllers**: results are kept per controller. Open or delete one test, a controller, or everything. Everything lives in the browser (localStorage, keyed by MAC address), with no server: download a backup to keep it or move it to another browser.
- **Demo**: see every test run on a simulated controller, no hardware needed. Nothing is saved.

## Safety

The tool only diagnoses. It reads GET feature reports (firmware 0xA3, calibration 0x02/0x05, MAC 0x12, 0x81, 0x86) and sends only volatile output reports: rumble and lightbar (0x05 over USB, 0x11 over Bluetooth). `sendFeatureReport` is never called, so it can't write firmware, calibration, flash or pairing data. See [`src/js/hid.js`](src/js/hid.js).

## Compatibility

| Platform | Full test | Notes |
|---|---|---|
| Chrome / Edge / Opera on Windows, macOS, ChromeOS | Yes | Quit Steam and DS4Windows first; they grab the controller. |
| Chrome on Linux | Yes | Needs a udev rule. The app shows it when the controller can't be opened. |
| Safari, Firefox, Brave (WebHID blocked) | No | Offers a basic Gamepad API check (buttons, sticks, triggers, rumble). |
| Phones and tablets | No | Offers a share link and the basic check. |

Pairing over Bluetooth unlinks the DS4 from its PS4. To pair it back, connect it to the PS4 with a cable and press PS.

## Run locally

```bash
SITE_URL=http://localhost:8766/ node scripts/build.mjs   # writes dist/ (Node 18+, no dependencies)
python3 bin/server.py       # http://localhost:8766, also saves results to data/
```

`bin/controller-test` does both and opens Chrome. In local mode results are also written to `data/`: `controllers.json` (aliases), `history.jsonl` (every test) and `summary.md` (a shareable summary). On the hosted site they stay in the browser's localStorage.

## Structure

```
src/index.html        page template ({{i18n.key}} placeholders)
src/i18n/en.json      English (default); es.json Spanish. Same keys, build fails if one is missing.
src/js/app.js         boot, views, compatibility screens, basic mode
src/js/core.js        state, limits, step runner, connection, storage
src/js/steps.js       the tests: run in order, or opened one by one from the list
src/js/demo.js        simulated controller behind "See a demo"
src/js/inspect.js     record of an opened controller, the opening guide, and backup checking
src/js/report.js      grading, verdict, report, exports
src/js/hid.js         WebHID wrapper (read-only by construction)
src/js/devices/ds4.js DualShock 4 protocol: parsing, identity, output
src/js/multi.js       live view of several controllers
src/js/metrics.js     optional anonymous counter, client side
src/js/pad3d.js       3D controller: loads src/models/ds4.glb and splits it into parts (tree-shaken Three.js in src/vendor)
src/js/pad2d.js       SVG fallback when WebGL or the model is unavailable
scripts/build.mjs     builds every language x page, sitemap, manifest and the offline service worker
worker/               optional anonymous counter (Cloudflare Worker + D1)
```

Search landing pages (`drift`, `fake`, `ps4`) are entries of `SLUGS` in `scripts/build.mjs`; their text is `page.<name>.*` in `src/i18n`. The limits they quote come from `LIMITS`, so change both together.

To add a controller, add a module in `src/js/devices/` (filters, buttons, parse, identity, output), its `<device>.*` strings, and a landing page in `SLUGS`. Thresholds live in `LIMITS` in `src/js/core.js`.

## Anonymous metrics (optional)

`worker/` holds a Cloudflare Worker that stores **only daily aggregate counts**:

- visits, by country
- finished tests, by model, connection, result, coarse browser/OS and country

It stores no IPs, IDs, MACs or aliases, and uses no cookies. Visitors can opt out in the footer, and Do Not Track and Global Privacy Control are respected.

One-time setup:

```bash
cd worker && npx wrangler login && npx wrangler d1 execute controller-test-stats --remote --file=schema.sql && npx wrangler deploy
```

Then set the repository variable `STATS_URL` to the worker URL (Settings → Secrets and variables → Actions → Variables). The next deploy turns the counter on. For automatic worker deploys from CI, add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Deploy

Every push to `main` builds and publishes to GitHub Pages ([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). MIT license. Three.js is MIT; the Archivo font is OFL-1.1.

## Credits

3D model: [“Playstation 4 Controller”](https://sketchfab.com/3d-models/playstation-4-controller-df28aba297204ee788e4bc16a5b6bdb4) by LordFatherDan, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (`src/models/ds4.glb`; split into parts and re-shaded at load time).
