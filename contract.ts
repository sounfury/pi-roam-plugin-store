// Data contract for the Plugin Store (`local.plugin-store`): the standalone app token, catalog entry schemas,
// source status schemas, and the owner-only `StoreCatalog` remote object served on the Pi server.

import { arr, bool, int, lit, method, obj, opt, Server, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { pluginStorePlugin } from "./plugin.ts";

/** The Plugin Store app (`local.plugin-store.app`). */
export const StoreApp = pluginStorePlugin.app("app");

/** Kind of a catalog source in the store. */
export const CatalogSourceKind = union([lit("official"), lit("community"), lit("custom")]);
export type CatalogSourceKind = Static<typeof CatalogSourceKind>;

/** How straightforwardly an entry can be looked up directly through `pi.control.plugins`. */
export const InstallMode = union([lit("direct"), lit("subfolder"), lit("manual")]);
export type InstallMode = Static<typeof InstallMode>;

/** One plugin entry shown in the Plugin Store catalog. */
export const CatalogEntry = obj({
	id: str(),
	name: str(),
	sourceId: str(),
	sourceKind: CatalogSourceKind,
	category: str(),
	description: str(),
	repoUrl: str(),
	demoUrl: str(),
	/** Value passed to `ControlPlugins.lookUp({ source })`, e.g. `git:github.com/owner/repo` or `npm:pkg`. */
	installSource: str(),
	/** Original install command from the directory or generated default. */
	installCmd: str(),
	installMode: InstallMode,
	authorName: str(),
	authorUrl: str(),
	version: str(),
	stars: opt(int({ min: 0 })),
	notes: str(),
	requires: arr(str()),
});
export type CatalogEntry = Static<typeof CatalogEntry>;

export const RefreshHours = int({ min: 1, max: 168 });
export const PreviewKey = obj({ repoUrl: str(), key: str() });
export type PreviewKey = Static<typeof PreviewKey>;

/** Fetch status of a single catalog source. */
export const SourceFetchStatus = union([lit("idle"), lit("loading"), lit("ready"), lit("error")]);
export type SourceFetchStatus = Static<typeof SourceFetchStatus>;

/** One configured catalog source with its live fetch status. */
export const CatalogSourceStatus = obj({
	id: str(),
	label: str(),
	kind: CatalogSourceKind,
	url: str(),
	enabled: bool(),
	count: int({ min: 0 }),
	fetchedAt: int({ min: 0 }),
	status: SourceFetchStatus,
	error: str(),
});
export type CatalogSourceStatus = Static<typeof CatalogSourceStatus>;

/** A user-added custom JSON catalog source persisted in the server store. */
export const CustomSourceConfig = obj({
	id: str(),
	label: str(),
	url: str(),
	enabled: bool(),
});
export type CustomSourceConfig = Static<typeof CustomSourceConfig>;

/**
 * The owner's live Plugin Store catalog on the server (`local.plugin-store.catalog`): serves the verified Official &
 * Author catalog, live Community Directory (`exomoon0/pi-roam-directory`), and any custom JSON catalogs the owner
 * adds. Admitted to the Pi owner only (`admitOwner`).
 */
export const StoreCatalog = pluginStorePlugin.remote("catalog", {
	version: 4,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		entries: arr(CatalogEntry),
		previews: arr(PreviewKey),
		refreshHours: RefreshHours,
		sources: arr(CatalogSourceStatus),
		refreshing: bool(),
		lastRefreshedAt: int({ min: 0 }),
	},
	methods: {
		signPreviews: method(obj({ keys: arr(str({ max: 64 })) }), arr(obj({ key: str(), url: str() }))),
		setRefreshHours: method(obj({ hours: RefreshHours }), obj({ ok: bool() })),
		/** Refreshes one enabled source (`sourceId`) or all enabled sources when omitted. */
		refresh: method(obj({ sourceId: opt(str()) }), obj({ ok: bool(), refreshed: int({ min: 0 }) })),
		/** Adds a custom JSON catalog URL, persists it, and fetches its entries. */
		addCustomSource: method(obj({ label: str(), url: str() }), CustomSourceConfig),
		/** Removes a custom JSON catalog source and drops its entries. */
		removeCustomSource: method(obj({ id: str() }), obj({ removed: bool() })),
		/** Enables or disables any catalog source (built-in or custom). */
		toggleSource: method(obj({ id: str(), enabled: bool() }), obj({ ok: bool() })),
		/** Sparse-clones a GitHub `/tree/<branch>/<subpath>` plugin locally (or fetches its published npm tarball if pre-built). */
		prepareSubfolder: method(
			obj({ repoUrl: str() }),
			obj({
				localPath: str(),
				repo: str(),
				branch: str(),
				subpath: str(),
				installedDeps: bool(),
				npmPackage: opt(str()),
				npmVersion: opt(str()),
			}),
		),
		/** Downloads and extracts an `npm:<pkg>[@<spec>]` tarball locally when Pi Roam has no bundled npm. */
		prepareNpmPackage: method(
			obj({ spec: str() }),
			obj({ localPath: str(), name: str(), version: str(), installedDeps: bool() }),
		),
	},
});
