// Server facet for `local.plugin-store`:
// - `StoreConfig`: persistent local store holding custom JSON catalog sources and per-source enable flags.
// - `StoreCatalog`: owner-only remote object (`admitOwner`) that serves the verified Official & Author catalog,
//   live Community Directory (`exomoon0/pi-roam-directory`), and any custom JSON sources.

import {
	arr,
	bool,
	contribute,
	defineFacet,
	type FacetHost,
	int,
	invalid,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	type Reference,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, callerKey, Http, type HttpResponse, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { CatalogCache, type CatalogOptions } from "./catalog-cache.ts";
import { type FetchLike, validateCatalogUrl } from "./catalog-fetch.ts";
import {
	CatalogEntry,
	CatalogSourceStatus,
	CustomSourceConfig,
	PreviewKey,
	RefreshHours,
	StoreCatalog,
} from "./contract.ts";
import { prepareNpmPackage } from "./npm-package.ts";
import { COMMUNITY_SOURCE_ID, OFFICIAL_SOURCE_ID } from "./official-catalog.ts";
import { pluginStorePlugin } from "./plugin.ts";
import { ImageCache } from "./preview-images.ts";
import { prepareGitHubSubfolder } from "./subfolder-clone.ts";

/** Persisted store configuration (survives server restarts and backups). */
const StoreConfigData = obj({
	customSources: arr(CustomSourceConfig),
	disabledIds: arr(str()),
	refreshHours: RefreshHours,
});
type StoreConfigData = Static<typeof StoreConfigData>;

const StoreConfigDoc = pluginStorePlugin.document("config-doc", {
	version: 2,
	schema: StoreConfigData,
	initial: (): StoreConfigData => ({ customSources: [], disabledIds: [], refreshHours: 12 }),
	migrate: (old) => ({ ...old, refreshHours: 12 }) as StoreConfigData,
	persist: true,
	checkpointWhen: () => true,
});

/** Local persistent store for custom catalog sources and source toggles. */
export const StoreConfig = pluginStorePlugin.local("config", {
	version: 2,
	params: {},
	members: {
		config: StoreConfigData,
		entries: arr(CatalogEntry),
		sources: arr(CatalogSourceStatus),
		refreshing: bool(),
		lastRefreshedAt: int({ min: 0 }),
		imageKeys: arr(PreviewKey),
		refresh: method(obj({ sourceId: opt(str()) }), obj({ ok: bool(), refreshed: int({ min: 0 }) })),
		setRefreshHours: method(obj({ hours: RefreshHours }), obj({ ok: bool() })),
		addCustom: method(obj({ id: str(), label: str(), url: str() }), CustomSourceConfig),
		removeCustom: method(obj({ id: str() }), obj({ removed: bool() })),
		setEnabled: method(obj({ id: str(), enabled: bool() }), obj({ ok: bool() })),
	},
});

const PREVIEW_ROUTE = pluginStorePlugin.route("preview");

export function servePluginStore(
	host: FacetHost<PiRoamPrincipal>,
	options: CatalogOptions | FetchLike = {},
	overrides: CatalogOptions = {},
): void {
	const settings = typeof options === "function" ? { fetchImpl: options, ...overrides } : options;
	let cache: CatalogCache | undefined;
	let signer: Reference<typeof SignIns> | undefined;
	const images = new ImageCache();
	host.serve(StoreConfig, (_params, self) => {
		const doc = self.document(StoreConfigDoc);
		const imageKeys = self.writable<PreviewKey[]>([]);
		const service = new CatalogCache(
			settings,
			(value) => runtime.set(value),
			(links) => imageKeys.set(links),
		);
		const runtime = self.writable(service.snapshot());
		self.onLive(async (ctx) => {
			cache = service;
			ctx.abortSignal?.addEventListener("abort", () => service.stop(), { once: true });
			await service.configure(doc.value);
			if (ctx.abortSignal?.aborted) return;
			service.start();
			await service.refresh(undefined, false);
		});
		return {
			entries: self.derive([runtime], ([state]) => state.entries),
			sources: self.derive([runtime], ([state]) => state.sources),
			refreshing: self.derive([runtime], ([state]) => state.refreshing),
			lastRefreshedAt: self.derive([runtime], ([state]) => state.lastRefreshedAt),
			imageKeys: self.derive([imageKeys], ([value]) => value),
			refresh: async ({ sourceId }) => ({ ok: true, refreshed: await service.refresh(sourceId) }),
			setRefreshHours: async ({ hours }, ctx) => {
				await doc.change((d) => {
					d.refreshHours = hours;
				}, ctx);
				await service.configure(doc.value);
				void service.refresh(undefined, false);
				return { ok: true };
			},
			config: self.derive([doc], ([value]) => value),
			addCustom: async ({ id, label, url }, ctx) => {
				const added: CustomSourceConfig = { id, label, url, enabled: true };
				await doc.change((draft) => {
					draft.customSources = [...draft.customSources, added];
				}, ctx);
				await service.configure(doc.value);
				await service.refresh(id);
				return added;
			},
			removeCustom: async ({ id }, ctx) => {
				let removed = false;
				await doc.change((draft) => {
					const next = draft.customSources.filter((s) => s.id !== id);
					removed = next.length !== draft.customSources.length;
					draft.customSources = next;
					draft.disabledIds = draft.disabledIds.filter((d) => d !== id);
				}, ctx);
				await service.configure(doc.value);
				return { removed };
			},
			setEnabled: async ({ id, enabled }, ctx) => {
				await doc.change((draft) => {
					const customIdx = draft.customSources.findIndex((s) => s.id === id);
					if (customIdx >= 0) {
						draft.customSources = draft.customSources.map((s) => (s.id === id ? { ...s, enabled } : s));
					} else if (enabled) {
						draft.disabledIds = draft.disabledIds.filter((d) => d !== id);
					} else if (!draft.disabledIds.includes(id)) {
						draft.disabledIds = [...draft.disabledIds, id];
					}
				}, ctx);
				await service.configure(doc.value);
				if (enabled) void service.refresh(id, false);
				return { ok: true };
			},
		};
	});

	// A separate hold keeps the schedule alive even with no store pages open. Sign-in is optional in test hosts.
	contribute(host, pluginStorePlugin.id("refresh"), (self) => {
		void self.get(StoreConfig, {});
	});
	contribute(host, pluginStorePlugin.id("images"), (self) => {
		signer = self.get(SignIns, {});
		self.contribute(Http, {
			routes: {
				[`GET ${PREVIEW_ROUTE}/:image`]: {
					handler: async (request, ctx): Promise<HttpResponse> => {
						const principal = ctx.principal as PiRoamPrincipal | undefined;
						if (
							principal?.kind !== "person" ||
							!(await ctx.get(OwnerAccess, { callerKey: callerKey(principal) })).owner.value
						)
							return { kind: "error", status: 403 };
						const url = cache?.images.get(request.params.image ?? "");
						const image = url && cache ? await images.get(url, cache.fetchImpl) : undefined;
						if (!image) return { kind: "error", status: 404 };
						return {
							kind: "bytes",
							mime: image.mime,
							size: image.bytes.length,
							inline: true,
							headers: { "cache-control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
							read: async (offset, length) => image.bytes.subarray(offset, offset + length),
						};
					},
				},
			},
		});
	});
	host.serve(
		StoreCatalog,
		(_params, _principal, _admitted, self) => {
			const configRef = self.get(StoreConfig, {});
			return {
				entries: configRef.entries,
				sources: configRef.sources,
				refreshing: configRef.refreshing,
				lastRefreshedAt: configRef.lastRefreshedAt,
				previews: configRef.imageKeys,
				signPreviews: async ({ keys }, ctx) => {
					const principal = ctx.principal;
					const signIn = principal?.kind === "person" ? principal.signIn : undefined;
					if (!signIn || !signer || signer.state.value.kind !== "live") return [];
					const results = [];
					for (const key of new Set(keys.slice(0, 120))) {
						if (!cache?.images.has(key)) continue;
						try {
							const { url } = await signer.urlToken(
								{ signIn, path: `${PREVIEW_ROUTE}/${key}`, lasts: "day" },
								ctx,
							);
							results.push({ key, url });
						} catch {
							/* The page keeps its fallback tile. */
						}
					}
					return results;
				},
				refreshHours: self.derive([configRef.config], ([value]) => value.refreshHours),
				setRefreshHours: (args, ctx) => configRef.setRefreshHours(args, ctx),
				refresh: (args, ctx) => configRef.refresh(args, ctx),
				addCustomSource: async ({ label, url }, ctx) => {
					const cleanLabel = label.trim();
					if (!cleanLabel) throw invalid("args", "Display name is required.");
					let normalizedUrl: string;
					try {
						normalizedUrl = validateCatalogUrl(url);
					} catch (err) {
						throw invalid("args", err instanceof Error ? err.message : String(err));
					}
					const cfg = configRef.config.value;
					if (cfg.customSources.some((s) => s.url === normalizedUrl)) {
						throw invalid("args", "A custom source with this URL is already configured.");
					}
					const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
					return configRef.addCustom({ id, label: cleanLabel, url: normalizedUrl }, ctx);
				},
				removeCustomSource: async ({ id }, ctx) => {
					if (id === OFFICIAL_SOURCE_ID || id === COMMUNITY_SOURCE_ID) {
						throw invalid("args", "Built-in sources cannot be removed; disable them instead.");
					}
					return configRef.removeCustom({ id }, ctx);
				},
				toggleSource: async ({ id, enabled }, ctx) => {
					return configRef.setEnabled({ id, enabled }, ctx);
				},
				prepareSubfolder: async ({ repoUrl }) => {
					try {
						return await prepareGitHubSubfolder(repoUrl, { fetchImpl: settings.fetchImpl });
					} catch (err) {
						throw invalid("args", err instanceof Error ? err.message : String(err));
					}
				},
				prepareNpmPackage: async ({ spec }) => {
					try {
						return await prepareNpmPackage(spec, { fetchImpl: settings.fetchImpl });
					} catch (err) {
						throw invalid("args", err instanceof Error ? err.message : String(err));
					}
				},
			};
		},
		{ admit: admitOwner },
	);
}

export default defineFacet((host) => {
	servePluginStore(host);
});
