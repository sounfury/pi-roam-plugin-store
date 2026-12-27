// Page test for the Plugin Store GUI on page stand-ins (`/v1/testing/page`): verifies that owners see the
// Official & Author catalog, Community catalog, Built-in plugins, live search/filtering, and install preview lookup.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import {
	constant,
	BACKGROUND_CONTEXT as context,
	NO_TIME,
	type PluginName,
	type PluginPath,
	type PluginSourceKey,
} from "@earendil-works/pi-roam/v1";
import {
	ControlPlugins,
	FailingOrder,
	PageErrorOrder,
	type PluginEntry,
	PluginEntryOrder,
	ProblemOrder,
	type SourceRow,
	SourceRowOrder,
} from "@earendil-works/pi-roam/v1/control";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standInRows, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { HomeParts, type HomeTile } from "@earendil-works/pi-roam/v1/web/home";
import { fireEvent, waitFor, within } from "@testing-library/dom";
import { npmPackageKey } from "../catalog-view.ts";
import { type CatalogEntry, type CatalogSourceStatus, StoreApp, StoreCatalog } from "../contract.ts";
import {
	COMMUNITY_DIRECTORY_URL,
	COMMUNITY_SOURCE_ID,
	OFFICIAL_AUTHOR_SNAPSHOT,
	OFFICIAL_SOURCE_ID,
	OFFICIAL_SOURCE_URL,
} from "../official-catalog.ts";
import { STORE_PAGE } from "../store-app.tsx";
import storeWeb from "../web.tsx";
import { installed, source } from "./fixtures.ts";

const pi = ids.workspace("pi");

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let setCatalog: (entries: CatalogEntry[]) => void;
let setInstalled: (plugins: PluginEntry[], sources: SourceRow[]) => void;
let changedSource: string | undefined,
	removedSource: string | undefined,
	checks: number,
	hours: number,
	applies: number;

let lastLookedUp: string | undefined;
let lastPreparedRepo: string | undefined;
let lastPreparedNpm: string | undefined;
let lastInstalledTicket: string | undefined;
let failNpmLookUp = false;
let subfolderUsesNpmFallback = false;

beforeEach(async () => {
	changedSource = undefined;
	removedSource = undefined;
	checks = 0;
	hours = 12;
	applies = 0;
	lastLookedUp = undefined;
	lastPreparedRepo = undefined;
	lastPreparedNpm = undefined;
	lastInstalledTicket = undefined;
	failNpmLookUp = false;
	subfolderUsesNpmFallback = false;
	if (typeof sessionStorage !== "undefined") sessionStorage.clear();
	const entries = standInValue<CatalogEntry[]>([
		...OFFICIAL_AUTHOR_SNAPSHOT.slice(0, 2),
		{
			id: "howryann.zh",
			name: "简体中文",
			sourceId: COMMUNITY_SOURCE_ID,
			sourceKind: "community",
			category: "Localization",
			description: "Simplified Chinese UI translations for Pi Roam.",
			repoUrl: "https://github.com/Howryann/pi-roam-zh-plugin",
			demoUrl: "",
			installSource: "npm:pi-roam-zh-plugin",
			installCmd: "pi-roam plugin install npm:pi-roam-zh-plugin",
			installMode: "direct",
			authorName: "Howryann",
			authorUrl: "https://github.com/Howryann",
			version: "0.1.0",
			notes: "Published on npm.",
			requires: [],
		},
		{
			id: "sawyer.session-names",
			name: "Automatic Session Names",
			sourceId: COMMUNITY_SOURCE_ID,
			sourceKind: "community",
			category: "Context & Session Tools",
			description: "Names each new session automatically.",
			repoUrl: "https://github.com/Sawyer-Powell/systems/tree/main/pi-roam/plugins/session-names",
			demoUrl: "",
			installSource: "git:github.com/Sawyer-Powell/systems",
			installCmd: "pi-roam plugin install <checkout>/pi-roam/plugins/session-names",
			installMode: "subfolder",
			authorName: "Sawyer Powell",
			authorUrl: "https://github.com/Sawyer-Powell",
			version: "0.1.0",
			notes: "Subfolder plugin.",
			requires: [],
		},
	]);
	const sources = standInValue<CatalogSourceStatus[]>([
		{
			id: OFFICIAL_SOURCE_ID,
			label: "Official & Author (badlogic / Earendil)",
			kind: "official",
			url: OFFICIAL_SOURCE_URL,
			enabled: true,
			count: 2,
			fetchedAt: Date.now(),
			status: "ready",
			error: "",
		},
		{
			id: COMMUNITY_SOURCE_ID,
			label: "Pi Roam Directory (exomoon0)",
			kind: "community",
			url: COMMUNITY_DIRECTORY_URL,
			enabled: true,
			count: 1,
			fetchedAt: Date.now(),
			status: "ready",
			error: "",
		},
	]);
	const refreshing = standInValue<boolean>(false);
	const lastRefreshedAt = standInValue<number>(Date.now());

	const installedPlugins = standInRows("plugins", PluginEntryOrder, [
		{
			plugin: "pi.coding" as PluginPath,
			root: "/built-in",
			origin: "earendil",
			rootRequired: false,
			manifest: {
				name: "pi.coding" as PluginName,
				version: "1.10.0",
				title: "Coding",
				description: "Projects and coding sessions.",
				icon: null,
			},
			warnings: 0,
			needs: 0,
			state: { kind: "loaded" },
			switch: { kind: "free", on: true, from: "default" },
		} satisfies PluginEntry,
	]);
	const installedSources = standInRows("sources", SourceRowOrder, [] as SourceRow[]);
	setCatalog = (value) => entries.set(value);
	setInstalled = (plugins, sources) => {
		installedPlugins.set(plugins);
		installedSources.set(sources);
	};
	const problems = standInRows("problems", ProblemOrder, []);
	const failing = standInRows("failing", FailingOrder, []);
	const pageErrors = standInRows("page-errors", PageErrorOrder, []);

	const allowOwner = () => constant({ kind: "allow" as const, value: {} });
	const emptyChange = async () => ({
		kind: "changed" as const,
		sources: [],
		neededBy: [],
		rollout: { kind: "none" as const },
		restartNeeded: false,
	});

	page = await pageStandIns(
		{
			as: { person: ids.person("owner"), name: "Owner", owner: true },
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
			},
			serve: [
				installedPlugins,
				installedSources,
				problems,
				failing,
				pageErrors,
				{
					serve: (host) => {
						host.serve(
							StoreCatalog,
							(_params, _principal, _admitted, self) => ({
								entries: entries.watch(self),
								previews: standInValue([
									{
										repoUrl: "https://github.com/badlogic/pi-roam-approvals",
										key: "1",
									},
								]).watch(self),
								signPreviews: async ({ keys }) =>
									keys.map((key) => ({ key, url: `/x/local.plugin-store/preview/${key}?test=1` })),
								refreshHours: standInValue(12).watch(self),
								setRefreshHours: async (input) => {
									hours = input.hours;
									return { ok: true };
								},
								sources: sources.watch(self),
								refreshing: refreshing.watch(self),
								lastRefreshedAt: lastRefreshedAt.watch(self),
								refresh: async () => ({ ok: true, refreshed: 2 }),
								addCustomSource: async ({ label, url }) => ({ id: "custom-1", label, url, enabled: true }),
								removeCustomSource: async () => ({ removed: true }),
								toggleSource: async () => ({ ok: true }),
								prepareSubfolder: async ({ repoUrl }) => {
									lastPreparedRepo = repoUrl;
									if (subfolderUsesNpmFallback) {
										return {
											localPath: "/home/me/plugin-store-npm/_at_howaboua__pi-roam-cards",
											repo: "Sawyer-Powell/systems",
											branch: "main",
											subpath: "pi-roam/plugins/session-names",
											installedDeps: false,
											npmPackage: "@howaboua/pi-roam-cards",
											npmVersion: "0.1.0",
										};
									}
									return {
										localPath: repoUrl.includes("/o/p/")
											? "/home/me/plugin-store-clones/o__p/a/b"
											: "/tmp/prepared/session-names",
										repo: "Sawyer-Powell/systems",
										branch: "main",
										subpath: "pi-roam/plugins/session-names",
										installedDeps: false,
									};
								},
								prepareNpmPackage: async ({ spec }) => {
									lastPreparedNpm = spec;
									const pkg = spec.replace(/^npm:/i, "");
									return {
										localPath: `/home/me/plugin-store-npm/${npmPackageKey(pkg)}`,
										name: pkg,
										version: "0.2.0",
										installedDeps: false,
									};
								},
							}),
							{ admit: allowOwner },
						);
						host.serve(
							ControlPlugins,
							(_params, _principal, _admitted, self) => ({
								status: standInValue({ kind: "none" as const }).watch(self),
								plugins: installedPlugins.list(self, "plugins", { first: 50 }).value,
								problems: problems.list(self, "problems").value,
								failing: failing.list(self, "failing").value,
								marks: standInValue({
									dirty: [] as PluginPath[],
									install: [] as PluginPath[],
									set: false,
									base: [] as string[],
								}).watch(self),
								lastApply: standInValue(null).watch(self),
								supervised: standInValue(false).watch(self),
								policy: standInValue({
									ownFolder: { on: true, origin: null },
									change: { kind: "same" as const },
								}).watch(self),
								sources: installedSources.list(self, "sources").value,
								updates: standInValue({
									lastRunAt: NO_TIME,
									automatic: true,
									setIn: null,
									running: false,
								}).watch(self),
								toApply: standInValue(0).watch(self),
								pageErrors: pageErrors.list(self, "pageErrors").value,
								apply: async () => ({ seq: ++applies }),
								restart: async () => ({}),
								more: async () => null,
								details: async () => ({
									warnings: [],
									requires: [],
									needs: [],
									neededBy: [],
									docs: { readme: false, changelog: false },
									folder: "/built-in",
								}),
								file: async () => ({ kind: "none" as const }),
								topics: async () => ({ topics: [], more: false }),
								switch: async () => ({
									kind: "delivered" as const,
									switched: [],
									sources: [],
									record: null,
									states: [],
								}),
								recheck: async () => ({ kind: "applied" as const, seq: 1 }),
								changes: async () => [],
								lookUp: async ({ source }) => {
									lastLookedUp = source;
									if (failNpmLookUp && source.startsWith("npm:")) {
										return {
											kind: "refused" as const,
											why: `${source}: npm isn't available to this Pi`,
										};
									}
									return {
										kind: "ready" as const,
										ticket: "t-1",
										source: source as PluginSourceKey,
										label: source,
										pinned: false,
										artifact: { kind: "npm" as const, name: "pi-roam-zh-plugin", version: "0.1.0" },
										plugins: [
											{
												name: "howryann.zh" as PluginName,
												title: "简体中文",
												description: "Simplified Chinese UI translations.",
												version: "0.1.0",
												requires: [],
											},
										],
										offered: [],
										warnings: [],
									};
								},
								cancel: async () => ({}),
								install: async ({ ticket }) => {
									lastInstalledTicket = ticket;
									return {
										kind: "installed" as const,
										source: "npm:pi-roam-zh-plugin" as PluginSourceKey,
										label: "pi-roam-zh-plugin",
										outcome: {
											kind: "installed" as const,
											artifact: { kind: "npm" as const, name: "pi-roam-zh-plugin", version: "0.1.0" },
										},
										plugins: ["howryann.zh" as PluginName],
										rollout: { kind: "none" as const },
										switched: null,
										restartNeeded: false,
									};
								},
								removeSource: async (input) => {
									removedSource = input.source;
									return emptyChange();
								},
								update: async (input) => {
									changedSource = input.source;
									return emptyChange();
								},
								retrySource: emptyChange,
								checkUpdates: async () => {
									checks++;
									return [...installedSources.rows];
								},
								setAutomatic: async () => ({}),
							}),
							{ admit: allowOwner },
						);
					},
				},
			],
			builtIns: ["things", "chrome", "preferences", "home"],
			facets: [{ name: "local.plugin-store", facet: storeWeb }],
			address: `/?app=${StoreApp}`,
		},
		context,
	);
	page.render(<Page />);
});

afterEach(() => page.close(context));

it("renders official, community, and built-in plugins and supports search and install lookup", async () => {
	await page.screen.findByText("Bash approvals");
	await page.screen.findByText("简体中文");
	await page.screen.findByText("Coding");

	// Filter by search
	const search = page.screen.getByRole("searchbox");
	await page.user.type(search, "简体中文");
	await waitFor(() => {
		assert.ok(page.screen.queryByText("Bash approvals") === null);
		assert.ok(page.screen.queryByText("简体中文") !== null);
	});

	// Click Install and verify lookUp is called with npm:pi-roam-zh-plugin
	const installBtn = page.screen.getByRole("button", { name: "Install" });
	await page.user.click(installBtn);
	await waitFor(() => {
		assert.equal(lastLookedUp, "npm:pi-roam-zh-plugin");
	});
	assert.deepEqual(page.errors, []);
});

it("auto-prepares GitHub subfolder plugins, previews, and confirms install", async () => {
	await page.screen.findByText("Automatic Session Names");
	const search = page.screen.getByRole("searchbox");
	await page.user.type(search, "Automatic Session Names");
	await waitFor(() => {
		assert.ok(page.screen.queryByText("Bash approvals") === null);
	});

	await page.user.click(page.screen.getByRole("button", { name: "Install" }));
	await waitFor(() => {
		assert.equal(
			lastPreparedRepo,
			"https://github.com/Sawyer-Powell/systems/tree/main/pi-roam/plugins/session-names",
		);
		assert.equal(lastLookedUp, "/tmp/prepared/session-names");
	});

	// Preview is ready — click the sheet's Install confirmation button
	const buttons = await page.screen.findAllByRole("button", { name: "Install" });
	await page.user.click(buttons[buttons.length - 1]!);
	await waitFor(() => {
		assert.equal(lastInstalledTicket, "t-1");
	});
	assert.deepEqual(page.errors, []);
});

it("renders 120 at a time, resets the batch and searches and sorts 950 entries beyond the first page", async () => {
	await page.screen.findByText("Bash approvals");
	const root = page.screen.getByText("Bash approvals").closest("[data-plugin-store-app]")!;
	const cards = () => root.querySelectorAll("[data-store-plugin]");
	setCatalog(
		Array.from({ length: 950 }, (_, i) => ({
			...OFFICIAL_AUTHOR_SNAPSHOT[0]!,
			id: `test.p${i}`,
			name: `Plugin ${i}`,
			repoUrl: "",
			stars: i === 949 ? 1205 : i,
			authorName: i === 900 ? "Unique author" : "other",
		})),
	);
	await page.screen.findByText("Showing 120 / 951 plugins", undefined, { timeout: 8000 });
	assert.equal(cards().length, 120);
	await page.user.click(page.screen.getByText("Load more (831 remaining)"));
	assert.equal(cards().length, 240);
	const sort = page.screen.getByLabelText("Sort by");
	await page.user.selectOptions(sort, "stars");
	assert.equal(cards().length, 120);
	assert.equal(cards()[0]?.getAttribute("data-store-plugin"), "test.p949");
	assert.match(cards()[0]!.textContent, /★ 1.2k/);
	const search = page.screen.getByRole("searchbox");
	await page.user.type(search, "UNIQUE");
	await page.screen.findByText("Plugin 900");
	assert.equal(cards().length, 1);
	await page.user.clear(search);
	await page.screen.findByText("Showing 120 / 951 plugins", undefined, { timeout: 5000 });
	await page.user.click(page.screen.getByText("Load more (831 remaining)"));
	await page.user.click(page.screen.getByText("Official & Author"));
	assert.equal(cards().length, 120);
	await page.user.click(within(cards()[0] as HTMLElement).getByText("Details"));
	await page.screen.findByText("★ 1205");
	assert.deepEqual(page.errors, []);
});

it("requests same-origin lazy preview URLs, falls back on failure and validates the refresh interval", async () => {
	const card = (await page.screen.findByText("Bash approvals")).closest("article")!;
	await waitFor(() => assert.ok(card.querySelector("img")));
	const img = card.querySelector("img")!;
	assert.equal(img.getAttribute("loading"), "lazy");
	assert.equal(img.getAttribute("decoding"), "async");
	assert.match(img.getAttribute("src")!, /^\/x\/local.plugin-store\/preview\/1\?/);
	fireEvent.error(img);
	await waitFor(() => assert.ok(!card.querySelector("img")));
	assert.ok(within(card).getByText("B"));
	await page.user.click(page.screen.getByText("Sources (2)"));
	const field = await page.screen.findByRole("spinbutton");
	await page.user.clear(field);
	await page.user.type(field, "169");
	const button = page.screen.getByRole("button", { name: "Save interval" }) as HTMLButtonElement;
	assert.ok(button.disabled || button.getAttribute("aria-disabled") === "true");
	await page.user.clear(field);
	await page.user.type(field, "6");
	await page.user.click(button);
	await waitFor(() => assert.equal(hours, 6));
	assert.deepEqual(page.errors, []);
});

it("reviews native, blocked, and directory updates by source, including siblings and remove confirmation", async () => {
	await page.screen.findByText("Bash approvals");
	const to = { kind: "npm" as const, name: "bundle", version: "2.0.0" };
	setInstalled(
		[
			installed("badlogic.approvals", "0.0.1"),
			installed("extra.sibling"),
			installed("custom.blocked"),
			installed("custom.native"),
		],
		[
			source("npm:bundle", ["badlogic.approvals", "extra.sibling"]),
			source("npm:blocked", ["custom.blocked"], { kind: "blocked", to, needs: "^3" }),
			source("npm:native", ["custom.native"], { kind: "available", to, blocked: null }),
		],
	);
	const banner = (await page.screen.findByText("2 updates available")).parentElement!;
	await page.user.click(page.screen.getByRole("button", { name: "Update available" }));
	assert.equal(page.screen.getAllByRole("article").length, 2);
	await page.user.click(within(banner).getByText("View updates"));
	await page.user.click(await page.screen.findByText("Check source updates"));
	await waitFor(() => assert.equal(checks, 1));
	const group = (await page.screen.findByText("Source npm:bundle")).closest("section")!;
	assert.match(group.textContent, /extra.sibling/);
	assert.match(group.textContent, /Installed 0.0.1 · Catalog 0.1.0/);
	assert.ok(group.querySelector('a[href="https://github.com/badlogic/pi-roam-approvals/releases"]'));
	assert.ok(page.screen.getByText(/Blocked · bundle@2.0.0/));
	assert.ok(page.screen.getByText(/Pi Roam target · bundle@2.0.0/));
	await page.user.click(within(group).getByText("Update this source"));
	await waitFor(() => assert.equal(changedSource, "npm:bundle"));
	await page.user.click(within(group).getByText("Remove this source"));
	await page.screen.findByText("Uninstall plugin source?");
	assert.equal(removedSource, undefined);
	await page.user.click(page.screen.getByRole("button", { name: "Uninstall" }));
	await waitFor(() => assert.equal(removedSource, "npm:bundle"));
	assert.deepEqual(page.errors, []);
});
it("prepares a matching sparse checkout before applying through ControlPlugins", async () => {
	await page.screen.findByText("Bash approvals");
	setCatalog([
		{
			...OFFICIAL_AUTHOR_SNAPSHOT[0]!,
			id: "demo.local",
			repoUrl: "https://github.com/o/p/tree/main/a/b",
			version: "2.0.0",
		},
	]);
	setInstalled([installed("demo.local")], [source("dir:/home/me/plugin-store-clones/o__p/a/b", ["demo.local"])]);
	const banner = (await page.screen.findByText("1 update available")).parentElement!;
	await page.user.click(within(banner).getByText("View updates"));
	await page.user.click(await page.screen.findByText("Update this source"));
	await waitFor(() => assert.equal(applies, 1));
	assert.equal(lastPreparedRepo, "https://github.com/o/p/tree/main/a/b");
	assert.equal(changedSource, undefined);
	assert.deepEqual(page.errors, []);
});

it("auto-falls back to local npm tarball preparation when Pi Roam has no bundled npm", async () => {
	failNpmLookUp = true;
	await page.screen.findByText("简体中文");
	const search = page.screen.getByRole("searchbox");
	await page.user.type(search, "简体中文");
	await waitFor(() => {
		assert.ok(page.screen.queryByText("Bash approvals") === null);
	});

	await page.user.click(page.screen.getByRole("button", { name: "Install" }));
	await waitFor(() => {
		assert.equal(lastPreparedNpm, "npm:pi-roam-zh-plugin");
		assert.equal(lastLookedUp, "/home/me/plugin-store-npm/pi-roam-zh-plugin");
	});
	await page.screen.findByText(/Prepared pi-roam-zh-plugin@0.2.0 locally/);

	const buttons = await page.screen.findAllByRole("button", { name: "Install" });
	await page.user.click(buttons[buttons.length - 1]!);
	await waitFor(() => {
		assert.equal(lastInstalledTicket, "t-1");
	});
	assert.deepEqual(page.errors, []);
});

it("updates managed npm package folders before applying through ControlPlugins", async () => {
	await page.screen.findByText("Bash approvals");
	setCatalog([
		{
			...OFFICIAL_AUTHOR_SNAPSHOT[0]!,
			id: "howaboua.suggestions",
			name: "Suggestions",
			installSource: "npm:@howaboua/pi-roam-suggestions",
			repoUrl: "https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/suggestions",
			version: "0.2.0",
		},
	]);
	setInstalled(
		[installed("howaboua.suggestions", "0.1.0")],
		[source("dir:/home/me/plugin-store-npm/_at_howaboua__pi-roam-suggestions", ["howaboua.suggestions"])],
	);
	const banner = (await page.screen.findByText("1 update available")).parentElement!;
	await page.user.click(within(banner).getByText("View updates"));
	await page.user.click(await page.screen.findByText("Update this source"));
	await waitFor(() => assert.equal(applies, 1));
	assert.equal(lastPreparedNpm, "npm:@howaboua/pi-roam-suggestions");
	assert.equal(changedSource, undefined);
	assert.deepEqual(page.errors, []);
});

it("surfaces npm fallback info when preparing a prepacked subfolder and updates it via npm", async () => {
	subfolderUsesNpmFallback = true;
	await page.screen.findByText("Automatic Session Names");
	const search = page.screen.getByRole("searchbox");
	await page.user.type(search, "Automatic Session Names");
	await waitFor(() => {
		assert.ok(page.screen.queryByText("Bash approvals") === null);
	});
	await page.user.click(page.screen.getByRole("button", { name: "Install" }));
	await waitFor(() => {
		assert.equal(lastLookedUp, "/home/me/plugin-store-npm/_at_howaboua__pi-roam-cards");
	});
	await page.screen.findByText(/automatically fetched published @howaboua\/pi-roam-cards@0\.1\.0 from npm registry/);

	// Even when the catalog entry still points to git:..., a managed npm folder updates via prepareNpmPackage.
	setCatalog([
		{
			...OFFICIAL_AUTHOR_SNAPSHOT[0]!,
			id: "howaboua.cards",
			name: "Cards",
			installSource: "git:github.com/IgorWarzocha/howaboua-agent-stuff",
			repoUrl: "https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/cards",
			installMode: "subfolder",
			version: "0.2.0",
		},
	]);
	setInstalled(
		[installed("howaboua.cards", "0.1.0")],
		[source("dir:/home/me/plugin-store-npm/_at_howaboua__pi-roam-cards", ["howaboua.cards"])],
	);
	await page.user.click(page.screen.getByRole("button", { name: "Cancel" }));
	const banner = (await page.screen.findByText("1 update available")).parentElement!;
	await page.user.click(within(banner).getByText("View updates"));
	await page.user.click(await page.screen.findByText("Update this source"));
	await waitFor(() => assert.equal(applies, 1));
	assert.equal(lastPreparedNpm, "npm:@howaboua/pi-roam-cards");
	assert.deepEqual(page.errors, []);
});

it("preserves search, tab, status filter, and sort across a view remount", async () => {
	await page.screen.findByText("Bash approvals");
	const search = page.screen.getByRole("searchbox") as HTMLInputElement;
	await page.user.type(search, "简体中文");
	await page.user.click(page.screen.getByRole("tab", { name: /Community/ }));
	await page.user.selectOptions(page.screen.getByLabelText("Sort by"), "name");
	await waitFor(() => {
		assert.equal(search.value, "简体中文");
	});

	// Simulate Pi Roam's <RemountAtApplies> unmounting and remounting the page on the same screen.
	page.render(<Page key="after-apply" />);
	await page.screen.findByText("简体中文");
	const restoredSearch = page.screen.getByRole("searchbox") as HTMLInputElement;
	assert.equal(restoredSearch.value, "简体中文");
	assert.equal(page.screen.getByRole("tab", { name: /Community/ }).getAttribute("aria-selected"), "true");
	assert.equal((page.screen.getByLabelText("Sort by") as HTMLSelectElement).value, "name");
	assert.ok(page.screen.queryByText("Bash approvals") === null);
	assert.deepEqual(page.errors, []);
});

it("registers a Home tile in HomeParts that links owners to Plugin Store", async () => {
	let reported: HomeTile | null | undefined;
	function HomeTileProbe() {
		const parts = useRegistry(HomeParts);
		const entry = parts?.get("local.plugin-store.home-tile")?.value;
		if (!entry || entry.slot !== "tile") return null;
		const Tile = entry.component;
		return (
			<Tile
				onTile={(tile) => {
					reported = tile;
				}}
			/>
		);
	}
	page.render(<HomeTileProbe />);
	await waitFor(() => {
		assert.ok(reported !== undefined && reported !== null);
	});
	assert.equal(reported?.title, "Plugin Store");
	assert.equal(reported?.path, STORE_PAGE);
	assert.equal(reported?.glyph.columns, 5);
	assert.ok((reported?.glyph.cells.length ?? 0) > 0);
	assert.deepEqual(page.errors, []);
});
