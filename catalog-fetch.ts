// Pure, testable catalog fetchers and normalizers for the Plugin Store server.

import type { CatalogEntry, CatalogSourceKind, InstallMode } from "./contract.ts";
import { OFFICIAL_AUTHOR_SNAPSHOT, OFFICIAL_GITHUB_OWNERS, OFFICIAL_SOURCE_ID } from "./official-catalog.ts";
import { starCount } from "./stars.ts";

/** Fetch signature used by catalog fetchers (injectable for tests). */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = "pi-roam-plugin-store/0.2.0";

/** Normalizes an install command and repository URL into a `ControlPlugins.lookUp` source string. */
export function normalizeInstallSource(
	rawCmd: string,
	repoUrl: string,
): { installSource: string; installCmd: string; installMode: InstallMode } {
	const cmd = rawCmd.trim();
	const repo = repoUrl.trim();

	// 1. Direct `npm:<pkg>` token in install_cmd
	const npmMatch = cmd.match(/\bnpm:([^\s"'#]+)/i);
	if (npmMatch?.[1]) {
		const src = `npm:${npmMatch[1]}`;
		return { installSource: src, installCmd: cmd || `pi-roam plugin install ${src}`, installMode: "direct" };
	}

	// 2. Direct `git:<host>/<path>` token in install_cmd
	const gitMatch = cmd.match(/\bgit:([^\s"'#]+)/i);
	if (gitMatch?.[1]) {
		const src = `git:${gitMatch[1].replace(/\.git$/, "")}`;
		return { installSource: src, installCmd: cmd || `pi-roam plugin install ${src}`, installMode: "direct" };
	}

	// 3. Direct `https://github.com/<owner>/<repo>` in install_cmd (not a subfolder /tree/ URL)
	const cmdUrlMatch = cmd.match(/https?:\/\/github\.com\/([^/\s"'#]+)\/([^/\s"'#]+)/i);
	if (cmdUrlMatch?.[1] && cmdUrlMatch[2]) {
		const owner = cmdUrlMatch[1];
		const name = cmdUrlMatch[2].replace(/\.git$/, "");
		const src = `git:github.com/${owner}/${name}`;
		return { installSource: src, installCmd: cmd, installMode: "direct" };
	}

	// 4. Fallback to repository root on GitHub (monorepo or subfolder repo)
	const repoGhMatch = repo.match(/https?:\/\/github\.com\/([^/\s#?]+)\/([^/\s#?]+)/i);
	if (repoGhMatch?.[1] && repoGhMatch?.[2]) {
		const owner = repoGhMatch[1];
		const name = repoGhMatch[2].replace(/\.git$/, "");
		const src = `git:github.com/${owner}/${name}`;
		const isSubfolder = /\/tree\/[^/]+\/.+/i.test(repo);
		return {
			installSource: src,
			installCmd: cmd || `pi-roam plugin install ${src}`,
			installMode: isSubfolder ? "subfolder" : "direct",
		};
	}

	// 5. Generic git URL
	if (/^https?:\/\//i.test(repo)) {
		return {
			installSource: repo,
			installCmd: cmd || `pi-roam plugin install ${repo}`,
			installMode: "manual",
		};
	}

	return {
		installSource: cmd.replace(/^pi-roam\s+plugin\s+install\s+/i, "").trim(),
		installCmd: cmd,
		installMode: "manual",
	};
}

/** Extracts version string from notes like `"v0.1.0. ..."` when no explicit version field exists. */
function inferVersion(explicit: unknown, notes: string): string {
	if (typeof explicit === "string" && explicit.trim()) return explicit.trim().replace(/^v/i, "");
	const m = notes.match(/\bv(\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?)/i);
	return m?.[1] ?? "";
}

/** Extracts required plugin names from an explicit array or from `"Requires pi.a, pi.b."` in description/notes. */
function inferRequires(explicit: unknown, description: string, notes: string): string[] {
	if (Array.isArray(explicit)) {
		return explicit.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
	}
	const found = new Set<string>();
	for (const text of [description, notes]) {
		const m = text.match(/\bRequires\s+([a-z0-9._-]+(?:\s*,\s*[a-z0-9._-]+)*)/i);
		if (m?.[1]) {
			for (const part of m[1].split(",")) {
				const trimmed = part.trim().replace(/\.$/, "");
				if (trimmed.includes(".")) found.add(trimmed);
			}
		}
	}
	return [...found];
}

/** Parses a JSON catalog payload (array or `{ plugins: [...] }`) into normalized `CatalogEntry[]`. */
export function parseCatalogJson(raw: unknown, sourceId: string, sourceKind: CatalogSourceKind): CatalogEntry[] {
	let items: unknown[];
	if (Array.isArray(raw)) {
		items = raw;
	} else if (raw !== null && typeof raw === "object" && Array.isArray((raw as { plugins?: unknown }).plugins)) {
		items = (raw as { plugins: unknown[] }).plugins;
	} else {
		throw new Error("Catalog JSON must be an array or an object with a plugins array.");
	}

	const entries: CatalogEntry[] = [];
	const seen = new Set<string>();

	for (const item of items) {
		if (item === null || typeof item !== "object") continue;
		const r = item as Record<string, unknown>;
		const id = asString(r.id ?? r.plugin ?? r.name);
		const name = asString(r.title ?? r.name ?? r.id);
		if (!id && !name) continue;
		const resolvedId = id || name;
		const repoUrl = asString(r.repo_url ?? r.repoUrl ?? r.repository ?? r.url);
		const rawCmd = asString(r.install_cmd ?? r.installCmd ?? r.installSource ?? r.source);
		const dedupeKey = `${sourceId}:${resolvedId}:${repoUrl}`;
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);

		const description = asString(r.description ?? r.summary);
		const notes = asString(r.notes);
		const norm = normalizeInstallSource(rawCmd, repoUrl);
		const explicitInstallSource = asString(r.installSource);

		const stars = starCount(r.stars) ?? starCount(r.stargazers_count);
		entries.push({
			...(stars === undefined ? {} : { stars }),
			id: resolvedId,
			name: name || resolvedId,
			sourceId,
			sourceKind,
			category: asString(r.category) || "Community",
			description,
			repoUrl,
			demoUrl: asString(r.demo_url ?? r.demoUrl ?? r.homepage),
			installSource: explicitInstallSource || norm.installSource,
			installCmd: norm.installCmd,
			installMode: norm.installMode,
			authorName: asString(r.author_name ?? r.authorName ?? r.author),
			authorUrl: asString(r.author_github ?? r.authorUrl),
			version: inferVersion(r.version, notes),
			notes,
			requires: inferRequires(r.requires, description, notes),
		});
	}

	return entries;
}

/** Fetches and parses any HTTP(S) JSON catalog URL. */
export async function fetchJsonCatalog(
	url: string,
	sourceId: string,
	sourceKind: CatalogSourceKind,
	fetchImpl: FetchLike = fetch,
): Promise<CatalogEntry[]> {
	const response = await fetchWithTimeout(url, fetchImpl);
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
	}
	const data: unknown = await response.json();
	return parseCatalogJson(data, sourceId, sourceKind);
}

/** Infers a sensible category for dynamically discovered GitHub repos from name/description. */
function inferCategory(name: string, desc: string): string {
	const text = `${name} ${desc}`.toLowerCase();
	if (/discord|slack|telegram|chat|inbox|message/.test(text)) return "Messaging & Collaboration";
	if (/voice|speech|audio|dictat|media/.test(text)) return "Voice, Dictation & Media";
	if (/approv|secret|auth|sign-in|guard|policy/.test(text)) return "Approvals, Secrets & Sign-in";
	if (/sandbox|vm|gondolin|machine|ssh|docker/.test(text)) return "Sandboxes & Machines";
	if (/automat|schedul|cron|timer/.test(text)) return "Automation & Scheduling";
	if (/browser|web|search|fetch/.test(text)) return "Search, Web & Browsing";
	if (/game|fun|lab/.test(text)) return "Fun & Games";
	if (/address|proxy|tailscale|tunnel|remote/.test(text)) return "Remote Access & Host Utilities";
	if (/build|onboard|learn|note|doc/.test(text)) return "Notes, Learning & Onboarding";
	return "Official & Author";
}

type GhRepo = {
	readonly stargazers_count?: number;
	readonly full_name?: string;
	readonly name?: string;
	readonly default_branch?: string;
	readonly description?: string | null;
	readonly html_url?: string;
	readonly fork?: boolean;
	readonly pushed_at?: string;
	readonly owner?: { readonly login?: string; readonly html_url?: string };
};

type PluginManifest = {
	readonly name?: string;
	readonly title?: string;
	readonly version?: string;
	readonly description?: string;
	readonly requires?: unknown;
};

/**
 * Fetches live official/author plugins from GitHub (`badlogic` and `earendil-works`) and merges them with the
 * verified built-in snapshot. Never drops verified snapshot entries if GitHub rate-limits or is unreachable.
 */
export async function fetchOfficialCatalog(
	fetchImpl: FetchLike = fetch,
): Promise<{ entries: CatalogEntry[]; warning: string }> {
	const byRepo = new Map<string, CatalogEntry>();
	for (const entry of OFFICIAL_AUTHOR_SNAPSHOT) {
		byRepo.set(entry.repoUrl.toLowerCase(), entry);
	}

	const warnings: string[] = [];

	await Promise.all(
		OFFICIAL_GITHUB_OWNERS.map(async ({ owner, apiUrl }) => {
			try {
				const res = await fetchWithTimeout(apiUrl, fetchImpl);
				if (!res.ok) {
					warnings.push(`${owner}: HTTP ${res.status}`);
					return;
				}
				const repos = (await res.json()) as unknown;
				if (!Array.isArray(repos)) return;
				const candidates = (repos as GhRepo[]).filter(
					(r) =>
						!r.fork &&
						typeof r.full_name === "string" &&
						(/roam|pi-gamelab|pi-public-address|pi-build-your-pi/i.test(
							`${r.name ?? ""} ${r.description ?? ""}`,
						) ||
							byRepo.has((r.html_url ?? "").toLowerCase())),
				);

				await Promise.all(
					candidates.map(async (repo) => {
						const fullName = repo.full_name;
						if (!fullName) return;
						const stars = starCount(repo.stargazers_count);
						const repoUrl = repo.html_url || `https://github.com/${fullName}`;
						const existing = byRepo.get(repoUrl.toLowerCase());
						if (existing && stars !== undefined) byRepo.set(repoUrl.toLowerCase(), { ...existing, stars });
						const branch = repo.default_branch || "main";
						const manifestUrl = `https://raw.githubusercontent.com/${fullName}/${branch}/plugin.json`;
						try {
							const mRes = await fetchWithTimeout(manifestUrl, fetchImpl);
							if (!mRes.ok) return;
							const manifest = (await mRes.json()) as PluginManifest;
							if (!manifest || typeof manifest.name !== "string" || !manifest.name.trim()) return;

							const description =
								(typeof manifest.description === "string" && manifest.description.trim()) ||
								repo.description?.trim() ||
								existing?.description ||
								"";
							const installSource = `git:github.com/${fullName}`;
							byRepo.set(repoUrl.toLowerCase(), {
								...(stars === undefined ? {} : { stars }),
								id: manifest.name.trim(),
								name:
									(typeof manifest.title === "string" && manifest.title.trim()) ||
									existing?.name ||
									manifest.name.trim(),
								sourceId: OFFICIAL_SOURCE_ID,
								sourceKind: "official",
								category: existing?.category || inferCategory(manifest.name, description),
								description,
								repoUrl,
								demoUrl: existing?.demoUrl ?? "",
								installSource,
								installCmd: `pi-roam plugin install ${installSource}`,
								installMode: "direct",
								authorName:
									existing?.authorName ||
									(owner === "badlogic" ? "Mario Zechner (badlogic)" : (repo.owner?.login ?? owner)),
								authorUrl: repo.owner?.html_url || `https://github.com/${owner}`,
								version:
									(typeof manifest.version === "string" && manifest.version.trim()) || existing?.version || "",
								notes: existing?.notes || `Verified from ${fullName}/plugin.json on branch ${branch}.`,
								requires: inferRequires(manifest.requires, description, ""),
							});
						} catch {
							// Keep snapshot entry if individual manifest probe fails.
						}
					}),
				);
			} catch (err) {
				warnings.push(`${owner}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}),
	);

	const entries = [...byRepo.values()].sort((a, b) => a.name.localeCompare(b.name));
	return { entries, warning: warnings.join("; ") };
}

/** Validates an HTTP(S) URL for a custom catalog source. */
export function validateCatalogUrl(raw: string): string {
	const trimmed = raw.trim();
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error("Invalid URL: must start with https:// or http://");
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		throw new Error("Only https:// and http:// catalog URLs are supported.");
	}
	return parsed.toString();
}

async function fetchWithTimeout(url: string, fetchImpl: FetchLike): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
	try {
		return await fetchImpl(url, {
			signal: controller.signal,
			headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
		});
	} finally {
		clearTimeout(timer);
	}
}

function asString(val: unknown): string {
	return typeof val === "string" ? val.trim() : "";
}
