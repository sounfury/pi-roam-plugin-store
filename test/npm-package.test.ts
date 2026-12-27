import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { decodeNpmPackageKey, managedNpmSpec } from "../catalog-view.ts";
import { npmPackageKey, parseNpmSpec, prepareNpmPackage, resolvePackumentVersion } from "../npm-package.ts";
import { detectPrepackedNpmSpec } from "../subfolder-clone.ts";

const execFileAsync = promisify(execFile);

async function makeTarball(
	files: Record<string, string>,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; integrity: string }> {
	const dir = await mkdtemp(path.join(os.tmpdir(), "npm-tgz-"));
	try {
		const pkgRoot = path.join(dir, "package");
		await mkdir(pkgRoot, { recursive: true });
		for (const [rel, content] of Object.entries(files)) {
			const full = path.join(pkgRoot, rel);
			await mkdir(path.dirname(full), { recursive: true });
			await writeFile(full, content, "utf8");
		}
		const tgz = path.join(dir, "out.tgz");
		await execFileAsync("tar", ["-czf", tgz, "-C", dir, "package"]);
		const buf = await readFile(tgz);
		const bytes = new Uint8Array(new ArrayBuffer(buf.byteLength));
		bytes.set(buf);
		const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
		return { bytes, integrity };
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

describe("npm-package helpers", () => {
	it("parses scoped and unscoped npm specs strictly", () => {
		assert.deepEqual(parseNpmSpec("npm:@howaboua/pi-roam-suggestions"), {
			name: "@howaboua/pi-roam-suggestions",
			spec: "latest",
		});
		assert.deepEqual(parseNpmSpec("npm:@howaboua/pi-roam-suggestions@^0.1.0"), {
			name: "@howaboua/pi-roam-suggestions",
			spec: "^0.1.0",
		});
		assert.deepEqual(parseNpmSpec("npm:pi-roam-zh-plugin@1.2.3"), {
			name: "pi-roam-zh-plugin",
			spec: "1.2.3",
		});
		assert.equal(parseNpmSpec("git:github.com/a/b"), null);
		assert.equal(parseNpmSpec("npm:../evil"), null);
		assert.equal(parseNpmSpec("npm:pkg@bad spec"), null);
	});

	it("generates and decodes safe folder keys for scoped and unscoped packages", () => {
		assert.equal(npmPackageKey("@howaboua/pi-roam-suggestions"), "_at_howaboua__pi-roam-suggestions");
		assert.equal(npmPackageKey("pi-roam-zh-plugin"), "pi-roam-zh-plugin");
		assert.equal(decodeNpmPackageKey("_at_howaboua__pi-roam-cards"), "@howaboua/pi-roam-cards");
		assert.equal(decodeNpmPackageKey("pi-roam-zh-plugin"), "pi-roam-zh-plugin");
		assert.equal(decodeNpmPackageKey("_at_broken"), null);
		assert.equal(
			managedNpmSpec("dir:/home/me/.local/share/pi/plugin-store-npm/_at_howaboua__pi-roam-cards"),
			"npm:@howaboua/pi-roam-cards",
		);
		assert.equal(managedNpmSpec("dir:/home/me/.local/share/pi/plugin-store-clones/a__b/c"), undefined);
	});

	it("resolves dist-tags, exact versions, and basic semver ranges", () => {
		const packument = {
			name: "@howaboua/pi-roam-suggestions",
			"dist-tags": { latest: "0.2.1", next: "0.3.0-beta.1" },
			versions: {
				"0.1.0": { name: "@howaboua/pi-roam-suggestions", version: "0.1.0" },
				"0.2.0": { name: "@howaboua/pi-roam-suggestions", version: "0.2.0" },
				"0.2.1": { name: "@howaboua/pi-roam-suggestions", version: "0.2.1" },
				"0.3.0-beta.1": { name: "@howaboua/pi-roam-suggestions", version: "0.3.0-beta.1" },
			},
		};
		assert.equal(resolvePackumentVersion(packument, "latest")?.version, "0.2.1");
		assert.equal(resolvePackumentVersion(packument, "next")?.version, "0.3.0-beta.1");
		assert.equal(resolvePackumentVersion(packument, "0.1.0")?.version, "0.1.0");
		assert.equal(resolvePackumentVersion(packument, "^0.2.0")?.version, "0.2.1");
		assert.equal(resolvePackumentVersion(packument, "~0.2.0")?.version, "0.2.1");
		assert.equal(resolvePackumentVersion(packument, "^1.0.0"), null);
	});

	it("downloads, verifies sha512 integrity, extracts, and updates in place", async () => {
		const baseDir = await mkdtemp(path.join(os.tmpdir(), "store-npm-base-"));
		try {
			const v1 = await makeTarball({
				"plugin.json": JSON.stringify({ name: "howaboua.suggestions", version: "0.1.0", title: "Suggestions" }),
				"package.json": JSON.stringify({ name: "@howaboua/pi-roam-suggestions", version: "0.1.0" }),
				"shared/instructions.ts": "export const DEFAULT = 1;\n",
			});
			const v2 = await makeTarball({
				"plugin.json": JSON.stringify({ name: "howaboua.suggestions", version: "0.2.0", title: "Suggestions" }),
				"package.json": JSON.stringify({ name: "@howaboua/pi-roam-suggestions", version: "0.2.0" }),
				"shared/instructions.ts": "export const DEFAULT = 2;\n",
			});

			let latestVersion = "0.1.0";
			const mockFetch = async (url: string) => {
				if (url === "https://registry.npmjs.org/%40howaboua%2Fpi-roam-suggestions") {
					return new Response(
						JSON.stringify({
							name: "@howaboua/pi-roam-suggestions",
							"dist-tags": { latest: latestVersion },
							versions: {
								"0.1.0": {
									name: "@howaboua/pi-roam-suggestions",
									version: "0.1.0",
									dist: {
										tarball:
											"https://registry.npmjs.org/@howaboua/pi-roam-suggestions/-/pi-roam-suggestions-0.1.0.tgz",
										integrity: v1.integrity,
									},
								},
								"0.2.0": {
									name: "@howaboua/pi-roam-suggestions",
									version: "0.2.0",
									dist: {
										tarball:
											"https://registry.npmjs.org/@howaboua/pi-roam-suggestions/-/pi-roam-suggestions-0.2.0.tgz",
										integrity: v2.integrity,
									},
								},
							},
						}),
						{ status: 200 },
					);
				}
				if (url.endsWith("-0.1.0.tgz")) return new Response(v1.bytes, { status: 200 });
				if (url.endsWith("-0.2.0.tgz")) return new Response(v2.bytes, { status: 200 });
				return new Response("not found", { status: 404 });
			};

			const first = await prepareNpmPackage("npm:@howaboua/pi-roam-suggestions", { baseDir, fetchImpl: mockFetch });
			assert.equal(first.name, "@howaboua/pi-roam-suggestions");
			assert.equal(first.version, "0.1.0");
			assert.equal(first.installedDeps, false);
			assert.ok(first.localPath.endsWith("/_at_howaboua__pi-roam-suggestions"));
			assert.match(await readFile(path.join(first.localPath, "shared/instructions.ts"), "utf8"), /DEFAULT = 1/);

			// Update in place preserves localPath
			latestVersion = "0.2.0";
			const second = await prepareNpmPackage("npm:@howaboua/pi-roam-suggestions", { baseDir, fetchImpl: mockFetch });
			assert.equal(second.version, "0.2.0");
			assert.equal(second.localPath, first.localPath);
			assert.match(await readFile(path.join(second.localPath, "shared/instructions.ts"), "utf8"), /DEFAULT = 2/);
		} finally {
			await rm(baseDir, { recursive: true, force: true });
		}
	});

	it("rejects mismatched integrity hashes and missing plugin.json", async () => {
		const baseDir = await mkdtemp(path.join(os.tmpdir(), "store-npm-bad-"));
		try {
			const noManifest = await makeTarball({
				"package.json": JSON.stringify({ name: "demo-pkg", version: "1.0.0" }),
			});

			const badHashFetch = async (url: string) => {
				if (url === "https://registry.npmjs.org/demo-pkg") {
					return new Response(
						JSON.stringify({
							name: "demo-pkg",
							"dist-tags": { latest: "1.0.0" },
							versions: {
								"1.0.0": {
									name: "demo-pkg",
									version: "1.0.0",
									dist: {
										tarball: "https://registry.npmjs.org/demo-pkg/-/demo-pkg-1.0.0.tgz",
										integrity: "sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
									},
								},
							},
						}),
						{ status: 200 },
					);
				}
				return new Response(noManifest.bytes, { status: 200 });
			};
			await assert.rejects(
				() => prepareNpmPackage("npm:demo-pkg", { baseDir, fetchImpl: badHashFetch }),
				/integrity check failed/i,
			);

			const noManifestFetch = async (url: string) => {
				if (url === "https://registry.npmjs.org/demo-pkg") {
					return new Response(
						JSON.stringify({
							name: "demo-pkg",
							"dist-tags": { latest: "1.0.0" },
							versions: {
								"1.0.0": {
									name: "demo-pkg",
									version: "1.0.0",
									dist: {
										tarball: "https://registry.npmjs.org/demo-pkg/-/demo-pkg-1.0.0.tgz",
										integrity: noManifest.integrity,
									},
								},
							},
						}),
						{ status: 200 },
					);
				}
				return new Response(noManifest.bytes, { status: 200 });
			};
			await assert.rejects(
				() => prepareNpmPackage("npm:demo-pkg", { baseDir, fetchImpl: noManifestFetch }),
				/No plugin\.json found/i,
			);
		} finally {
			await rm(baseDir, { recursive: true, force: true });
		}
	});

	it("detects prepacked public npm packages in git subfolders while ignoring plain or private ones", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "prepack-detect-"));
		try {
			const withPrepack = path.join(dir, "with-prepack");
			await mkdir(withPrepack, { recursive: true });
			await writeFile(
				path.join(withPrepack, "package.json"),
				JSON.stringify({
					name: "@howaboua/pi-roam-cards",
					scripts: { prepack: "bun run sync:shared" },
				}),
			);
			assert.equal(await detectPrepackedNpmSpec(withPrepack), "npm:@howaboua/pi-roam-cards");

			const withMissingFiles = path.join(dir, "missing-files");
			await mkdir(withMissingFiles, { recursive: true });
			await writeFile(
				path.join(withMissingFiles, "package.json"),
				JSON.stringify({
					name: "acme-plugin",
					files: ["plugin.json", "shared"],
				}),
			);
			await writeFile(path.join(withMissingFiles, "plugin.json"), "{}");
			assert.equal(await detectPrepackedNpmSpec(withMissingFiles), "npm:acme-plugin");

			const plain = path.join(dir, "plain");
			await mkdir(plain, { recursive: true });
			await writeFile(
				path.join(plain, "package.json"),
				JSON.stringify({
					name: "plain-plugin",
					files: ["plugin.json", "README.md"],
				}),
			);
			await writeFile(path.join(plain, "plugin.json"), "{}");
			assert.equal(await detectPrepackedNpmSpec(plain), null);

			const priv = path.join(dir, "priv");
			await mkdir(priv, { recursive: true });
			await writeFile(
				path.join(priv, "package.json"),
				JSON.stringify({
					name: "private-plugin",
					private: true,
					scripts: { prepack: "node build.js" },
				}),
			);
			assert.equal(await detectPrepackedNpmSpec(priv), null);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
