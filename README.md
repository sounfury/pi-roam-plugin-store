# Plugin Store

English | [简体中文](README.zh-CN.md)

`local.plugin-store` is an owner-only Pi Roam app for browsing, searching, installing, updating, and managing Pi Roam plugins inside Pi Roam. Open **Plugin Store** directly from the **Home** tile, **Settings → This Pi → Plugin Store**, or **⌘K → Open Plugin Store**. The interface supports **English** and **Simplified Chinese (`zh-Hans`)**.

![Plugin Store catalog view](docs/screenshots/store-en.png)

## Screenshots

### Home launcher tile

![Plugin Store tile on Home](docs/screenshots/home-en.png)

### Plugin details & native install flow

![Plugin details sheet](docs/screenshots/details-en.png)

## Install

From a terminal on the Pi Roam host:

```bash
pi-roam plugin install git:github.com/sounfury/pi-roam-plugin-store
```

Or from the Pi Roam UI: **Plugins → Add plugin**, enter `git:github.com/sounfury/pi-roam-plugin-store`, choose **Look up**, and confirm **Install**.

Requires Pi Roam 1.11.0+ and built-in plugins `pi.control`, `pi.chrome`, and `pi.home`.

## Browse the catalog

- **Official & Author** combines a bundled snapshot with GitHub discovery for `badlogic` and `earendil-works`.
- **Community Directory** reads [exomoon0/pi-roam-directory](https://raw.githubusercontent.com/exomoon0/pi-roam-directory/main/data/plugins.json).
- **Built-in** shows the Earendil plugins reported by Pi Roam. The store also shows native updates missing from the enabled catalogs under **All**.
- **Sources** lets you add, enable, disable, refresh, and remove custom HTTP(S) JSON catalogs. A catalog can be an array or an object with a `plugins` array. Only add catalogs you trust; Pi Roam fetches them from the server.

```json
{
  "plugins": [
    {
      "id": "example.notes",
      "name": "Notes",
      "version": "1.2.0",
      "category": "Writing",
      "repo_url": "https://github.com/example/notes",
      "installSource": "git:github.com/example/notes",
      "stars": 42
    }
  ]
}
```

Search covers the name, ID, description, author, category, and repository URL. All filters and five sort orders (Catalog order, Name, Version, Installed first, GitHub Stars) run over the whole catalog before the grid renders in batches of 120 cards. Search, filters, sort order, pagination, and scroll position persist across plugin-apply remounts per screen (`sessionStorage`). Unknown star counts sort after zero; monorepo entries share the repository count.

## Install and review updates

**Install** opens Pi Roam's native `ControlPlugins.lookUp` preview. Edit the source if needed, inspect plugins and dependencies, and confirm installation. Closing the sheet cancels unused tickets.

- **GitHub subfolders**: the store prepares a sparse checkout under `~/.local/share/pi/plugin-store-clones` with Git and installs missing runtime dependencies with npm scripts disabled. If a subfolder declares a public npm package requiring `prepack`/build artifacts not checked into git, the store automatically downloads and verifies the published npm tarball instead.
- **Standalone Pi Roam builds without bundled `npm`**: when Pi Roam reports `npm isn't available to this Pi`, the store automatically downloads and SHA-512 verifies the package tarball directly from `registry.npmjs.org` into `~/.local/share/pi/plugin-store-npm` and installs it via Pi Roam's native `lookUp` / `install` RPCs.
- **Update review**: **View updates** is available even when current filters show no matches. The global banner counts distinct affected plugins across native checks and newer catalog versions. Review installed vs. catalog versions, compatible native targets, blocked releases, and sibling plugins before acting. For store-managed sparse checkouts and npm folders, updating refreshes the local folder and triggers Pi Roam's **Apply**. All lifecycle operations use native `pi.control.plugins` RPCs (including `switch` and `removeSource`).

## Refresh, privacy, stars and previews

**Sources** sets a refresh interval of 1–168 whole hours (default 12). The server restores each source from disk and checks expired enabled catalogs every 30 minutes, including when the app is closed. Empty responses or drops of more than half from at least 50 entries retain the last good copy and display a warning. Source settings live in `StoreConfig` and survive clearing the cache.

The server writes `catalog-cache.json` under `$XDG_CACHE_HOME/pi/local-plugin-store` or `~/.cache/pi/local-plugin-store` with private file permissions (`0600`) and atomic replacement. An unavailable disk cache leaves the in-memory store usable.

- **GitHub Stars**: inline `stars` / `stargazers_count` fields are used when present. Otherwise, if `GITHUB_TOKEN`, `GH_TOKEN`, or `gh auth token` is available on the Pi host, the server batches GraphQL queries (50 repos per request) with credentials kept strictly on the server. When no local GitHub token is configured, the store automatically falls back to the public daily snapshot at `data/stars.json` (updated via GitHub Actions with zero personal credentials) so new users still get star counts and star sorting out of the box.
- **README previews**: six background workers resolve README screenshots from `raw.githubusercontent.com` (no GitHub login required). Positive results cache for 30 days, negative results for 3 days, and transient failures for 1 hour. Only approved HTTPS GitHub hosts are fetched; every redirect hop and the final URL are checked. The owner-signed same-origin proxy enforces a 4 MiB limit, validates PNG/JPEG/GIF/WebP/AVIF magic bytes, rejects SVG, and caches bytes in a bounded in-memory LRU. Cards fall back to a deterministic gradient and initial when no image is available. The README image selection code adapts `ndk.marketplace` under the MIT terms in `LICENSE.preview-images`.

## Development

Use Node 26.15.1 or later and Pi Roam on `PATH`. Run:

```bash
npm run format
npm run check
npm test
npm run test:page
```

The server accepts `servePluginStore(host, { fetchImpl, cachePath, backgroundPreviews, backgroundStars, getToken, starsSnapshotUrl })`. Pass `cachePath: null` to disable disk I/O or use a temporary path. Tests use fixtures and isolated storage.

## License

MIT (see `LICENSE`; README preview selection adapted from `ndk.marketplace` under `LICENSE.preview-images`).
