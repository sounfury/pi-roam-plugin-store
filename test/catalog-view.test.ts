import assert from "node:assert/strict";
import { it } from "node:test";
import { compareVersions, groupUpdates, RENDER_PAGE_SIZE, sortItems, sparseRepo } from "../catalog-view.ts";
import { OFFICIAL_AUTHOR_SNAPSHOT } from "../official-catalog.ts";
import { installed, source } from "./fixtures.ts";

it("orders SemVer prereleases, treats missing minor/patch as zero and ignores build metadata", () => {
	const order = [
		"unknown",
		"1.0.0-alpha",
		"1.0.0-alpha.1",
		"1.0.0-alpha.beta",
		"1.0.0-beta",
		"1.0.0-beta.2",
		"1.0.0-beta.11",
		"1.0.0-rc.1",
		"1.0.0",
		"1.0.10",
		"1.1.0",
		"1.12.0",
		"v2",
	];
	assert.deepEqual([...order].reverse().sort(compareVersions), order);
	assert.equal(compareVersions("v2.0+42", "2.0.0+sha"), 0);
});
it("sorts entire list before rendering, keeps catalog order and puts missing stars after zero", () => {
	assert.equal(RENDER_PAGE_SIZE, 120);
	const base = { name: "C", version: "1.0.0", hasUpdate: false, originKind: "community" as const };
	const items = [
		base,
		{ ...base, name: "B", stars: 4, version: "1.1.0" },
		{ ...base, name: "A", stars: 4, version: "1.10.0", installedRow: installed("a.a") },
		{
			...base,
			name: "D",
			stars: 0,
			hasUpdate: true,
			originKind: "official" as const,
			installedRow: installed("a.d"),
		},
	];
	for (const [order, expected] of [
		["default", "DCBA"],
		["stars", "ABDC"],
		["version", "ABCD"],
		["name", "ABCD"],
		["installed", "DABC"],
	] as const)
		assert.equal(
			sortItems([...items], order)
				.map((i) => i.name)
				.join(""),
			expected,
		);
});
it("unions native and directory updates once per plugin, preserves siblings and blocked sources", () => {
	const rows = ["a.p", "b.p", "c.p", "d.p", "e.p"].map((id) => [id, installed(id)] as const);
	const to = { kind: "npm" as const, name: "suite", version: "2.0.0" };
	const entries = ["a.p", "b.p", "c.p", "c.p", "e.p"].map((id, i) => ({
		...OFFICIAL_AUTHOR_SNAPSHOT[0]!,
		id,
		version: i === 1 ? "1.0.0" : `${2 + i}.0.0`,
	}));
	const summary = groupUpdates(
		[
			source("npm:blocked", ["d.p"], { kind: "blocked", to, needs: "^3" }),
			source("npm:suite", ["a.p", "b.p"], { kind: "available", to, blocked: null }),
			source("npm:other", ["c.p"]),
		],
		new Map(rows),
		entries,
	);
	assert.equal(summary.count, 4);
	assert.equal(summary.groups.length, 3);
	assert.equal(summary.groups[0]?.plugins.length, 2);
	assert.equal(summary.groups[1]?.plugins[0]?.entry?.version, "5.0.0");
	assert.equal(summary.groups[2]?.hasUpdate, false);
	assert.equal(summary.unlisted[0]?.name, "e.p");
});
it("only recognizes a store checkout matching the exact GitHub tree", () => {
	const entry = { ...OFFICIAL_AUTHOR_SNAPSHOT[0]!, repoUrl: "https://github.com/o/p/tree/main/a/b" };
	assert.equal(sparseRepo("dir:/home/me/plugin-store-clones/o__p/a/b", entry), entry.repoUrl);
	assert.equal(sparseRepo("dir:/home/me/plugin-store-clones/o__p/a/c", entry), undefined);
});
