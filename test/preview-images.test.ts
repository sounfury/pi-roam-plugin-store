import assert from "node:assert/strict";
import { it } from "node:test";
import { githubRepo, releasesUrl } from "../github.ts";
import {
	extractPreviewImage,
	fetchImage,
	ImageCache,
	imageMime,
	isPreviewUrl,
	type PreviewRecord,
	resolvePreviews,
} from "../preview-images.ts";

const root = "https://raw.githubusercontent.com/org/repo/main/";
const png = Buffer.from("89504e470d0a1a0a00000000", "hex");
it("validates repository roots independently of tree URLs, rejects invalid hosts, protocols, credentials and traversal", () => {
	assert.equal(releasesUrl("https://github.com/owner/repo.git"), "https://github.com/owner/repo/releases");
	for (const url of [
		"https://github.com.evil.tld/a/b",
		"https://a@github.com/a/b",
		"https://github.com:8080/a/b",
		"http://github.com/a/b",
		"https://github.com/a/b?next=x",
		"https://github.com/a/b/../x",
		"https://github.com/a/b/tree/main/../x",
	])
		assert.equal(githubRepo(url), undefined);
	assert.equal(releasesUrl("https://github.com/a/b/tree/main/sub"), undefined);
	for (const url of [
		"http://github.com/a.jpg",
		"https://evil.github.io/img.png",
		"https://github.com@evil.com/ok.png",
		"https://github.com:8000/img.png",
		"https://evil.githubusercontent.com/a.png",
		`${root}a.%73vg`,
	])
		assert.equal(isPreviewUrl(url), false);
});
it("extracts Markdown and HTML screenshots while skipping logos, badges, code, tiny or off-host images", () => {
	const md =
		'```\n![shot](fake.png)\n```\n![logo](logo.jpg) ![](badge.svg) ![](https://evil.test/a.png) ![](../../../evil/other/x.png) <img width="18" src="tiny.jpg"> <img src="docs/ui.webp" width="640"> ![](later.gif)';
	assert.equal(extractPreviewImage(md, `${root}README.md`), `${root}docs/ui.webp`);
	assert.equal(
		extractPreviewImage("![shot](https://github.com/org/repo/blob/main/img.png)", `${root}README.md`),
		`${root}img.png`,
	);
});
it("validates all five file signatures and rejects disguised SVG, oversized headers and oversized streams", async () => {
	for (const [mime, hex] of [
		["png", png.toString("hex")],
		["jpeg", "ffd8ff"],
		["gif", "474946383961"],
		["webp", "524946460000000057454250"],
		["avif", "000000186674797061766966"],
	] as const)
		assert.equal(imageMime(Buffer.from(hex.padEnd(24, "0"), "hex")), `image/${mime}`);
	for (const response of [
		new Response("<svg/>", { headers: { "content-type": "image/png" } }),
		new Response(png, { headers: { "content-type": "image/svg+xml" } }),
		new Response(png, { headers: { "content-length": "4194305" } }),
		new Response(Buffer.concat([png, Buffer.alloc(4194304)])),
	])
		assert.equal(await fetchImage(`${root}img.png`, async () => response), undefined);
});
it("validates before each redirect and at the final URL, coalesces downloads and evicts oldest LRU bytes", async () => {
	let calls = 0;
	const fetcher = async () => {
		calls++;
		return new Response(png);
	};
	assert.equal(await fetchImage("https://localhost/a", fetcher), undefined);
	assert.equal(calls, 0);
	assert.equal(
		await fetchImage(`${root}img.png`, async () => {
			calls++;
			return Response.redirect("https://evil.test/a");
		}),
		undefined,
	);
	assert.equal(calls, 1);
	const final = Object.defineProperty(new Response(png), "url", { value: "https://evil.test/b" });
	assert.equal(await fetchImage(`${root}img.png`, async () => final), undefined);
	const cache = new ImageCache();
	await Promise.all([cache.get(root, fetcher), cache.get(root, fetcher)]);
	await cache.get(root, fetcher);
	assert.equal(calls, 2);
	for (let i = 0; i < 128; i++) await cache.get(`${root}${i}`, fetcher);
	assert.equal((await cache.get(root, fetcher))?.mime, "image/png");
	assert.equal(calls, 131);
});
it("limits README work to six workers, stops on throttling, respects retry-after and retries transient failures sooner", async () => {
	for (const status of [403, 429, 503]) {
		let calls = 0;
		const results: PreviewRecord[] = [];
		const deadline = await resolvePreviews(
			Array.from({ length: 50 }, (_, i) => `https://github.com/org/p${i}`),
			async () => {
				calls++;
				return new Response("", { status, headers: { "retry-after": "90" } });
			},
			() => 200,
			(r) => results.push(r),
		);
		assert.equal(calls, 6);
		assert.equal(deadline, 90200);
		assert.equal(results[0]?.expires, deadline);
	}
	const records: PreviewRecord[] = [];
	await resolvePreviews(
		["https://github.com/o/temp", "https://github.com/o/missing", "https://github.com/o/yes"],
		async (url) =>
			url.includes("/yes/")
				? new Response("![](test.png)")
				: new Response("", { status: url.includes("/temp/") ? 500 : 404 }),
		() => 0,
		(r) => records.push(r),
	);
	assert.deepEqual(
		records.map((r) => r.expires / 3600_000).sort((a, b) => a - b),
		[1, 72, 720],
	);
});
