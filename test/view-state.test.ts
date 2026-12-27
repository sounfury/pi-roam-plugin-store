import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RENDER_PAGE_SIZE } from "../catalog-view.ts";
import { defaultStoreViewState, loadStoreViewState, STORE_VIEW_STATE_KEY, saveStoreViewState } from "../view-state.ts";

function memoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.get(key) ?? null;
		},
		key(index: number) {
			return [...map.keys()][index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, value);
		},
	};
}

describe("store view-state persistence", () => {
	it("saves and restores per-screen view state independently", () => {
		const storage = memoryStorage();
		saveStoreViewState(
			"screen-a",
			{
				search: "cards",
				sort: "stars",
				sourceTab: "community",
				statusFilter: "installed",
				category: "UI & Cards",
				pageCount: 240,
				scrollTop: 1280,
			},
			storage,
		);

		assert.deepEqual(loadStoreViewState("screen-a", storage), {
			search: "cards",
			sort: "stars",
			sourceTab: "community",
			statusFilter: "installed",
			category: "UI & Cards",
			pageCount: 240,
			scrollTop: 1280,
		});
		assert.deepEqual(loadStoreViewState("screen-b", storage), defaultStoreViewState());
	});

	it("sanitizes corrupted or out-of-range storage values safely", () => {
		const storage = memoryStorage();
		storage.setItem(
			STORE_VIEW_STATE_KEY,
			JSON.stringify({
				"screen-x": {
					search: 123,
					sort: "invalid",
					sourceTab: "nope",
					statusFilter: "bogus",
					category: "",
					pageCount: 5,
					scrollTop: -50,
				},
			}),
		);
		assert.deepEqual(loadStoreViewState("screen-x", storage), {
			search: "",
			sort: "default",
			sourceTab: "all",
			statusFilter: "all",
			category: "all",
			pageCount: RENDER_PAGE_SIZE,
			scrollTop: 0,
		});
	});

	it("evicts oldest screens beyond the bounded capacity", () => {
		const storage = memoryStorage();
		for (let i = 1; i <= 10; i++) {
			saveStoreViewState(`s-${i}`, { ...defaultStoreViewState(), search: `q-${i}`, scrollTop: i * 100 }, storage);
		}
		assert.equal(loadStoreViewState("s-1", storage).search, "");
		assert.equal(loadStoreViewState("s-2", storage).search, "");
		assert.equal(loadStoreViewState("s-3", storage).search, "q-3");
		assert.equal(loadStoreViewState("s-10", storage).scrollTop, 1000);
	});
});
