# Changes from upstream

Maintained by Muhammad Asim Saleem. Based on
[Maigret by Soxoj](https://github.com/soxoj/maigret) 0.6.8, commit `ea04ca2`
(2026-12-31), under the MIT License. The MIT License requires the original
copyright notice in `LICENSE` to stay.

## Privacy

- **Database update check is opt-in.** It ran daily at startup. Use
  `--force-update` or `--autoupdate`, or set `no_autoupdate` to `false` in `settings.json`.
  Updates still come from upstream; change `db_update_meta_url` to use your own.
- **Exit IP lookup is opt-in.** `--debug` called icanhazip.com on every run. Set
  `MAIGRET_DEBUG_IP=1` to get it back.
- **Web UI and reports load no CDN assets.** Bootstrap and vis-network are
  bundled, and the placeholder photo is embedded instead of fetched from Imgur.
- **Web UI sends `Referrer-Policy` and `Content-Security-Policy` headers.**
- **`sites.md` has no Google favicon images** (it had 32,773).

Still contacted, by design: the sites being searched, the profile photos shown
in reports, and the OpenAI-compatible API when `--ai` is used.

## Removed

- Sponsor adverts, referral links, donation banner and tracking badges.
- Links that sent this copy's bug reports to upstream.

## Packaging

- `Installer.bat` and the READMEs install this copy, not upstream's PyPI package.
- `.gitignore` no longer hides `settings.json`, `ai_prompt.txt` and
  `example.ipynb`, which the project needs.

## Added

- `POST /api/scan` takes `sites` (repeatable) to check only the named sites.
- Background scans: `POST /api/scan` with `background=1`, then poll
  `GET /api/scan/<id>/events?after=N`. They run without an open connection, at
  most three at a time, and finished ones survive a restart.
- The live scan's `done` event lists the report files, for the BrandFox
  `/username-search` page.
