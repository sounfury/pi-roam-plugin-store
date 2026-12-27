// Unit tests for catalog parsing, source normalization, URL validation, and official catalog merging.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	fetchJsonCatalog,
	fetchOfficialCatalog,
	normalizeInstallSource,
	parseCatalogJson,
	validateCatalogUrl,
} from "../catalog-fetch.ts";
import { explainInstallError } from "../install-error.ts";
import { messages } from "../messages.ts";
import { COMMUNITY_SOURCE_ID, OFFICIAL_AUTHOR_SNAPSHOT } from "../official-catalog.ts";
import { parseGitHubTreeUrl } from "../subfolder-clone.ts";

describe("normalizeInstallSource", () => {
	it("extracts npm packages directly", () => {
		const res = normalizeInstallSource(
			"pi-roam plugin install npm:pi-roam-zh-plugin",
			"https://github.com/Howryann/pi-roam-zh-plugin",
		);
		assert.equal(res.installSource, "npm:pi-roam-zh-plugin");
		assert.equal(res.installMode, "direct");
	});

	it("extracts git:github.com sources directly", () => {
		const res = normalizeInstallSource(
			"pi-roam plugin install git:github.com/rolandkakonyi/pi-roam-device-link",
			"https://github.com/rolandkakonyi/pi-roam-device-link",
		);
		assert.equal(res.installSource, "git:github.com/rolandkakonyi/pi-roam-device-link");
		assert.equal(res.installMode, "direct");
	});

	it("normalizes direct GitHub HTTPS URLs to git:github.com", () => {
		const res = normalizeInstallSource(
			"pi-roam plugin install https://github.com/badlogic/pi-roam-approvals",
			"https://github.com/badlogic/pi-roam-approvals",
		);
		assert.equal(res.installSource, "git:github.com/badlogic/pi-roam-approvals");
		assert.equal(res.installMode, "direct");
	});

	it("marks monorepo subfolder clone commands as subfolder mode", () => {
		const res = normalizeInstallSource(
			'pi-roam plugin install "$PWD/plugins/cloudflare-access"  # from clone',
			"https://github.com/reta-ygs/pi-roam-plugins/tree/main/plugins/cloudflare-access",
		);
		assert.equal(res.installSource, "git:github.com/reta-ygs/pi-roam-plugins");
		assert.equal(res.installMode, "subfolder");
	});
});

describe("parseCatalogJson", () => {
	it("parses exomoon0/pi-roam-directory array format and infers version & requires", () => {
		const entries = parseCatalogJson(
			[
				{
					id: "demo.sample",
					name: "Sample Plugin",
					category: "Developer Tools",
					description: "Does something useful. Requires pi.harness, pi.sessions.",
					repo_url: "https://github.com/example/sample",
					install_cmd: "pi-roam plugin install git:github.com/example/sample",
					author_name: "Alice",
					author_github: "https://github.com/alice",
					notes: "v1.2.3. Verified community plugin.",
				},
			],
			COMMUNITY_SOURCE_ID,
			"community",
		);
		assert.equal(entries.length, 1);
		assert.equal(entries[0]?.id, "demo.sample");
		assert.equal(entries[0]?.version, "1.2.3");
		assert.deepEqual(entries[0]?.requires, ["pi.harness", "pi.sessions"]);
		assert.equal(entries[0]?.installSource, "git:github.com/example/sample");
	});

	it("accepts wrapped { plugins: [...] } objects", () => {
		const entries = parseCatalogJson(
			{
				plugins: [{ id: "acme.one", title: "One", repoUrl: "https://github.com/acme/one" }],
			},
			"custom-1",
			"custom",
		);
		assert.equal(entries.length, 1);
		assert.equal(entries[0]?.name, "One");
		assert.equal(entries[0]?.sourceKind, "custom");
	});

	it("rejects non-array payloads", () => {
		assert.throws(() => parseCatalogJson({ nope: true }, "custom-1", "custom"));
	});
});

describe("fetchOfficialCatalog & fetchJsonCatalog", () => {
	it("preserves built-in official snapshot even when GitHub API returns 403", async () => {
		const mockFetch = async () => new Response("rate limited", { status: 403 });
		const { entries, warning } = await fetchOfficialCatalog(mockFetch);
		assert.equal(entries.length, OFFICIAL_AUTHOR_SNAPSHOT.length);
		assert.ok(warning.includes("403"));
	});

	it("merges newly discovered author repos from GitHub API", async () => {
		const mockFetch = async (url: string) => {
			if (url.includes("/users/badlogic/repos")) {
				return new Response(
					JSON.stringify([
						{
							full_name: "badlogic/pi-roam-newtool",
							name: "pi-roam-newtool",
							default_branch: "main",
							description: "Brand new official plugin",
							html_url: "https://github.com/badlogic/pi-roam-newtool",
							fork: false,
							owner: { login: "badlogic", html_url: "https://github.com/badlogic" },
						},
					]),
					{ status: 200 },
				);
			}
			if (url.includes("badlogic/pi-roam-newtool/main/plugin.json")) {
				return new Response(
					JSON.stringify({
						name: "badlogic.newtool",
						title: "New Official Tool",
						version: "0.2.0",
						description: "Official new tool from Mario.",
					}),
					{ status: 200 },
				);
			}
			return new Response(JSON.stringify([]), { status: 200 });
		};
		const { entries, warning } = await fetchOfficialCatalog(mockFetch);
		assert.equal(warning, "");
		const added = entries.find((e) => e.id === "badlogic.newtool");
		assert.ok(added, "newly discovered author plugin should be included");
		assert.equal(added.version, "0.2.0");
		assert.equal(added.installSource, "git:github.com/badlogic/pi-roam-newtool");
	});

	it("validates custom catalog URLs", () => {
		assert.equal(validateCatalogUrl("https://example.com/plugins.json"), "https://example.com/plugins.json");
		assert.throws(() => validateCatalogUrl("file:///etc/passwd"));
		assert.throws(() => validateCatalogUrl("not a url"));
	});

	it("surfaces HTTP failures cleanly in fetchJsonCatalog", async () => {
		await assert.rejects(
			() =>
				fetchJsonCatalog(
					"https://example.com/bad.json",
					"c1",
					"custom",
					async () => new Response("", { status: 404 }),
				),
			/HTTP 404/,
		);
	});
});

describe("explainInstallError", () => {
	const tEn = messages.in(undefined);

	it("explains Pi Roam version mismatches clearly", () => {
		const res = explainInstallError(
			"git:github.com/badlogic/pi-roam-automation: badlogic-automation needs Pi Roam ^1.11.0; this is 1.10.0",
			tEn,
		);
		assert.equal(res.title, "Cannot install: Pi Roam version mismatch");
		assert.ok(res.detail.includes("^1.11.0"));
		assert.ok(res.detail.includes("1.10.0"));
	});

	it("explains missing root plugin.json and chord.plugins errors", () => {
		const res = explainInstallError(
			"git:github.com/Sawyer-Powell/systems: .: no plugin found: list your plugins in chord.plugins",
			tEn,
		);
		assert.equal(res.title, "Cannot install: no plugin found at source root");
		assert.equal(res.isNoRootPlugin, true);
		assert.ok(res.detail.includes("plugin.json"));
	});

	it("explains device policy refusals", () => {
		const res = explainInstallError("npm:foo: not allowed by device policy", tEn);
		assert.equal(res.title, "Cannot install: blocked by device policy");
	});
});

describe("parseGitHubTreeUrl", () => {
	it("parses valid GitHub subfolder tree URLs", () => {
		const parsed = parseGitHubTreeUrl(
			"https://github.com/Sawyer-Powell/systems/tree/main/pi-roam/plugins/session-names",
		);
		assert.deepEqual(parsed, {
			owner: "Sawyer-Powell",
			repo: "systems",
			branch: "main",
			subpath: "pi-roam/plugins/session-names",
		});
	});

	it("rejects path traversal and non-GitHub URLs", () => {
		assert.equal(parseGitHubTreeUrl("https://github.com/a/b/tree/main/../../etc"), null);
		assert.equal(parseGitHubTreeUrl("https://gitlab.com/a/b/tree/main/plugins/x"), null);
		assert.equal(parseGitHubTreeUrl("https://github.com/a/b"), null);
	});
});
