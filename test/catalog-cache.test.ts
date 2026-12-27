import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { CatalogCache } from "../catalog-cache.ts";
import { fetchOfficialCatalog, parseCatalogJson } from "../catalog-fetch.ts";
import { RefreshHours } from "../contract.ts";
import { COMMUNITY_SOURCE_ID, OFFICIAL_SOURCE_ID } from "../official-catalog.ts";
import { fetchStars, PUBLIC_STARS_SNAPSHOT_URL } from "../stars.ts";

const config = { disabledIds: [OFFICIAL_SOURCE_ID], customSources: [] };
const HOUR = 3600_000;
async function pathFor(t: TestContext) {
	const dir = await mkdtemp(join(tmpdir(), "plugin-store-cache-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	return join(dir, "catalog-cache.json");
}
const records = (length: number) => Array.from({ length }, (_, i) => ({ id: `test.p${i}` }));

it("restores before network, skips fresh data, rejects empty and >50% shrink, accepts exactly half", async (t) => {
	let now = HOUR,
		calls = 0,
		count = 50;
	const options = {
		cachePath: await pathFor(t),
		now: () => now,
		backgroundPreviews: false,
		backgroundStars: false,
		fetchImpl: async () => {
			calls++;
			return Response.json(records(count));
		},
	};
	await writeFile(options.cachePath, "corrupt");
	const first = new CatalogCache(options);
	await first.configure(config);
	await first.refresh(undefined, false);
	const next = new CatalogCache(options);
	now += 12 * HOUR - 1;
	await next.configure(config);
	assert.equal(next.snapshot().entries.length, 50);
	assert.equal(await next.refresh(undefined, false), 0);
	assert.equal(calls, 1);
	now++;
	count = 24;
	await next.refresh(undefined, false);
	assert.equal(calls, 2);
	assert.equal(next.snapshot().entries.length, 50);
	assert.equal(next.snapshot().sources[1]?.error, "catalog-shrank");
	assert.equal(next.snapshot().lastRefreshedAt, HOUR);
	count = 0;
	await next.refresh();
	assert.equal(next.snapshot().sources[1]?.error, "catalog-empty");
	const restart = new CatalogCache(options);
	await restart.configure(config);
	assert.equal(restart.snapshot().entries.length, 50);
	count = 25;
	await restart.refresh();
	assert.equal(restart.snapshot().entries.length, 25);
	assert.equal(restart.snapshot().sources[1]?.error, "");
});
it("configures per-source expiry and 30 minute timer, respects disabled sources and stops on disposal", async (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	let calls = 0,
		now = 100;
	const c = new CatalogCache({
		cachePath: null,
		now: () => now,
		fetchImpl: async () => {
			calls++;
			return Response.json(records(1));
		},
		backgroundStars: false,
		backgroundPreviews: false,
	});
	const custom = { id: "extra", label: "Extra", enabled: true, url: "https://example.com/data" };
	await c.configure({ ...config, customSources: [custom], refreshHours: 1 });
	await c.refresh();
	assert.equal(calls, 2);
	await c.configure({ ...config, customSources: [{ ...custom, enabled: false }], refreshHours: 1 });
	c.start();
	now += HOUR / 2;
	t.mock.timers.tick(HOUR / 2);
	assert.equal(calls, 2);
	now += HOUR / 2;
	t.mock.timers.tick(HOUR / 2);
	assert.equal(calls, 3);
	await c.refresh(COMMUNITY_SOURCE_ID, false);
	c.stop();
	now += HOUR;
	t.mock.timers.tick(HOUR);
	assert.equal(calls, 3);
	for (const hours of [1, 12, 168]) assert.equal(checkValue(RefreshHours, hours), undefined);
	for (const hours of [0, 1.5, 169]) assert.ok(checkValue(RefreshHours, hours));
});
it("removes deleted custom sources from cache and deduplicates concurrent refreshes", async (t) => {
	let calls = 0;
	const cachePath = await pathFor(t);
	const c = new CatalogCache({
		cachePath,
		fetchImpl: async () => {
			calls++;
			return Response.json(records(2));
		},
		backgroundStars: false,
		backgroundPreviews: false,
	});
	await c.configure({
		disabledIds: [...config.disabledIds, COMMUNITY_SOURCE_ID],
		customSources: [{ id: "extra", label: "Extra", enabled: true, url: "https://example.com/extra" }],
	});
	await Promise.all([c.refresh(), c.refresh("extra")]);
	assert.equal(calls, 1);
	await c.configure(config);
	assert.doesNotMatch(await readFile(cachePath, "utf8"), /example.com\/extra/);
});
it("accepts valid inline counts including zero and reuses GitHub repository metadata without manifest access", async () => {
	const entries = parseCatalogJson(
		[
			{ id: "a", stars: 0 },
			{ id: "b", stargazers_count: 92 },
			{ id: "c", stars: -1 },
		],
		"custom",
		"custom",
	);
	assert.deepEqual(
		entries.map((e) => e.stars),
		[0, 92, undefined],
	);
	const official = await fetchOfficialCatalog(async (url) =>
		url.includes("/users/")
			? Response.json([{ name: "pi-roam-voice", full_name: "badlogic/pi-roam-voice", stargazers_count: 11 }])
			: new Response("", { status: 404 }),
	);
	assert.equal(official.entries.find((e) => e.id === "badlogic.voice")?.stars, 11);
});
it("deduplicates 412 repositories into 9 authenticated alias queries and handles partial errors", async () => {
	const repos = Array.from({ length: 412 }, (_, i) => `org/p${i}`);
	let requests = 0;
	const calls: string[] = [];
	const { stars } = await fetchStars(
		[...repos, ...repos],
		async (url, init) => {
			calls.push(url);
			if (init?.redirect !== "error" || new Headers(init.headers).get("authorization") !== "Bearer secret")
				throw new Error();
			const query = JSON.parse(String(init.body)).query as string;
			requests++;
			const data = Object.fromEntries(
				[...query.matchAll(/(r\d+): repository\(owner: "org", name: "p(\d+)"\)/g)].map(([, alias, i]) => [
					alias,
					i === "2" ? null : { stargazerCount: Number(i) },
				]),
			);
			return Response.json({ data, errors: [{ type: "NOT_FOUND" }] });
		},
		async () => "secret",
		Date.now,
	);
	assert.equal(requests, 9);
	assert.deepEqual([...new Set(calls)], ["https://api.github.com/graphql"]);
	assert.equal(stars.size, 411);
	assert.equal(stars.get("org/p411"), 411);
	assert.equal(stars.get("org/p0"), 0);
});
it("degrades without token and backs off on throttling or network failure", async () => {
	let calls = 0;
	const limited = async () => {
		calls++;
		return new Response("", { status: 403, headers: { "retry-after": "120" } });
	};
	const keys = Array.from({ length: 100 }, (_, i) => `org/p${i}`);
	await fetchStars(
		keys,
		limited,
		async () => undefined,
		() => 50,
		null,
	);
	assert.equal(calls, 0);
	const result = await fetchStars(
		keys,
		limited,
		async () => "mock",
		() => 50,
	);
	assert.equal(calls, 1);
	assert.equal(result.backoff, 120050);
	assert.equal(
		(
			await fetchStars(
				keys,
				async () => {
					throw new Error("offline");
				},
				async () => "mock",
				() => 50,
			)
		).backoff,
		HOUR + 50,
	);
});
it("falls back to public stars.json snapshot without credentials when no GitHub token is present", async () => {
	const seen: { url: string; auth: string | null }[] = [];
	const ok = await fetchStars(
		["org/alpha", "org/beta", "org/missing"],
		async (url, init) => {
			seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
			return Response.json({
				updatedAt: "2026-12-27T00:00:00Z",
				count: 2,
				stars: { "Org/Alpha": 42, "org/beta": 0, "org/bad": -5 },
			});
		},
		async () => undefined,
		() => 100,
	);
	assert.deepEqual(seen, [{ url: PUBLIC_STARS_SNAPSHOT_URL, auth: null }]);
	assert.equal(ok.backoff, 0);
	assert.equal(ok.stars.get("org/alpha"), 42);
	assert.equal(ok.stars.get("org/beta"), 0);
	assert.equal(ok.stars.has("org/missing"), false);

	const failed = await fetchStars(
		["org/alpha"],
		async () => new Response("not found", { status: 404 }),
		async () => undefined,
		() => 250,
	);
	assert.equal(failed.stars.size, 0);
	assert.equal(failed.backoff, HOUR + 250);
});
it("serves entries before enrichment and persists per-repo stars and positive and negative previews without credentials", async (t) => {
	const cachePath = await pathFor(t);
	let queries = 0,
		readmes = 0,
		now = 100;
	const gate = Promise.withResolvers<void>();
	const repo = "https://github.com/Org/Repo";
	const options = {
		cachePath,
		now: () => now,
		getToken: async () => "only-in-authorization",
		fetchImpl: async (url: string) => {
			if (url.endsWith("/graphql")) {
				queries++;
				await gate.promise;
				return Response.json({ data: { r0: { stargazerCount: 1337 } } });
			}
			if (url.endsWith("README.md")) {
				readmes++;
				await gate.promise;
				return new Response(url.includes("Repo") ? "![shot](shot.png)" : "no preview");
			}
			return Response.json([
				{ id: "one", repoUrl: repo },
				{ id: "two", repoUrl: `${repo}/tree/main/plugin` },
				{ id: "three", stars: 20, repoUrl: "https://github.com/org/other" },
			]);
		},
	};
	const c = new CatalogCache(options);
	await c.configure(config);
	await c.refresh();
	assert.equal(c.snapshot().entries.length, 3);
	assert.equal(c.snapshot().entries[0]?.stars, undefined);
	gate.resolve();
	await c.settled();
	assert.deepEqual(
		c.snapshot().entries.map((e) => e.stars),
		[1337, 1337, 20],
	);
	assert.equal(c.images.size, 2);
	assert.doesNotMatch(await readFile(cachePath, "utf8"), /only-in-authorization/);
	const again = new CatalogCache(options);
	await again.configure(config);
	await again.refresh(undefined, false);
	await again.settled();
	assert.equal(again.snapshot().entries[1]?.stars, 1337);
	assert.equal(again.images.size, 2);
	assert.equal(queries, 1);
	assert.equal(readmes, 3);
	now += 12 * HOUR;
	await again.refresh(undefined, false);
	await again.settled();
	assert.equal(queries, 2);
	assert.equal(readmes, 3);
});
