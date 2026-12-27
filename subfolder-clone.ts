// Server-side helper that prepares a GitHub subfolder plugin (e.g. `https://github.com/owner/repo/tree/main/plugins/foo`)
// into a local sparse checkout outside Pi's plugin roots so `ControlPlugins.lookUp` and `install` can install it natively.

import { execFile } from "node:child_process";
import { access, mkdir, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FetchLike } from "./catalog-fetch.ts";
import { parseNpmSpec } from "./catalog-view.ts";
import { prepareNpmPackage } from "./npm-package.ts";

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 60_000;
const NPM_TIMEOUT_MS = 90_000;
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Parsed components of a GitHub `/tree/<branch>/<subpath>` URL. */
export type GitHubTreeTarget = {
	readonly owner: string;
	readonly repo: string;
	readonly branch: string;
	readonly subpath: string;
};

/** Result of preparing a GitHub subfolder plugin locally on the Pi server. */
export type PreparedSubfolder = {
	readonly localPath: string;
	readonly repo: string;
	readonly branch: string;
	readonly subpath: string;
	readonly installedDeps: boolean;
	readonly npmPackage?: string;
	readonly npmVersion?: string;
};

/** Options for `prepareGitHubSubfolder` (primarily for dependency injection in tests). */
export type PrepareSubfolderOptions = {
	readonly baseDir?: string;
	readonly npmBaseDir?: string;
	readonly fetchImpl?: FetchLike;
};

/** Parses and strictly validates a GitHub subfolder URL (`https://github.com/<owner>/<repo>/tree/<branch>/<subpath>`). */
export function parseGitHubTreeUrl(rawUrl: string): GitHubTreeTarget | null {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl.trim());
	} catch {
		return null;
	}
	if (
		parsed.protocol !== "https:" ||
		parsed.hostname.toLowerCase() !== "github.com" ||
		parsed.username ||
		parsed.password ||
		parsed.port
	)
		return null;

	const parts = parsed.pathname.split("/").filter(Boolean);
	// Expected: [owner, repo, "tree", branch, ...subpath]
	if (parts.length < 5 || parts[2] !== "tree") return null;

	const owner = parts[0] ?? "";
	const repo = (parts[1] ?? "").replace(/\.git$/, "");
	const branch = decodeURIComponent(parts[3] ?? "");
	if (!SAFE_SEGMENT.test(owner) || !SAFE_SEGMENT.test(repo)) return null;
	if (!branch || branch.startsWith("-") || branch.includes("..") || /[\s~^:?*[\]\\]/.test(branch)) return null;

	const rawSubSegments = parts.slice(4).map((seg) => decodeURIComponent(seg));
	const cleanSegments: string[] = [];
	for (const seg of rawSubSegments) {
		if (!seg || seg === "." || seg === ".." || seg.includes("/") || seg.includes("\\") || seg.includes("\0")) {
			return null;
		}
		cleanSegments.push(seg);
	}
	if (cleanSegments.length === 0) return null;

	return {
		owner,
		repo,
		branch,
		subpath: cleanSegments.join("/"),
	};
}

/** Per-repository lock to avoid concurrent git mutations in the same clone directory. */
const repoLocks = new Map<string, Promise<unknown>>();

function withRepoLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
	const previous = repoLocks.get(key) ?? Promise.resolve();
	const next = previous.catch(() => undefined).then(fn);
	const settled = next.finally(() => {
		if (repoLocks.get(key) === settled) repoLocks.delete(key);
	});
	repoLocks.set(key, settled);
	return settled;
}

/** Default base directory where the Plugin Store keeps sparse-cloned subfolder repositories. */
export function defaultCloneBaseDir(): string {
	return path.join(os.homedir(), ".local", "share", "pi", "plugin-store-clones");
}

const PREBUILD_SCRIPTS = ["prepack", "prepare", "prepublishOnly"] as const;
const IGNORED_MISSING_FILES = new Set(["changelog.md", "readme.md", "license", "license.md"]);

/**
 * Checks whether a sparse-cloned plugin subfolder declares a public npm package that relies on
 * pre-publish build artifacts (e.g. `prepack`/`prepare` scripts or entries in `files` missing from git).
 * Returns `npm:<name>` when an npm tarball should be preferred, or `null` otherwise.
 */
export async function detectPrepackedNpmSpec(pluginDir: string): Promise<string | null> {
	const pkgPath = path.join(pluginDir, "package.json");
	if (!(await exists(pkgPath))) return null;

	let pkg: {
		name?: unknown;
		private?: unknown;
		files?: unknown;
		scripts?: Record<string, unknown>;
	};
	try {
		pkg = JSON.parse(await readFile(pkgPath, "utf8")) as typeof pkg;
	} catch {
		return null;
	}

	if (pkg.private === true || typeof pkg.name !== "string") return null;
	const parsed = parseNpmSpec(`npm:${pkg.name.trim()}`);
	if (!parsed) return null;

	const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : undefined;
	const hasPrebuildScript = Boolean(
		scripts && PREBUILD_SCRIPTS.some((key) => typeof scripts[key] === "string" && scripts[key].trim().length > 0),
	);

	let hasMissingPackagedEntry = false;
	if (Array.isArray(pkg.files)) {
		for (const item of pkg.files) {
			if (typeof item !== "string") continue;
			const trimmed = item
				.trim()
				.replace(/^\.\/+/, "")
				.replace(/\/+$/, "");
			if (!trimmed || trimmed.startsWith("!") || /[*?[\]]/.test(trimmed) || trimmed.includes("..")) continue;
			if (IGNORED_MISSING_FILES.has(trimmed.toLowerCase())) continue;
			if (!(await exists(path.join(pluginDir, trimmed)))) {
				hasMissingPackagedEntry = true;
				break;
			}
		}
	}

	return hasPrebuildScript || hasMissingPackagedEntry ? `npm:${parsed.name}` : null;
}

/**
 * Shallow-clones (or updates) only the needed subfolder of a GitHub repository using `git sparse-checkout`,
 * validates that `plugin.json` is present inside the subfolder, installs runtime npm dependencies if needed,
 * and returns the absolute local folder path ready for `ControlPlugins.lookUp({ source })`.
 * If the subfolder declares a public npm package requiring pre-pack build artifacts and that package is
 * published on npm, it automatically downloads and verifies the published npm tarball instead.
 */
export async function prepareGitHubSubfolder(
	repoUrl: string,
	baseDirOrOptions: string | PrepareSubfolderOptions = defaultCloneBaseDir(),
): Promise<PreparedSubfolder> {
	const options: PrepareSubfolderOptions =
		typeof baseDirOrOptions === "string" ? { baseDir: baseDirOrOptions } : baseDirOrOptions;
	const baseDir = options.baseDir ?? defaultCloneBaseDir();
	const target = parseGitHubTreeUrl(repoUrl);
	if (target === null) {
		throw new Error(
			"Invalid GitHub subfolder URL: expected https://github.com/<owner>/<repo>/tree/<branch>/<subpath>",
		);
	}

	const repoKey = `${target.owner}__${target.repo}`;
	const cloneUrl = `https://github.com/${target.owner}/${target.repo}.git`;
	const repoDir = path.join(baseDir, repoKey);

	return withRepoLock(repoKey, async () => {
		await mkdir(baseDir, { recursive: true });
		const hasGit = await exists(path.join(repoDir, ".git"));

		if (!hasGit) {
			await rm(repoDir, { recursive: true, force: true });
			await runGit(
				[
					"clone",
					"--depth",
					"1",
					"--filter=blob:none",
					"--sparse",
					"--branch",
					target.branch,
					"--",
					cloneUrl,
					repoDir,
				],
				baseDir,
			);
			await runGit(["sparse-checkout", "set", "--cone", "--", target.subpath], repoDir);
		} else {
			await runGit(["sparse-checkout", "add", "--", target.subpath], repoDir);
			await runGit(["fetch", "--depth", "1", "origin", "--", target.branch], repoDir);
			await runGit(["checkout", "--force", "FETCH_HEAD"], repoDir);
		}

		const resolvedRepo = await realpath(repoDir);
		const candidateDir = path.resolve(resolvedRepo, target.subpath);
		if (!candidateDir.startsWith(`${resolvedRepo}${path.sep}`)) {
			throw new Error("Subfolder path escaped repository boundary.");
		}
		const resolvedSubdir = await realpath(candidateDir);
		if (!resolvedSubdir.startsWith(`${resolvedRepo}${path.sep}`)) {
			throw new Error("Resolved subfolder path escaped repository boundary.");
		}

		const manifestPath = path.join(resolvedSubdir, "plugin.json");
		if (!(await exists(manifestPath))) {
			throw new Error(`No plugin.json found inside ${target.owner}/${target.repo}/${target.subpath}`);
		}
		let expectedPluginName: string | undefined;
		try {
			const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as { name?: unknown };
			if (typeof manifest.name === "string" && manifest.name.trim().length > 0) {
				expectedPluginName = manifest.name.trim();
			}
		} catch {
			// Let ControlPlugins.lookUp surface any manifest parse error.
		}

		const prepackedSpec = await detectPrepackedNpmSpec(resolvedSubdir);
		if (prepackedSpec !== null) {
			try {
				const preparedNpm = await prepareNpmPackage(prepackedSpec, {
					baseDir: options.npmBaseDir,
					fetchImpl: options.fetchImpl,
				});
				if (expectedPluginName !== undefined) {
					const npmManifest = JSON.parse(
						await readFile(path.join(preparedNpm.localPath, "plugin.json"), "utf8"),
					) as { name?: unknown };
					if (npmManifest.name !== expectedPluginName) {
						throw new Error(
							`Published npm package ${preparedNpm.name} does not match plugin ${expectedPluginName}.`,
						);
					}
				}
				return {
					localPath: preparedNpm.localPath,
					repo: `${target.owner}/${target.repo}`,
					branch: target.branch,
					subpath: target.subpath,
					installedDeps: preparedNpm.installedDeps,
					npmPackage: preparedNpm.name,
					npmVersion: preparedNpm.version,
				};
			} catch {
				// Not published on npm, mismatched plugin id, or registry unreachable; fall back to sparse checkout.
			}
		}

		const installedDeps = await ensureRuntimeDependencies(resolvedSubdir);

		return {
			localPath: resolvedSubdir,
			repo: `${target.owner}/${target.repo}`,
			branch: target.branch,
			subpath: target.subpath,
			installedDeps,
		};
	});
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

	await execFileAsync("npm", ["install", "--omit=dev", "--ignore-scripts"], {
		cwd: pluginDir,
		timeout: NPM_TIMEOUT_MS,
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
	});
	return true;
}

async function runGit(args: readonly string[], cwd: string): Promise<void> {
	try {
		await execFileAsync("git", [...args], {
			cwd,
			timeout: GIT_TIMEOUT_MS,
			env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
		});
	} catch (err) {
		const stderr = (err as { stderr?: string })?.stderr?.trim();
		const msg = stderr || (err instanceof Error ? err.message : String(err));
		throw new Error(`git ${args[0]} failed: ${msg}`);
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
