// Server-side helper that fetches an npm plugin package directly from registry.npmjs.org,
// verifies its integrity hash, safely extracts it into a local folder outside Pi's plugin roots,
// installs any runtime dependencies if needed, and returns the local folder path for `ControlPlugins.lookUp`.
// This enables installing `npm:` plugins on standalone Pi Roam builds that ship Node without bundled npm.

import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { access, lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FetchLike } from "./catalog-fetch.ts";
import { compareVersions, npmPackageKey, type ParsedNpmSpec, parseNpmSpec } from "./catalog-view.ts";

export { npmPackageKey, type ParsedNpmSpec, parseNpmSpec };

const execFileAsync = promisify(execFile);

const REGISTRY_ORIGIN = "https://registry.npmjs.org";
const PACKUMENT_TIMEOUT_MS = 20_000;
const TARBALL_TIMEOUT_MS = 30_000;
const TAR_TIMEOUT_MS = 30_000;
const NPM_TIMEOUT_MS = 90_000;
const PACKUMENT_MAX_BYTES = 16 * 1024 * 1024;
const TARBALL_MAX_BYTES = 32 * 1024 * 1024;

/** Result of preparing an npm package locally on the Pi server. */
export type PreparedNpmPackage = {
	readonly localPath: string;
	readonly name: string;
	readonly version: string;
	readonly installedDeps: boolean;
};

type PackumentVersion = {
	readonly name?: unknown;
	readonly version?: unknown;
	readonly dist?: {
		readonly tarball?: unknown;
		readonly integrity?: unknown;
		readonly shasum?: unknown;
	};
};

type Packument = {
	readonly name?: unknown;
	readonly "dist-tags"?: Record<string, unknown>;
	readonly versions?: Record<string, PackumentVersion>;
};

/** Default base directory where the Plugin Store keeps locally extracted npm plugin packages. */
export function defaultNpmBaseDir(): string {
	return path.join(os.homedir(), ".local", "share", "pi", "plugin-store-npm");
}

function parseSemverCore(v: string): readonly [number, number, number] | null {
	const match = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim());
	if (!match?.[1] || !match[2] || !match[3]) return null;
	return [Number.parseInt(match[1], 10), Number.parseInt(match[2], 10), Number.parseInt(match[3], 10)];
}

function matchesRange(version: string, spec: string): boolean {
	if (spec === "*" || spec === "x" || spec === "X") return !version.includes("-");
	if (version === spec) return true;
	const ver = parseSemverCore(version);
	if (!ver) return false;
	if (version.includes("-") && !spec.includes("-")) return false;

	if (spec.startsWith("^")) {
		const base = parseSemverCore(spec.slice(1));
		if (!base) return false;
		if (compareVersions(version, spec.slice(1)) < 0) return false;
		if (base[0] > 0) return ver[0] === base[0];
		if (base[1] > 0) return ver[0] === 0 && ver[1] === base[1];
		return ver[0] === 0 && ver[1] === 0 && ver[2] === base[2];
	}
	if (spec.startsWith("~")) {
		const base = parseSemverCore(spec.slice(1));
		if (!base) return false;
		if (compareVersions(version, spec.slice(1)) < 0) return false;
		return ver[0] === base[0] && ver[1] === base[1];
	}
	if (spec.startsWith(">=")) {
		return compareVersions(version, spec.slice(2)) >= 0;
	}
	return false;
}

/** Resolves a packument version entry matching `spec` (dist-tag, exact version, or basic SemVer range). */
export function resolvePackumentVersion(packument: Packument, spec: string): PackumentVersion | null {
	const versions = packument.versions;
	if (!versions || typeof versions !== "object") return null;

	const distTags = packument["dist-tags"];
	if (distTags && typeof distTags === "object" && typeof distTags[spec] === "string") {
		const tagged = versions[distTags[spec]];
		if (tagged) return tagged;
	}

	if (Object.hasOwn(versions, spec)) {
		return versions[spec] ?? null;
	}

	const matched = Object.keys(versions)
		.filter((v) => matchesRange(v, spec))
		.sort((a, b) => compareVersions(b, a));
	const best = matched[0];
	return best ? (versions[best] ?? null) : null;
}

function isAllowedTarballUrl(rawUrl: string): boolean {
	try {
		const u = new URL(rawUrl);
		return u.protocol === "https:" && u.hostname.toLowerCase() === "registry.npmjs.org";
	} catch {
		return false;
	}
}

async function readCappedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
	if (!response.body) {
		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.byteLength > maxBytes) throw new Error(`Response exceeded ${maxBytes} byte limit.`);
		return bytes;
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel().catch(() => undefined);
			throw new Error(`Response exceeded ${maxBytes} byte limit.`);
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
}

function verifyIntegrity(bytes: Uint8Array, integrity: unknown, shasum: unknown): void {
	if (typeof integrity === "string" && integrity.startsWith("sha512-")) {
		const expected = integrity.slice("sha512-".length).trim();
		const actual = createHash("sha512").update(bytes).digest("base64");
		if (actual !== expected) {
			throw new Error("Tarball integrity check failed (sha512 mismatch).");
		}
		return;
	}
	if (typeof shasum === "string" && /^[a-f0-9]{40}$/i.test(shasum.trim())) {
		const actual = createHash("sha1").update(bytes).digest("hex");
		if (actual.toLowerCase() !== shasum.trim().toLowerCase()) {
			throw new Error("Tarball integrity check failed (shasum mismatch).");
		}
		return;
	}
	throw new Error("Package metadata is missing a verifiable integrity hash.");
}

async function assertSafeTree(rootDir: string): Promise<void> {
	const rootReal = await realpath(rootDir);
	const walk = async (dir: string): Promise<void> => {
		const entries = await readdir(dir, { withFileTypes: true });
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			const st = await lstat(full);
			if (st.isSymbolicLink()) {
				throw new Error(`Refusing npm package containing symbolic link: ${path.relative(rootReal, full)}`);
			}
			if (st.isDirectory()) {
				await walk(full);
			}
		}
	};
	await walk(rootReal);
}

/** Per-package lock to avoid concurrent extractions into the same directory. */
const packageLocks = new Map<string, Promise<unknown>>();

function withPackageLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
	const previous = packageLocks.get(key) ?? Promise.resolve();
	const next = previous.catch(() => undefined).then(fn);
	const settled = next.then(
		() => undefined,
		() => undefined,
	);
	const cleanup = settled.then(() => {
		if (packageLocks.get(key) === cleanup) packageLocks.delete(key);
	});
	packageLocks.set(key, cleanup);
	return next;
}

/**
 * Downloads an npm package tarball directly from `registry.npmjs.org`, validates its integrity hash and contents,
 * extracts it into `baseDir/<pkgKey>`, installs runtime npm dependencies if declared, and returns the local path.
 */
export async function prepareNpmPackage(
	rawSpec: string,
	options?: {
		readonly baseDir?: string;
		readonly fetchImpl?: FetchLike;
	},
): Promise<PreparedNpmPackage> {
	const parsed = parseNpmSpec(rawSpec);
	if (!parsed) {
		throw new Error("Invalid npm plugin source: expected npm:<package>[@<version|tag>].");
	}
	const baseDir = options?.baseDir ?? defaultNpmBaseDir();
	const fetchImpl: FetchLike = options?.fetchImpl ?? fetch;
	const pkgKey = npmPackageKey(parsed.name);

	return withPackageLock(pkgKey, async () => {
		const encodedName = encodeURIComponent(parsed.name);
		const packumentUrl = `${REGISTRY_ORIGIN}/${encodedName}`;

		const packumentBytes = await fetchCapped(
			packumentUrl,
			PACKUMENT_TIMEOUT_MS,
			PACKUMENT_MAX_BYTES,
			{ Accept: "application/vnd.npm.install-v1+json, application/json" },
			fetchImpl,
		);
		let packument: Packument;
		try {
			packument = JSON.parse(new TextDecoder().decode(packumentBytes)) as Packument;
		} catch {
			throw new Error(`Invalid npm registry metadata for ${parsed.name}.`);
		}

		const target = resolvePackumentVersion(packument, parsed.spec);
		if (!target || typeof target.version !== "string") {
			throw new Error(`No version of ${parsed.name} matches "${parsed.spec}".`);
		}
		if (target.name !== parsed.name) {
			throw new Error(`Registry metadata mismatch: expected ${parsed.name}, got ${String(target.name)}.`);
		}
		const tarballUrl = typeof target.dist?.tarball === "string" ? target.dist.tarball : "";
		if (!isAllowedTarballUrl(tarballUrl)) {
			throw new Error(`Refusing non-registry tarball URL for ${parsed.name}@${target.version}.`);
		}

		const tarballBytes = await fetchCapped(
			tarballUrl,
			TARBALL_TIMEOUT_MS,
			TARBALL_MAX_BYTES,
			{ Accept: "application/octet-stream" },
			fetchImpl,
		);
		verifyIntegrity(tarballBytes, target.dist?.integrity, target.dist?.shasum);

		await mkdir(baseDir, { recursive: true });
		const nonce = randomBytes(6).toString("hex");
		const workDir = path.join(baseDir, `.tmp-${pkgKey}-${nonce}`);
		const stageDir = path.join(workDir, "pkg");
		const tgzPath = path.join(workDir, "package.tgz");
		const targetDir = path.join(baseDir, pkgKey);
		const backupDir = path.join(baseDir, `.bak-${pkgKey}-${nonce}`);

		try {
			await mkdir(stageDir, { recursive: true });
			await writeFile(tgzPath, tarballBytes);

			// Inspect tar entries before extracting to block path traversal or absolute paths.
			const { stdout: listing } = await execFileAsync("tar", ["-tzf", tgzPath], {
				timeout: TAR_TIMEOUT_MS,
				maxBuffer: 8 * 1024 * 1024,
			});
			for (const line of listing.split(/\r?\n/)) {
				const entry = line.trim();
				if (!entry) continue;
				if (entry.startsWith("/") || entry.includes("\\") || entry.includes("\0")) {
					throw new Error(`Refusing unsafe tarball entry path: ${entry}`);
				}
				const segments = entry.split("/");
				if (segments.some((s) => s === "..")) {
					throw new Error(`Refusing tarball entry escaping directory: ${entry}`);
				}
			}

			await execFileAsync(
				"tar",
				["-xzf", tgzPath, "--strip-components=1", "--no-same-owner", "--no-same-permissions", "-C", stageDir],
				{ timeout: TAR_TIMEOUT_MS },
			);

			await assertSafeTree(stageDir);

			if (!(await exists(path.join(stageDir, "plugin.json")))) {
				throw new Error(`No plugin.json found inside ${parsed.name}@${target.version}.`);
			}

			const installedDeps = await ensureRuntimeDependencies(stageDir);

			// Swap into targetDir safely with backup/rollback so an existing install isn't lost on error.
			const hadExisting = await exists(targetDir);
			if (hadExisting) {
				await rename(targetDir, backupDir);
			}
			try {
				await rename(stageDir, targetDir);
			} catch (swapErr) {
				if (hadExisting && (await exists(backupDir)) && !(await exists(targetDir))) {
					await rename(backupDir, targetDir).catch(() => undefined);
				}
				throw swapErr;
			}
			if (hadExisting) {
				await rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
			}

			const localPath = await realpath(targetDir);
			return {
				localPath,
				name: parsed.name,
				version: target.version,
				installedDeps,
			};
		} finally {
			await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
		}
	});
}

async function fetchCapped(
	url: string,
	timeoutMs: number,
	maxBytes: number,
	headers: Record<string, string>,
	fetchImpl: FetchLike,
): Promise<Uint8Array> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetchImpl(url, {
			headers: { "User-Agent": "pi-roam-plugin-store/0.2.0", ...headers },
			signal: controller.signal,
		});
		if (!res.ok) {
			throw new Error(`npm registry returned HTTP ${res.status} for ${url}`);
		}
		if (res.url && !isAllowedTarballUrl(res.url)) {
			throw new Error(`Refusing redirected URL outside registry.npmjs.org: ${res.url}`);
		}
		return await readCappedBytes(res, maxBytes);
	} finally {
		clearTimeout(timer);
	}
}

async function ensureRuntimeDependencies(pluginDir: string): Promise<boolean> {
	const pkgPath = path.join(pluginDir, "package.json");
	if (!(await exists(pkgPath))) return false;
	if (await exists(path.join(pluginDir, "node_modules"))) return false;

	let pkg: { dependencies?: Record<string, unknown> };
	try {
		pkg = JSON.parse(await readFile(pkgPath, "utf8")) as { dependencies?: Record<string, unknown> };
	} catch {
		return false;
	}
	const deps = pkg.dependencies ? Object.keys(pkg.dependencies) : [];
	if (deps.length === 0) return false;

	try {
		await execFileAsync("npm", ["install", "--omit=dev", "--ignore-scripts"], {
			cwd: pluginDir,
			timeout: NPM_TIMEOUT_MS,
			env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
		});
		return true;
	} catch (err) {
		const code = (err as { code?: string })?.code;
		if (code === "ENOENT") {
			throw new Error(
				`Package declares runtime dependencies (${deps.join(", ")}), which require npm on PATH to install.`,
			);
		}
		const stderr = (err as { stderr?: string })?.stderr?.trim();
		throw new Error(`Installing package runtime dependencies failed: ${stderr || String(err)}`);
	}
}

async function exists(p: string): Promise<boolean> {
	try {
		await access(p);
		return true;
	} catch {
		return false;
	}
}
