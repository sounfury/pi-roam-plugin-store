// Main Plugin Store GUI application (`StoreAppView`), Settings entry row (`StoreSettingRow`),
// and `⌘K` command (`OpenPluginStore` / `StoreCommandHold`).

import { Button, ButtonLink, Stack, Text } from "@earendil-works/elanor-react";
import type { Context, PluginName, SwitchRequest } from "@earendil-works/pi-roam/v1";
import {
	ControlPlugins,
	type PluginEntry,
	type SourceRow,
	type SwitchedAnswer,
} from "@earendil-works/pi-roam/v1/control";
import {
	type AppProps,
	CheckIcon,
	CheckRow,
	CloseIcon,
	type Command,
	ConfirmSheet,
	DownloadIcon,
	ErrorLine,
	homePath,
	NotAvailable,
	navigate,
	OpenInNewIcon,
	type PlainAccess,
	RefreshIcon,
	RowList,
	SearchIcon,
	SettingsIcon,
	ShapesIcon,
	SheetFrame,
	useAction,
	useCommand,
	useHeld,
	useLinkHref,
	useLinks,
	useMe,
	useMessages,
	useScreenId,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { PluginsApp } from "@earendil-works/pi-roam/v1/web/chrome";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
	groupUpdates,
	RENDER_PAGE_SIZE,
	type SortOrder,
	type StoreItem,
	searchIndex,
	sortItems,
} from "./catalog-view.ts";
import { type CatalogEntry, StoreApp, StoreCatalog } from "./contract.ts";
import { InstallSheet } from "./install-sheet.tsx";
import { messages } from "./messages.ts";
import { pluginStorePlugin } from "./plugin.ts";
import { SourcesSheet } from "./sources-sheet.tsx";
import styles from "./store-app.module.css";
import { changeNotice, UpdateReviewSheet } from "./update-review.tsx";
import {
	findScrollContainer,
	loadStoreViewState,
	type SourceTab,
	type StatusFilter,
	saveStoreViewState,
} from "./view-state.ts";

/** Address of the Plugin Store app. */
export const STORE_PAGE = homePath([], StoreApp);

/** Address of Pi Roam's native Plugins management page. */
const NATIVE_PLUGINS_PAGE = homePath([], PluginsApp);

/** Command palette (`⌘K`) entry to jump straight into the Plugin Store. */
export const OpenPluginStore: Command = {
	id: pluginStorePlugin.id("open-store"),
	title: messages.message("openStore"),
	icon: DownloadIcon,
};

const CATALOG_READ = ["entries", "sources", "refreshing", "refreshHours", "previews"] as const;
const CONTROL_READ = ["plugins", "sources"] as const;
const SETTINGS_CONTROL_READ = ["plugins"] as const;

/** Whether the signed-in principal is the Pi owner. */
function useOwner(): boolean {
	const me = useMe();
	return me?.kind === "person" && me.owner;
}

/** Plugin Store's icon on Home's tile: a 2×2 grid of modular plugin blocks in the logo's colours. */
const STORE_GLYPH: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 0, "coral"],
		[0, 1, "coral"],
		[1, 0, "coral"],
		[1, 1, "coral"],
		[0, 3, "yellow"],
		[0, 4, "yellow"],
		[1, 3, "yellow"],
		[1, 4, "yellow"],
		[3, 0, "blue"],
		[3, 1, "blue"],
		[4, 0, "blue"],
		[4, 1, "blue"],
		[3, 3, "cyan"],
		[3, 4, "cyan"],
		[4, 3, "cyan"],
		[4, 4, "cyan"],
	],
};

/** Home tile after Coding (`HomeParts`): opens the Plugin Store for the Pi owner. */
export function StoreHomeTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const owner = useOwner();
	const title = t("appTitle");
	useLayoutEffect(() => {
		onTile(owner ? { title, glyph: STORE_GLYPH, path: STORE_PAGE } : null);
	}, [onTile, owner, title]);
	return null;
}

/** Page hold binding the `⌘K` command for owners. */
export function StoreCommandHold() {
	const owner = useOwner();
	useCommand(OpenPluginStore, owner ? () => navigate(STORE_PAGE) : undefined);
	return null;
}

/** Row in Settings → This Pi linking to the Plugin Store. */
export function StoreSettingRow() {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	const owner = useOwner();
	const control = useHeld(ControlPlugins, owner ? {} : undefined, SETTINGS_CONTROL_READ);
	const count = control.kind === "ready" ? control.held.data.plugins.rows.length : undefined;
	return (
		<ValueRow
			data={{ "data-plugin-store-row": "" }}
			Icon={DownloadIcon}
			href={href(STORE_PAGE)}
			label={t("appTitle")}
			value={count !== undefined ? t("settingsValue", count) : undefined}
		/>
	);
}

const DEFAULTS = { kind: "default" } as const;

/** Standalone Plugin Store app view (`appView`). */
export function StoreAppView({ focus }: AppProps) {
	const links = useLinks();
	const me = useMe();
	useLayoutEffect(() => {
		if (focus !== null) links.replace(focus, DEFAULTS);
	}, [focus, links]);
	if (focus !== null) return null;
	if (me?.kind === "person" && !me.owner) return <NotAvailable />;
	return <StoreShell />;
}

function StoreShell() {
	const { t } = useMessages(messages);
	const owner = useOwner();
	const catalogHold = useHeld(StoreCatalog, owner ? {} : undefined, CATALOG_READ);
	const controlHold = useHeld(ControlPlugins, owner ? {} : undefined, CONTROL_READ);
	const lastReady = useRef<
		| {
				readonly catalogHeld: Extract<
					ReturnType<typeof useHeld<typeof StoreCatalog, typeof CATALOG_READ>>,
					{ kind: "ready" }
				>["held"];
				readonly controlHeld: Extract<
					ReturnType<typeof useHeld<typeof ControlPlugins, typeof CONTROL_READ>>,
					{ kind: "ready" }
				>["held"];
		  }
		| undefined
	>(undefined);

	if (catalogHold.kind === "ready" && controlHold.kind === "ready") {
		lastReady.current = { catalogHeld: catalogHold.held, controlHeld: controlHold.held };
	}

	if (catalogHold.kind === "failed") return <ErrorLine text={catalogHold.error} />;
	if (controlHold.kind === "failed") return <ErrorLine text={controlHold.error} />;
	const ready =
		catalogHold.kind === "ready" && controlHold.kind === "ready"
			? { catalogHeld: catalogHold.held, controlHeld: controlHold.held }
			: lastReady.current;
	if (!ready) {
		return (
			<div className={styles.app}>
				<div className={styles.emptyState}>
					<Text>{t("loadingCatalog")}</Text>
				</div>
			</div>
		);
	}

	return <StoreContent catalogHeld={ready.catalogHeld} controlHeld={ready.controlHeld} />;
}

function StoreContent({
	catalogHeld,
	controlHeld,
}: {
	readonly catalogHeld: Extract<
		ReturnType<typeof useHeld<typeof StoreCatalog, typeof CATALOG_READ>>,
		{ kind: "ready" }
	>["held"];
	readonly controlHeld: Extract<
		ReturnType<typeof useHeld<typeof ControlPlugins, typeof CONTROL_READ>>,
		{ kind: "ready" }
	>["held"];
}) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	const screenId = useScreenId();
	const screenIdRef = useRef(screenId);
	screenIdRef.current = screenId;

	const [initialView] = useState(() => loadStoreViewState(screenId));
	const [search, setSearch] = useState(initialView.search);
	const deferredSearch = useDeferredValue(search);
	const [sort, setSort] = useState<SortOrder>(initialView.sort);
	const [review, setReview] = useState<string | undefined>();
	const [sourceTab, setSourceTab] = useState<SourceTab>(initialView.sourceTab);
	const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialView.statusFilter);
	const [category, setCategory] = useState(initialView.category);

	const appRef = useRef<HTMLDivElement | null>(null);
	const savedScrollRef = useRef(initialView.scrollTop);
	const pendingRestoreRef = useRef<number | null>(initialView.scrollTop > 0 ? initialView.scrollTop : null);
	const restoringScrollRef = useRef(false);

	const [installingEntry, setInstallingEntry] = useState<CatalogEntry | undefined>(undefined);
	const [selectedItem, setDetailItem] = useState<StoreItem | undefined>(undefined);
	const [sourcesOpen, setSourcesOpen] = useState(false);
	const [removingSource, setRemovingSource] = useState<SourceRow | undefined>(undefined);
	const [switchConfirm, setSwitchConfirm] = useState<
		{ readonly request: SwitchRequest; readonly also: readonly PluginName[] } | undefined
	>(undefined);
	const sheetOpenRef = useRef(false);
	sheetOpenRef.current =
		review !== undefined ||
		installingEntry !== undefined ||
		selectedItem !== undefined ||
		sourcesOpen ||
		removingSource !== undefined ||
		switchConfirm !== undefined;
	const [busyPluginId, setBusyPluginId] = useState<string | undefined>(undefined);
	const [actionBannerError, setActionBannerError] = useState<string | undefined>(undefined);

	const refreshAction = useAction(catalogHeld);
	const moreAction = useAction(controlHeld);
	const controlAction = useAction(controlHeld);

	const { entries, sources: catalogSources, refreshing, previews, refreshHours } = catalogHeld.data;
	const { plugins: installedList, sources: installedSources } = controlHeld.data;

	// Load remaining pages of `ControlPlugins.plugins` automatically so installed detection is complete.
	useEffect(() => {
		if (installedList.moreAfter && !moreAction.pending) {
			void moreAction.run((ctx) => controlHeld.plain.more(ctx));
		}
	}, [installedList.moreAfter, moreAction, controlHeld]);

	// Index installed plugins by declared manifest name (and fallback plugin path).
	const installedByName = useMemo(() => {
		const map = new Map<string, PluginEntry>();
		for (const row of installedList.rows) {
			const name = row.manifest?.name;
			if (name) {
				// Prefer non-shadowed rows if duplicate names exist.
				const existing = map.get(name);
				if (!existing || existing.state.kind === "shadowed") {
					map.set(name, row);
				}
			}
		}
		return map;
	}, [installedList.rows]);

	const summary = useMemo(
		() => groupUpdates(installedSources.rows, installedByName, entries),
		[installedSources.rows, installedByName, entries],
	);
	const previewByRepo = useMemo(() => new Map(previews.map((p) => [p.repoUrl, p.key])), [previews]);
	const sourceLabelById = useMemo(() => {
		const map = new Map<string, string>();
		for (const s of catalogSources) map.set(s.id, s.label);
		return map;
	}, [catalogSources]);

	// Combine catalog entries (official, community, custom) + Pi Roam built-in Earendil plugins.
	const allItems = useMemo((): StoreItem[] => {
		const items: StoreItem[] = [];
		// Deduplicate official entries that also appear in community directory when showing "All" vs specific tabs:
		// Keep each source's entry keyed by sourceId + id so switching to "Official" or "Community" always shows its full list,
		// and when tab === "all", prefer official over community duplicates for the same plugin ID.
		for (const e of entries) {
			const installedRow = installedByName.get(e.id);
			const installedSource = summary.byPlugin.get(e.id);
			items.push({
				...e,
				key: `${e.sourceId}:${e.id}:${e.repoUrl}`,
				originKind: e.sourceKind,
				sourceLabel: sourceLabelById.get(e.sourceId) ?? e.sourceId,
				catalogEntry: e,
				installedRow,
				installedSource,
				hasUpdate: summary.updated.has(e.id),
				searchText: searchIndex(e),
			});
		}
		// Include native updates absent from every enabled catalog in All.
		const listed = new Set(entries.map((e) => e.id));
		for (const row of installedList.rows) {
			const manifest = row.manifest;
			if (!manifest) continue;
			const builtin = row.origin === "earendil";
			if (!builtin && (!summary.updated.has(manifest.name) || listed.has(manifest.name))) continue;
			const installedSource = builtin ? undefined : summary.byPlugin.get(manifest.name);
			const label = builtin ? t("sourceBuiltin") : t("external");
			const fields = {
				id: manifest.name,
				name: manifest.title,
				category: label,
				description: manifest.description,
				authorName: builtin ? "Earendil Inc." : "",
				repoUrl: builtin ? "https://github.com/earendil-works/pi" : "",
			};
			items.push({
				...fields,
				key: `local:${row.root}:${row.plugin}`,
				originKind: builtin ? "builtin" : "external",
				sourceId: installedSource?.source ?? "builtin-earendil",
				sourceLabel: installedSource?.label ?? label,
				demoUrl: "",
				installSource: "",
				installCmd: "",
				installMode: "direct",
				authorUrl: builtin ? "https://github.com/earendil-works" : "",
				version: manifest.version,
				notes: "",
				requires: [],
				installedRow: row,
				installedSource,
				hasUpdate: !builtin,
				searchText: searchIndex(fields),
			});
		}
		return items;
	}, [entries, installedByName, summary, sourceLabelById, installedList.rows, t]);

	const detailItem = selectedItem && allItems.find((item) => item.key === selectedItem.key);
	// Count items per source tab
	const tabCounts = useMemo(() => {
		const officialIds = new Set<string>();
		let official = 0;
		let community = 0;
		let builtin = 0;
		let custom = 0;
		let uniqueAll = 0;
		for (const item of allItems) {
			if (item.originKind === "official") {
				official++;
				officialIds.add(item.id);
				uniqueAll++;
			} else if (item.originKind === "builtin") {
				builtin++;
				uniqueAll++;
			} else if (item.originKind === "external") {
				uniqueAll++;
			} else if (item.originKind === "custom") {
				custom++;
				uniqueAll++;
			}
		}
		for (const item of allItems) {
			if (item.originKind === "community") {
				community++;
				if (!officialIds.has(item.id)) uniqueAll++;
			}
		}
		return { all: uniqueAll, official, community, builtin, custom };
	}, [allItems]);

	// Filter by source tab (deduplicating official vs community only in "all" tab)
	const tabItems = useMemo(() => {
		if (sourceTab === "all") {
			const officialIds = new Set(allItems.filter((i) => i.originKind === "official").map((i) => i.id));
			return allItems.filter((i) => !(i.originKind === "community" && officialIds.has(i.id)));
		}
		return allItems.filter((i) => i.originKind === sourceTab);
	}, [allItems, sourceTab]);

	// Categories available in the current source tab
	const categories = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of tabItems) {
			counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
		}
		return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
	}, [tabItems]);

	// Reset category if switching tabs invalidates current selection (only once items are populated).
	useEffect(() => {
		if (category !== "all" && tabItems.length > 0 && !categories.some(([c]) => c === category)) {
			setCategory("all");
		}
	}, [category, categories, tabItems.length]);

	const filtered = useMemo(() => {
		const q = deferredSearch.trim().toLowerCase();
		return sortItems(
			tabItems.filter((item) => {
				if (category !== "all" && item.category !== category) return false;
				if (statusFilter === "installed" && !item.installedRow) return false;
				if (statusFilter === "available" && item.installedRow) return false;
				if (statusFilter === "updates" && !item.hasUpdate) return false;
				return !q || item.searchText.includes(q);
			}),
			sort,
		);
	}, [tabItems, category, statusFilter, deferredSearch, sort]);
	const filterKey = JSON.stringify([deferredSearch, category, sourceTab, statusFilter, sort]);
	const [page, setPage] = useState(() => ({ key: filterKey, count: initialView.pageCount }));
	if (page.key !== filterKey) setPage({ key: filterKey, count: RENDER_PAGE_SIZE });
	const visible = useMemo(() => filtered.slice(0, page.count), [filtered, page.count]);

	const viewStateRef = useRef({ search, sort, sourceTab, statusFilter, category, pageCount: page.count });
	viewStateRef.current = { search, sort, sourceTab, statusFilter, category, pageCount: page.count };
	const filteredCountRef = useRef(filtered.length);
	filteredCountRef.current = filtered.length;

	const flushViewState = useCallback(() => {
		const scroller = findScrollContainer(appRef.current);
		if (
			scroller &&
			appRef.current?.isConnected &&
			!sheetOpenRef.current &&
			pendingRestoreRef.current === null &&
			!restoringScrollRef.current
		) {
			const top = Math.max(0, Math.round(scroller.scrollTop));
			const hasScrollableContent = scroller.scrollHeight > scroller.clientHeight + 1;
			if (top > 0 || hasScrollableContent || filteredCountRef.current === 0) {
				savedScrollRef.current = top;
			}
		}
		saveStoreViewState(screenIdRef.current, {
			...viewStateRef.current,
			scrollTop: pendingRestoreRef.current ?? savedScrollRef.current,
		});
	}, []);

	// Persist filter/search/sort/pagination changes to sessionStorage immediately.
	useEffect(() => {
		saveStoreViewState(screenId, {
			search,
			sort,
			sourceTab,
			statusFilter,
			category,
			pageCount: page.count,
			scrollTop: pendingRestoreRef.current ?? savedScrollRef.current,
		});
	}, [screenId, search, sort, sourceTab, statusFilter, category, page.count]);

	// Track scroll position on the active scroll container and flush right before unmount (e.g. web reload).
	useLayoutEffect(() => {
		const scroller = findScrollContainer(appRef.current);
		if (!scroller) return () => flushViewState();
		let raf = 0;
		const onScroll = () => {
			if (
				sheetOpenRef.current ||
				restoringScrollRef.current ||
				pendingRestoreRef.current !== null ||
				!appRef.current?.isConnected
			) {
				return;
			}
			const top = Math.max(0, Math.round(scroller.scrollTop));
			if (top === 0 && scroller.scrollHeight <= scroller.clientHeight + 1 && filteredCountRef.current > 0) return;
			savedScrollRef.current = top;
			if (raf) return;
			raf = requestAnimationFrame(() => {
				raf = 0;
				saveStoreViewState(screenIdRef.current, {
					...viewStateRef.current,
					scrollTop: savedScrollRef.current,
				});
			});
		};
		scroller.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			if (raf) cancelAnimationFrame(raf);
			scroller.removeEventListener("scroll", onScroll);
			flushViewState();
		};
	}, [flushViewState]);

	// Restore persisted scroll position after reload/remount once cards are rendered.
	useLayoutEffect(() => {
		const target = pendingRestoreRef.current;
		if (target === null || filtered.length === 0) return;
		const scroller = findScrollContainer(appRef.current);
		if (!scroller) return;

		restoringScrollRef.current = true;
		let stopped = false;
		let stableFrames = 0;
		let raf = 0;
		const deadline = Date.now() + 800;

		const stop = () => {
			if (stopped) return;
			stopped = true;
			restoringScrollRef.current = false;
			pendingRestoreRef.current = null;
			if (raf) cancelAnimationFrame(raf);
			observer?.disconnect();
			scroller.removeEventListener("wheel", stop);
			scroller.removeEventListener("touchstart", stop);
			scroller.removeEventListener("pointerdown", stop);
			window.removeEventListener("keydown", stop);
		};

		const apply = () => {
			if (stopped) return;
			scroller.scrollTop = target;
			const reached = Math.abs(scroller.scrollTop - target) <= 2;
			if (reached) {
				stableFrames++;
				if (stableFrames >= 5) {
					savedScrollRef.current = Math.max(0, Math.round(scroller.scrollTop));
					stop();
					return;
				}
			} else {
				stableFrames = 0;
			}
			if (Date.now() >= deadline) {
				savedScrollRef.current = Math.max(0, Math.round(scroller.scrollTop));
				stop();
				return;
			}
			raf = requestAnimationFrame(apply);
		};

		const observer =
			typeof ResizeObserver !== "undefined" && appRef.current
				? new ResizeObserver(() => {
						if (!stopped) scroller.scrollTop = target;
					})
				: undefined;
		if (observer && appRef.current) observer.observe(appRef.current);

		scroller.addEventListener("wheel", stop, { passive: true });
		scroller.addEventListener("touchstart", stop, { passive: true });
		scroller.addEventListener("pointerdown", stop, { passive: true });
		window.addEventListener("keydown", stop, { passive: true });
		apply();

		return () => {
			if (!stopped) {
				stopped = true;
				restoringScrollRef.current = false;
				if (raf) cancelAnimationFrame(raf);
				observer?.disconnect();
				scroller.removeEventListener("wheel", stop);
				scroller.removeEventListener("touchstart", stop);
				scroller.removeEventListener("pointerdown", stop);
				window.removeEventListener("keydown", stop);
			}
		};
	}, [filtered.length]);

	const previewUrls = usePreviewUrls(catalogHeld.plain, visible, previewByRepo);
	const handleSwitchAnswer = useCallback((request: SwitchRequest, answer: SwitchedAnswer) => {
		if (answer.kind === "delivered") {
			setActionBannerError(undefined);
			return;
		}
		if (answer.kind === "owed") {
			setActionBannerError(answer.why);
			return;
		}
		const [only, ...rest] = answer.refusals;
		if (only?.kind === "also" && rest.length === 0) {
			setSwitchConfirm({ request, also: request.on ? only.on : only.off });
			return;
		}
		setActionBannerError(answer.refusals.map((r) => r.kind).join(", "));
	}, []);
	const handleSwitchPlugin = useCallback(
		(pluginName: string, nextOn: boolean) => {
			flushViewState();
			setActionBannerError(undefined);
			setBusyPluginId(pluginName);
			const request: SwitchRequest = { plugins: [pluginName], on: nextOn };
			void controlAction
				.run(async (ctx: Context) => {
					const answer = await controlHeld.plain.switch(request, ctx);
					handleSwitchAnswer(request, answer);
				})
				.finally(() => setBusyPluginId(undefined));
		},
		[controlAction, controlHeld.plain, flushViewState, handleSwitchAnswer],
	);
	const openDetails = useCallback(
		(item: StoreItem) => {
			flushViewState();
			setDetailItem(item);
		},
		[flushViewState],
	);
	const openInstall = useCallback(
		(entry: CatalogEntry) => {
			flushViewState();
			setInstallingEntry(entry);
		},
		[flushViewState],
	);
	const openRemove = useCallback(
		(source: SourceRow) => {
			flushViewState();
			setRemovingSource(source);
		},
		[flushViewState],
	);
	const openReview = useCallback(
		(source: string) => {
			flushViewState();
			setReview(source);
		},
		[flushViewState],
	);
	const grid = useMemo(
		() => (
			<div className={styles.grid}>
				{visible.map((item) => (
					<PluginCard
						key={item.key}
						item={item}
						busy={busyPluginId === item.id}
						preview={previewUrls.get(previewByRepo.get(item.repoUrl) ?? "")}
						onDetails={openDetails}
						onInstall={openInstall}
						onToggle={handleSwitchPlugin}
						onUpdate={openReview}
						onRemove={openRemove}
					/>
				))}
			</div>
		),
		[
			visible,
			busyPluginId,
			previewUrls,
			previewByRepo,
			handleSwitchPlugin,
			openDetails,
			openInstall,
			openReview,
			openRemove,
		],
	);
	const installedCount = installedList.rows.length;

	return (
		<div className={styles.app} data-plugin-store-app="" ref={appRef}>
			<header className={styles.header}>
				<div className={styles.titleGroup}>
					<span className={styles.appIcon}>
						<DownloadIcon />
					</span>
					<div className={styles.titleText}>
						<h1 className={styles.title}>{t("appTitle")}</h1>
						<p className={styles.subtitle}>{t("appSubtitle")}</p>
					</div>
				</div>

				<div className={styles.headerActions}>
					<Button
						disabled={refreshing || refreshAction.pending}
						hierarchy="secondary"
						onClick={() => void refreshAction.run((ctx) => catalogHeld.plain.refresh({}, ctx))}
					>
						<RefreshIcon />
						{refreshing || refreshAction.pending ? t("refreshing") : t("refresh")}
					</Button>
					<Button hierarchy="secondary" onClick={() => setSourcesOpen(true)}>
						<SettingsIcon />
						{t("sources")} ({catalogSources.length})
					</Button>
					{!summary.count ? (
						<Button hierarchy="secondary" onClick={() => setReview("")}>
							{t("review")}
						</Button>
					) : null}
					<ButtonLink hierarchy="tertiary" href={href(NATIVE_PLUGINS_PAGE)}>
						<ShapesIcon />
						{t("manageInstalled")}
					</ButtonLink>
				</div>
			</header>

			<ErrorLine text={refreshAction.error ?? controlAction.error ?? actionBannerError} />

			{summary.count > 0 ? (
				<div className={styles.updateBanner}>
					<strong>{t("updateCount", summary.count)}</strong>
					<Button hierarchy="secondary" onClick={() => setReview("")}>
						{t("review")}
					</Button>
				</div>
			) : null}
			<section className={styles.controls}>
				<div className={styles.searchRow}>
					<div className={styles.searchWrap}>
						<span className={styles.searchIcon}>
							<SearchIcon />
						</span>
						<input
							aria-label={t("searchPlaceholder")}
							className={styles.searchInput}
							onChange={(e) => setSearch(e.target.value)}
							placeholder={t("searchPlaceholder")}
							type="search"
							value={search}
						/>
						{search ? (
							<button
								aria-label={t("clearFilters")}
								className={styles.searchClear}
								onClick={() => setSearch("")}
								type="button"
							>
								<CloseIcon />
							</button>
						) : null}
					</div>

					<select
						aria-label={t("categoryAll")}
						className={styles.categorySelect}
						onChange={(e) => setCategory(e.target.value)}
						value={category}
					>
						<option value="all">
							{t("categoryAll")} ({tabItems.length})
						</option>
						{categories.map(([cat, count]) => (
							<option key={cat} value={cat}>
								{cat} ({count})
							</option>
						))}
					</select>
					<select
						aria-label={t("sortBy")}
						className={styles.categorySelect}
						value={sort}
						onChange={(e) => setSort(e.target.value as SortOrder)}
					>
						<option value="default">{t("sortDefault")}</option>
						<option value="name">{t("sortName")}</option>
						<option value="version">{t("sortVersion")}</option>
						<option value="installed">{t("sortInstalled")}</option>
						<option value="stars">{t("sortStars")}</option>
					</select>
				</div>

				<div className={styles.filterRow}>
					<div className={styles.pills} role="tablist">
						{(
							[
								["all", t("allSources"), tabCounts.all],
								["official", t("sourceOfficial"), tabCounts.official],
								["community", t("sourceCommunity"), tabCounts.community],
								["builtin", t("sourceBuiltin"), tabCounts.builtin],
								...(tabCounts.custom > 0 ? ([["custom", t("sourceCustom"), tabCounts.custom]] as const) : []),
							] as const
						).map(([tabId, label, count]) => (
							<button
								aria-selected={sourceTab === tabId}
								className={`${styles.pill} ${sourceTab === tabId ? styles.pillActive : ""}`}
								key={tabId}
								onClick={() => setSourceTab(tabId)}
								role="tab"
								type="button"
							>
								<span>{label}</span>
								<span className={styles.pillCount}>{count}</span>
							</button>
						))}
					</div>

					<div className={styles.pills}>
						{(
							[
								["all", t("statusAll")],
								["available", t("statusNotInstalled")],
								["installed", t("statusInstalled")],
								["updates", t("stateUpdateAvailable")],
							] as const
						).map(([id, label]) => (
							<button
								className={`${styles.pill} ${statusFilter === id ? styles.pillActive : ""}`}
								key={id}
								aria-pressed={statusFilter === id}
								onClick={() => setStatusFilter(id)}
								type="button"
							>
								{label}
							</button>
						))}
					</div>
				</div>
			</section>

			<div className={styles.metaBar}>
				<span>{t("resultCount", filtered.length, tabItems.length)}</span>
				<span>{installedList.moreAfter ? t("loadMoreInstalled") : t("installedSummary", installedCount)}</span>
			</div>

			{filtered.length === 0 ? (
				<div className={styles.emptyState}>
					<Text>{t("noMatches")}</Text>
					<Button
						hierarchy="secondary"
						onClick={() => {
							setSearch("");
							setCategory("all");
							setStatusFilter("all");
							setSourceTab("all");
						}}
					>
						{t("clearFilters")}
					</Button>
				</div>
			) : (
				<>
					{grid}
					<div className={styles.pagination}>
						<span>{t("showing", visible.length, filtered.length)}</span>
						{filtered.length > visible.length ? (
							<Button
								hierarchy="secondary"
								onClick={() => setPage((p) => ({ ...p, count: p.count + RENDER_PAGE_SIZE }))}
							>
								{t("loadMore", filtered.length - visible.length)}
							</Button>
						) : null}
					</div>
				</>
			)}
			{review !== undefined ? (
				<UpdateReviewSheet
					focus={review}
					summary={summary}
					plugins={controlHeld.plain}
					catalog={catalogHeld.plain}
					onClose={() => setReview(undefined)}
				/>
			) : null}
			{installingEntry !== undefined ? (
				<InstallSheet
					catalog={catalogHeld.plain}
					entry={installingEntry}
					onClose={() => setInstallingEntry(undefined)}
					plugins={controlHeld.plain}
				/>
			) : null}

			{detailItem !== undefined ? (
				<DetailsSheet
					busy={
						busyPluginId !== undefined &&
						(busyPluginId === detailItem.id || busyPluginId === detailItem.installedSource?.source)
					}
					item={detailItem}
					onClose={() => setDetailItem(undefined)}
					onInstall={() => {
						const entry = detailItem.catalogEntry;
						setDetailItem(undefined);
						if (entry) setInstallingEntry(entry);
					}}
					onRemove={() => {
						const src = detailItem.installedSource;
						setDetailItem(undefined);
						if (src) setRemovingSource(src);
					}}
					onToggle={(nextOn) => handleSwitchPlugin(detailItem.id, nextOn)}
				/>
			) : null}

			{sourcesOpen ? (
				<SourcesSheet
					refreshHours={refreshHours}
					catalog={catalogHeld.plain}
					onClose={() => setSourcesOpen(false)}
					sources={catalogSources}
				/>
			) : null}

			{removingSource !== undefined ? (
				<ConfirmSheet
					act={t("remove")}
					danger
					onClose={() => setRemovingSource(undefined)}
					onConfirm={async (ctx) => {
						flushViewState();
						setActionBannerError(
							changeNotice(await controlHeld.plain.removeSource({ source: removingSource.source }, ctx), t),
						);
					}}
					text={t("confirmRemoveText", removingSource.label)}
					title={t("confirmRemoveTitle")}
				/>
			) : null}

			{switchConfirm !== undefined ? (
				<SwitchAlsoSheet
					also={switchConfirm.also}
					onAnswer={handleSwitchAnswer}
					onClose={() => setSwitchConfirm(undefined)}
					plugins={controlHeld.plain}
					request={switchConfirm.request}
				/>
			) : null}
		</div>
	);
}

// URL tokens are per sign-in. Request only the rendered cards, never put tokens in shared state.
function usePreviewUrls(
	catalog: PlainAccess<typeof StoreCatalog>,
	visible: readonly StoreItem[],
	keys: ReadonlyMap<string, string>,
) {
	const [urls, setUrls] = useState(() => new Map<string, string>());
	const { overlap } = useAction(catalog);
	useEffect(() => {
		const timer = setInterval(() => setUrls(new Map()), 20 * 3600_000);
		return () => clearInterval(timer);
	}, []);
	useEffect(() => {
		const needed = new Set<string>();
		for (const item of visible) {
			const key = keys.get(item.repoUrl);
			if (key && !urls.has(key)) needed.add(key);
		}
		if (!needed.size) return;
		let active = true;
		void overlap(async (ctx) => {
			const pending = [...needed];
			const next = new Map(urls);
			for (let i = 0; i < pending.length && active; i += RENDER_PAGE_SIZE) {
				const batch = pending.slice(i, i + RENDER_PAGE_SIZE);
				for (const key of batch) next.set(key, "");
				for (const { key, url } of await catalog.signPreviews({ keys: batch }, ctx)) next.set(key, url);
			}
			if (active) setUrls(next);
		});
		return () => {
			active = false;
		};
	}, [catalog, keys, visible, urls, overlap]);
	return urls;
}
function CardPreview({ item, url }: { item: StoreItem; url?: string }) {
	const [state, setState] = useState<"loading" | "loaded" | "error">("loading");
	let hash = 0;
	for (const char of `${item.category}/${item.id}`) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
	const hue = hash % 360;
	return (
		<div
			className={styles.preview}
			aria-hidden="true"
			style={{
				background: `radial-gradient(ellipse at 12% 110%, hsla(${hue + 38},78%,74%,0.65),transparent 65%),linear-gradient(118deg,hsl(${hue},52%,32%),hsl(${hue + 34},58%,54%))`,
			}}
		>
			<span>{Array.from(item.name.trim() || item.id)[0]?.toUpperCase()}</span>
			{url && state !== "error" ? (
				<img
					src={url}
					alt=""
					loading="lazy"
					decoding="async"
					onLoad={() => setState("loaded")}
					onError={() => setState("error")}
					data-ready={state === "loaded"}
				/>
			) : null}
		</div>
	);
}
const PluginCard = memo(function PluginCard({
	preview,
	item,
	busy,
	onDetails,
	onInstall,
	onToggle,
	onUpdate,
	onRemove,
}: {
	readonly item: StoreItem;
	readonly busy: boolean;
	readonly preview?: string;
	readonly onDetails: (item: StoreItem) => void;
	readonly onInstall: (entry: CatalogEntry) => void;
	readonly onToggle: (id: string, nextOn: boolean) => void;
	readonly onUpdate: (source: string) => void;
	readonly onRemove: (source: SourceRow) => void;
}) {
	const { t } = useMessages(messages);
	const row = item.installedRow;
	const src = item.installedSource;

	const isInstalled = row !== undefined;
	const sw = row?.switch;
	const isOn = sw?.kind === "required" || (sw?.on ?? false);
	const canToggle = sw?.kind === "free";
	const hasUpdate = item.hasUpdate;
	const canRemove = src !== undefined && src.listing.layer === "app";

	const originBadgeClass =
		item.originKind === "official"
			? styles.badgeOfficial
			: item.originKind === "community"
				? styles.badgeCommunity
				: item.originKind === "builtin"
					? styles.badgeBuiltin
					: styles.badgeCustom;

	const originBadgeText =
		item.originKind === "official"
			? t("badgeOfficial")
			: item.originKind === "community"
				? t("badgeCommunity")
				: item.originKind === "builtin"
					? t("badgeBuiltin")
					: item.originKind === "external"
						? t("external")
						: t("badgeCustom");

	return (
		<article className={styles.card} data-store-plugin={item.id}>
			<div className={styles.cardTop}>
				<CardPreview key={preview ?? ""} item={item} url={preview} />
				<div className={styles.badgeRow}>
					<div className={styles.badgeGroup}>
						<span className={`${styles.badge} ${originBadgeClass}`}>{originBadgeText}</span>
						<span className={styles.badge}>{item.category}</span>
					</div>
					<div className={styles.badgeGroup}>
						{isInstalled ? (
							row.state.kind === "failed" ? (
								<span className={`${styles.badge} ${styles.badgeFailed}`}>{t("stateFailed")}</span>
							) : sw?.kind === "required" ? (
								<span className={`${styles.badge} ${styles.badgeInstalled}`}>{t("stateRequired")}</span>
							) : isOn ? (
								<span className={`${styles.badge} ${styles.badgeInstalled}`}>{t("stateInstalledOn")}</span>
							) : (
								<span className={`${styles.badge} ${styles.badgeOff}`}>{t("stateInstalledOff")}</span>
							)
						) : null}
						{hasUpdate ? (
							<span className={`${styles.badge} ${styles.badgeUpdate}`}>{t("stateUpdateAvailable")}</span>
						) : null}
					</div>
				</div>

				<button className={styles.cardTitleButton} onClick={() => onDetails(item)} type="button">
					<span className={styles.cardTitle}>{item.name}</span>
					<span className={`${styles.cardId} notranslate`} translate="no">
						{item.id}
						{item.version ? ` · v${item.version}` : ""}
					</span>
				</button>

				<p className={styles.cardDesc}>{item.description}</p>

				<div className={styles.cardMeta}>
					{item.stars !== undefined ? (
						<span className={styles.stars} title={t("repoStars")}>
							★ {item.stars >= 1000 ? `${(item.stars / 1000).toFixed(1)}k` : item.stars}
						</span>
					) : null}
					{item.authorName ? <span>{item.authorName}</span> : null}
					{item.repoUrl ? (
						<a className={styles.repoLink} href={item.repoUrl} rel="noreferrer" target="_blank">
							<span>{t("openRepo")}</span>
							<OpenInNewIcon />
						</a>
					) : null}
				</div>
			</div>

			<div className={styles.cardActions}>
				<Button hierarchy="tertiary" onClick={() => onDetails(item)}>
					{t("details")}
				</Button>

				<div className={styles.cardActionButtons}>
					{!isInstalled && item.catalogEntry ? (
						<Button disabled={busy} onClick={() => item.catalogEntry && onInstall(item.catalogEntry)}>
							<DownloadIcon />
							{t("install")}
						</Button>
					) : null}

					{isInstalled && hasUpdate ? (
						<Button disabled={busy} hierarchy="secondary" onClick={() => onUpdate(src?.source ?? "")}>
							{t("review")}
						</Button>
					) : null}

					{isInstalled && canToggle ? (
						<Button disabled={busy} hierarchy="secondary" onClick={() => onToggle(item.id, !isOn)}>
							{busy ? (isOn ? t("turningOff") : t("turningOn")) : isOn ? t("turnOff") : t("turnOn")}
						</Button>
					) : null}

					{isInstalled && canRemove ? (
						<Button disabled={busy} hierarchy="tertiary" semantic="negative" onClick={() => src && onRemove(src)}>
							{t("remove")}
						</Button>
					) : null}
				</div>
			</div>
		</article>
	);
});

function DetailsSheet({
	item,
	busy,
	onClose,
	onInstall,
	onToggle,
	onRemove,
}: {
	readonly item: StoreItem;
	readonly busy: boolean;
	readonly onClose: () => void;
	readonly onInstall: () => void;
	readonly onToggle: (nextOn: boolean) => void;
	readonly onRemove: () => void;
}) {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState(false);

	const row = item.installedRow;
	const src = item.installedSource;
	const isInstalled = row !== undefined;
	const sw = row?.switch;
	const isOn = sw?.kind === "required" || (sw?.on ?? false);
	const canToggle = sw?.kind === "free";
	const canRemove = src !== undefined && src.listing.layer === "app";

	const copyCmd = async () => {
		if (!item.installCmd) return;
		try {
			await navigator.clipboard.writeText(item.installCmd);
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		} catch {
			// Clipboard API unavailable in non-secure contexts
		}
	};

	return (
		<SheetFrame onClose={onClose} title={item.name}>
			<Stack gap="medium">
				<Text>{item.description}</Text>

				<dl className={styles.detailList}>
					<dt className={styles.detailTerm}>{t("detailsId")}</dt>
					<dd className={styles.detailValue}>
						<code className="notranslate" translate="no">
							{item.id}
						</code>
					</dd>

					{item.version ? (
						<>
							<dt className={styles.detailTerm}>{t("detailsVersion")}</dt>
							<dd className={styles.detailValue}>v{item.version}</dd>
						</>
					) : null}

					{item.stars !== undefined ? (
						<>
							<dt className={styles.detailTerm}>{t("repoStars")}</dt>
							<dd className={styles.detailValue}>★ {item.stars}</dd>
						</>
					) : null}
					<dt className={styles.detailTerm}>{t("detailsCategory")}</dt>
					<dd className={styles.detailValue}>{item.category}</dd>

					<dt className={styles.detailTerm}>{t("detailsSource")}</dt>
					<dd className={styles.detailValue}>{item.sourceLabel}</dd>

					{item.authorName ? (
						<>
							<dt className={styles.detailTerm}>{t("detailsAuthor")}</dt>
							<dd className={styles.detailValue}>
								{item.authorUrl ? (
									<a className={styles.repoLink} href={item.authorUrl} rel="noreferrer" target="_blank">
										{item.authorName} <OpenInNewIcon />
									</a>
								) : (
									item.authorName
								)}
							</dd>
						</>
					) : null}

					{item.requires.length > 0 ? (
						<>
							<dt className={styles.detailTerm}>{t("detailsRequires")}</dt>
							<dd className={styles.detailValue}>{item.requires.join(", ")}</dd>
						</>
					) : null}
				</dl>

				{item.notes ? (
					<Stack gap="xxSmall">
						<strong>{t("detailsNotes")}</strong>
						<Text>{item.notes}</Text>
					</Stack>
				) : null}

				{item.installCmd ? (
					<Stack gap="xxSmall">
						<strong>{t("detailsInstallCmd")}</strong>
						<pre className={`${styles.codeBlock} notranslate`} translate="no">
							{item.installCmd}
						</pre>
						<div className={styles.sheetButtons}>
							<Button hierarchy="tertiary" onClick={() => void copyCmd()}>
								{copied ? <CheckIcon /> : null}
								{copied ? t("copied") : t("copyCommand")}
							</Button>
						</div>
					</Stack>
				) : null}

				<div className={styles.sheetButtons}>
					{!isInstalled && item.catalogEntry ? (
						<Button disabled={busy} onClick={onInstall}>
							<DownloadIcon />
							{t("install")}
						</Button>
					) : null}

					{isInstalled && canToggle ? (
						<Button disabled={busy} hierarchy="secondary" onClick={() => onToggle(!isOn)}>
							{isOn ? t("turnOff") : t("turnOn")}
						</Button>
					) : null}

					{isInstalled && canRemove ? (
						<Button disabled={busy} hierarchy="tertiary" semantic="negative" onClick={onRemove}>
							{t("remove")}
						</Button>
					) : null}

					{item.repoUrl ? (
						<a className={styles.repoLink} href={item.repoUrl} rel="noreferrer" target="_blank">
							{t("openRepo")} <OpenInNewIcon />
						</a>
					) : null}

					{item.demoUrl ? (
						<a className={styles.repoLink} href={item.demoUrl} rel="noreferrer" target="_blank">
							{t("openDemo")} <OpenInNewIcon />
						</a>
					) : null}
				</div>
			</Stack>
		</SheetFrame>
	);
}

function SwitchAlsoSheet({
	request,
	also,
	plugins,
	onAnswer,
	onClose,
}: {
	readonly request: SwitchRequest;
	readonly also: readonly PluginName[];
	readonly plugins: PlainAccess<typeof ControlPlugins>;
	readonly onAnswer: (request: SwitchRequest, answer: SwitchedAnswer) => void;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [includeOthers, setIncludeOthers] = useState(true);
	const action = useAction(plugins);

	const submit = () => {
		const nextReq: SwitchRequest = includeOthers
			? { plugins: [...request.plugins, ...also], on: request.on }
			: { ...request, others: "leave" };
		void action.run(async (ctx) => {
			const answer = await plugins.switch(nextReq, ctx);
			onClose();
			onAnswer(nextReq, answer);
		});
	};

	return (
		<SheetFrame onClose={onClose} title={t("confirmSwitchAlsoTitle")}>
			<Stack gap="small">
				<Text>{t("confirmSwitchAlsoText", also.join(", "))}</Text>
				<RowList>
					<CheckRow checked={includeOthers} label={t("switchAlsoCheck")} onChange={setIncludeOthers} />
				</RowList>
				<div className={styles.sheetButtons}>
					<Button disabled={action.pending} onClick={submit}>
						{t("switchConfirm")}
					</Button>
					<Button hierarchy="tertiary" onClick={onClose}>
						{t("cancel")}
					</Button>
					<ErrorLine text={action.error} />
				</div>
			</Stack>
		</SheetFrame>
	);
}
