import type { PluginEntry, SourceRow } from "@earendil-works/pi-roam/v1/control";
import type { CatalogEntry } from "./contract.ts";
import { githubRepo, releasesUrl } from "./github.ts";

export const RENDER_PAGE_SIZE = 120;
export type SortOrder = "default" | "name" | "version" | "installed" | "stars";
export type StoreItem = Omit<CatalogEntry, "sourceKind" | "requires"> & {
	readonly requires: readonly string[];
	readonly originKind: CatalogEntry["sourceKind"] | "builtin" | "external";
	readonly sourceLabel: string;
	readonly key: string;
	readonly searchText: string;
	readonly catalogEntry?: CatalogEntry;
	readonly installedRow?: PluginEntry;
	readonly installedSource?: SourceRow;
	readonly hasUpdate: boolean;
};

function versionOf(raw: string) {
	const match =
		/^v?(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?(?:\.(0|[1-9]\d*))?(?:-([a-z0-9-]+(?:\.[a-z0-9-]+)*))?(?:\+[a-z0-9-]+(?:\.[a-z0-9-]+)*)?$/i.exec(
			raw.trim(),
		);
	if (!match) return;
	const pre = match[4]?.split(".");
	if (pre?.some((s) => /^0\d+$/.test(s))) return;
	return { core: [match[1]!, match[2] ?? "0", match[3] ?? "0"], pre };
}
function comparePart(a: string, b: string) {
	const an = /^\d+$/.test(a),
		bn = /^\d+$/.test(b);
	if (an !== bn) return an ? -1 : 1;
	if (an && a.length !== b.length) return a.length - b.length;
	return a === b ? 0 : a < b ? -1 : 1;
}
/** SemVer precedence with optional v and shortened numeric versions. Unknown versions sort last. */
export function compareVersions(a: string, b: string) {
	const x = versionOf(a),
		y = versionOf(b);
	if (!x || !y) return Number(!!x) - Number(!!y);
	for (let i = 0; i < 3; i++) {
		const diff = comparePart(x.core[i]!, y.core[i]!);
		if (diff) return diff;
	}
	if (!x.pre || !y.pre) return Number(!!y.pre) - Number(!!x.pre);
	for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
		const diff = comparePart(x.pre[i]!, y.pre[i]!);
		if (diff) return diff;
	}
	return x.pre.length - y.pre.length;
}
export function searchIndex(
	entry: Pick<StoreItem, "name" | "id" | "description" | "authorName" | "category" | "repoUrl">,
) {
	return [entry.name, entry.id, entry.description, entry.authorName, entry.category, entry.repoUrl]
		.join("\n")
		.toLowerCase();
}
const rank = { official: 0, custom: 1, community: 2, builtin: 3, external: 4 };
export function sortItems<
	T extends Pick<StoreItem, "originKind" | "name" | "installedRow" | "version" | "hasUpdate" | "stars">,
>(items: T[], order: SortOrder) {
	return items.sort((a, b) => {
		switch (order) {
			case "default":
				return rank[a.originKind] - rank[b.originKind];
			case "installed":
				return (
					Number(b.hasUpdate) - Number(a.hasUpdate) ||
					Number(!!b.installedRow) - Number(!!a.installedRow) ||
					a.name.localeCompare(b.name)
				);
			case "stars":
				return (b.stars ?? -1) - (a.stars ?? -1) || a.name.localeCompare(b.name);
			case "version":
				return compareVersions(b.version, a.version) || a.name.localeCompare(b.name);
			default:
				return a.name.localeCompare(b.name);
		}
	});
}

const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const SPECIFIER_RE = /^[A-Za-z0-9._^~>=<*+-]{1,64}$/;

/** Parsed `npm:<name>[@<spec>]` source (browser-safe). */
export type ParsedNpmSpec = {
	readonly name: string;
	readonly spec: string;
};

/** Strictly parses an `npm:<package>[@<version|tag|range>]` install source. */
export function parseNpmSpec(raw: string): ParsedNpmSpec | null {
	const trimmed = raw.trim();
	if (!/^npm:/i.test(trimmed)) return null;
	const body = trimmed.slice(4).trim();
	if (!body || body.includes("..") || body.includes("\\")) return null;

	let name: string;
	let spec = "latest";
	if (body.startsWith("@")) {
		const slash = body.indexOf("/");
		if (slash <= 1) return null;
		const at = body.indexOf("@", slash + 1);
		if (at > 0) {
			name = body.slice(0, at);
			spec = body.slice(at + 1);
		} else {
			name = body;
		}
	} else {
		const at = body.indexOf("@");
		if (at > 0) {
			name = body.slice(0, at);
			spec = body.slice(at + 1);
		} else {
			name = body;
		}
	}

	if (!PACKAGE_NAME_RE.test(name)) return null;
	if (!spec || !SPECIFIER_RE.test(spec)) return null;
	return { name, spec };
}

/** Deterministic, safe folder key for a validated npm package name. */
export function npmPackageKey(name: string): string {
	if (name.startsWith("@")) {
		const [scope, pkg] = name.slice(1).split("/", 2);
		return `_at_${scope}__${pkg}`;
	}
	return name;
}

/** Reverses `npmPackageKey` back to a validated npm package name, or null if malformed. */
export function decodeNpmPackageKey(key: string): string | null {
	let candidate = key;
	if (key.startsWith("_at_")) {
		const rest = key.slice(4);
		const sep = rest.indexOf("__");
		if (sep <= 0 || sep + 2 >= rest.length) return null;
		candidate = `@${rest.slice(0, sep)}/${rest.slice(sep + 2)}`;
	}
	const parsed = parseNpmSpec(`npm:${candidate}`);
	return parsed ? parsed.name : null;
}

export function managedNpmSpec(source: string, entry?: CatalogEntry) {
	if (!source.startsWith("dir:")) return undefined;
	const marker = "/plugin-store-npm/";
	const idx = source.lastIndexOf(marker);
	if (idx >= 0) {
		const key = source.slice(idx + marker.length).replace(/\/+$/, "");
		if (key && !key.includes("/")) {
			const decoded = decodeNpmPackageKey(key);
			if (decoded) return `npm:${decoded}`;
		}
	}
	if (!entry) return undefined;
	const parsed = parseNpmSpec(entry.installSource);
	if (!parsed) return undefined;
	return source.endsWith(`/plugin-store-npm/${npmPackageKey(parsed.name)}`) ? `npm:${parsed.name}` : undefined;
}

export function sparseRepo(source: string, entry: CatalogEntry) {
	const ref = githubRepo(entry.repoUrl);
	return source.startsWith("dir:") &&
		ref?.subpath &&
		source.endsWith(`/plugin-store-clones/${ref.owner}__${ref.repo}/${ref.subpath}`)
		? entry.repoUrl
		: undefined;
}
export function groupUpdates(
	sources: readonly SourceRow[],
	installed: ReadonlyMap<string, PluginEntry>,
	entries: readonly CatalogEntry[],
) {
	const catalog = new Map<string, CatalogEntry>();
	const updated = new Set<string>();
	const byPlugin = new Map<string, SourceRow>();
	for (const entry of entries) {
		const prev = catalog.get(entry.id);
		if (!prev || compareVersions(entry.version, prev.version) > 0) catalog.set(entry.id, entry);
	}
	for (const [name, row] of installed) {
		const local = row.manifest?.version;
		const listed = catalog.get(name)?.version;
		if (row.origin !== "earendil" && local && versionOf(local) && listed && compareVersions(listed, local) > 0)
			updated.add(name);
	}
	const plugin = (name: string) => ({
		name,
		local: installed.get(name)?.manifest?.version,
		entry: catalog.get(name),
		updated: updated.has(name),
	});
	const groups = sources
		.map((source) => {
			const available = source.update?.result.kind === "available";
			const releases = new Set<string>();
			const root = releasesUrl(
				source.running?.kind === "git"
					? source.running.url
					: source.source.replace(/^git:github\.com\//, "https://github.com/"),
			);
			if (root) releases.add(root);
			let sparse: string | undefined;
			let managedNpm: string | undefined = managedNpmSpec(source.source);
			const plugins = source.plugins.map((name) => {
				byPlugin.set(name, source);
				if (available) updated.add(name);
				const item = plugin(name);
				if (item.entry) {
					const link = releasesUrl(item.entry.repoUrl);
					if (link) releases.add(link);
					sparse ??= sparseRepo(source.source, item.entry);
					managedNpm ??= managedNpmSpec(source.source, item.entry);
				}
				return item;
			});
			return {
				source,
				plugins,
				releases: [...releases],
				sparse,
				managedNpm,
				hasUpdate: available || plugins.some((p) => p.updated),
			};
		})
		.sort((a, b) => Number(b.hasUpdate) - Number(a.hasUpdate));
	const unlisted = [...updated].filter((id) => !byPlugin.has(id)).map(plugin);
	const count = updated.size + groups.filter((g) => g.hasUpdate && !g.plugins.length).length;
	return { groups, updated, byPlugin, unlisted, count };
}
export type UpdateSummary = ReturnType<typeof groupUpdates>;
