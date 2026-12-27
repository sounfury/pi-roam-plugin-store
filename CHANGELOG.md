# Changelog

## [0.2.0]

- Register a **Plugin Store** Home launcher tile (`HomeParts`) with a pixel-grid icon for the Pi owner.
- Restore per-source catalogs, README image resolutions and repository stars from a private disk cache. Refresh enabled sources every 12 hours by default and retain good data on empty or unusually small responses.
- Migrate existing source settings and expose a 1–168 hour refresh interval in Sources.
- Add owner-signed, same-origin README screenshots with bounded downloads, image signature checks and gradient fallback cards.
- Batch GitHub star lookups with local credentials, and automatically fall back to the public daily `data/stars.json` snapshot when no GitHub token is configured. Add name, version, installed-first and star sorting alongside catalog order.
- Search a precomputed index, defer filtering and render memoized cards in batches of 120. Persist search, filters, sort order, pagination and scroll position per screen across plugin-apply remounts.
- Combine native and catalog update signals in a global banner, status filter and source review sheet. Show sibling plugins, blocked releases, native targets and confirmed source removal. Refresh managed sparse checkouts and managed npm folders before Apply.
- Add direct verified `registry.npmjs.org` tarball fallback when Pi Roam has no bundled `npm`, and automatically prefer published npm tarballs for GitHub subfolders requiring `prepack`/build artifacts.
- Keep the owner-only app, Settings row, command palette entry, native plugin control and bilingual interface.

## [0.1.0]

- Initial release of the GUI Plugin Store for Pi Roam.
- Built-in Official & Author (`badlogic` / `earendil-works`) catalog with live GitHub discovery + offline fallback snapshot.
- Built-in Community Directory (`exomoon0/pi-roam-directory`) live fetcher.
- Built-in Pi Roam (`Earendil`) plugin browsing and toggling.
- Custom JSON catalog source management persisted in server storage.
- Native `pi.control.plugins` Look up → Preview → Install, Switch, Update, and Uninstall integration.
- English and Simplified Chinese (`zh-Hans`) translations.
