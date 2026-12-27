// Browser-session persistence for Plugin Store browsing state (search, filters, sort, pagination, and scroll).
// Keyed per Pi Roam screen (`useScreenId`) so plugin apply remounts (`<RemountAtApplies>`) and back/forward history
// navigation restore the exact view, while opening a brand-new Plugin Store visit starts clean.

import { RENDER_PAGE_SIZE, type SortOrder } from "./catalog-view.ts";

export type SourceTab = "all" | "official" | "community" | "builtin" | "custom";
export type StatusFilter = "all" | "installed" | "available" | "updates";

export type PersistedStoreViewState = {
	readonly search: string;
	readonly sort: SortOrder;
	readonly sourceTab: SourceTab;
	readonly statusFilter: StatusFilter;
	readonly category: string;
	readonly pageCount: number;
	readonly scrollTop: number;
};

export const STORE_VIEW_STATE_KEY = "local.plugin-store:view-state:v2";
const MAX_STORED_SCREENS = 8;

const VALID_SORTS = new Set<SortOrder>(["default", "name", "version", "installed", "stars"]);
const VALID_TABS = new Set<SourceTab>(["all", "official", "community", "builtin", "custom"]);
const VALID_STATUSES = new Set<StatusFilter>(["all", "installed", "available", "updates"]);

type StoredMap = Record<string, PersistedStoreViewState>;

export function defaultStoreViewState(): PersistedStoreViewState {
	return {
		search: "",
		sort: "default",
		sourceTab: "all",
		statusFilter: "all",
		category: "all",
		pageCount: RENDER_PAGE_SIZE,
		scrollTop: 0,
	};
}

function defaultStorage(): Storage | undefined {
	try {
		return typeof sessionStorage !== "undefined" ? sessionStorage : undefined;
	} catch {
		return undefined;
	}
}

function sanitizeState(raw: unknown): PersistedStoreViewState {
	const fallback = defaultStoreViewState();
	if (!raw || typeof raw !== "object") return fallback;
	const parsed = raw as Partial<Record<keyof PersistedStoreViewState, unknown>>;
	const search = typeof parsed.search === "string" ? parsed.search.slice(0, 200) : fallback.search;
	const sort =
		typeof parsed.sort === "string" && VALID_SORTS.has(parsed.sort as SortOrder)
			? (parsed.sort as SortOrder)
			: fallback.sort;
	const sourceTab =
		typeof parsed.sourceTab === "string" && VALID_TABS.has(parsed.sourceTab as SourceTab)
			? (parsed.sourceTab as SourceTab)
			: fallback.sourceTab;
	const statusFilter =
		typeof parsed.statusFilter === "string" && VALID_STATUSES.has(parsed.statusFilter as StatusFilter)
			? (parsed.statusFilter as StatusFilter)
			: fallback.statusFilter;
	const category =
		typeof parsed.category === "string" && parsed.category.trim().length > 0
			? parsed.category.slice(0, 120)
			: fallback.category;
	const rawPage = typeof parsed.pageCount === "number" && Number.isFinite(parsed.pageCount) ? parsed.pageCount : 0;
	const pageCount = Math.max(RENDER_PAGE_SIZE, Math.min(20_000, Math.round(rawPage) || RENDER_PAGE_SIZE));
	const rawScroll = typeof parsed.scrollTop === "number" && Number.isFinite(parsed.scrollTop) ? parsed.scrollTop : 0;
	const scrollTop = Math.max(0, Math.round(rawScroll));
	return { search, sort, sourceTab, statusFilter, category, pageCount, scrollTop };
}

function readMap(storage: Storage | undefined): StoredMap {
	if (!storage) return {};
	try {
		const raw = storage.getItem(STORE_VIEW_STATE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const result: StoredMap = {};
		for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
			if (key.length > 0 && key.length <= 128) result[key] = sanitizeState(val);
		}
		return result;
	} catch {
		return {};
	}
}

export function loadStoreViewState(
	screenId: string,
	storage: Storage | undefined = defaultStorage(),
): PersistedStoreViewState {
	if (!screenId) return defaultStoreViewState();
	const map = readMap(storage);
	return map[screenId] ?? defaultStoreViewState();
}

export function saveStoreViewState(
	screenId: string,
	state: PersistedStoreViewState,
	storage: Storage | undefined = defaultStorage(),
): void {
	if (!storage || !screenId) return;
	try {
		const map = readMap(storage);
		// Move updated screenId to the end so eviction drops the oldest screens first.
		delete map[screenId];
		map[screenId] = sanitizeState(state);
		const keys = Object.keys(map);
		while (keys.length > MAX_STORED_SCREENS) {
			const oldest = keys.shift();
			if (oldest !== undefined) delete map[oldest];
		}
		storage.setItem(STORE_VIEW_STATE_KEY, JSON.stringify(map));
	} catch {
		// Ignore quota or privacy-mode storage errors.
	}
}

/** Finds the nearest vertically scrollable ancestor container (Pi Roam's `.main` scroller or document scroller). */
export function findScrollContainer(element: HTMLElement | null): HTMLElement | null {
	if (!element) return null;
	let cur: HTMLElement | null = element.parentElement;
	let fallbackMain: HTMLElement | null = null;
	while (cur && cur !== document.body && cur !== document.documentElement) {
		if (cur.tagName === "MAIN" && !fallbackMain) fallbackMain = cur;
		try {
			const style = getComputedStyle(cur);
			const overflowY = style.overflowY || style.overflow;
			if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
				return cur;
			}
		} catch {
			// Ignore computed style issues in non-browser environments.
		}
		if (cur.scrollHeight > cur.clientHeight + 1 && cur.clientHeight > 0) {
			return cur;
		}
		cur = cur.parentElement;
	}
	return fallbackMain ?? (document.scrollingElement as HTMLElement | null);
}
