import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { arr, checkValue, int, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { type FetchLike, fetchJsonCatalog, fetchOfficialCatalog } from "./catalog-fetch.ts";
import { CatalogEntry, type CatalogSourceStatus, type CustomSourceConfig, type PreviewKey } from "./contract.ts";
import { githubRepo } from "./github.ts";
import {
	COMMUNITY_DIRECTORY_URL,
	COMMUNITY_SOURCE_ID,
	OFFICIAL_AUTHOR_SNAPSHOT,
	OFFICIAL_SOURCE_ID,
	OFFICIAL_SOURCE_URL,
} from "./official-catalog.ts";
import { isPreviewUrl, type PreviewRecord, resolvePreviews } from "./preview-images.ts";
import { fetchStars, githubToken, type TokenProvider } from "./stars.ts";

const HOUR = 3600_000;
const Bucket = obj({ id: str(), url: str(), fetchedAt: int({ min: 0 }), entries: arr(CatalogEntry), warning: str() });
type Bucket = Static<typeof Bucket>;
const Star = obj({ key: str(), stars: int({ min: 0 }), checkedAt: int({ min: 0 }) });
const Preview = obj({ repoUrl: str(), url: str(), expires: int({ min: 0 }) });
export type CatalogOptions = {
	cachePath?: string | null;
	fetchImpl?: FetchLike;
	backgroundPreviews?: boolean;
	backgroundStars?: boolean;
	getToken?: TokenProvider;
	starsSnapshotUrl?: string | null;
	now?: () => number;
};
type Config = { customSources: readonly CustomSourceConfig[]; disabledIds: readonly string[]; refreshHours?: number };
export type Snapshot = {
	entries: CatalogEntry[];
	sources: CatalogSourceStatus[];
	refreshing: boolean;
	lastRefreshedAt: number;
};
export const defaultCachePath = () =>
	join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "pi", "local-plugin-store", "catalog-cache.json");

function sourcesOf(config: Config) {
	const builtins = [
		{
			id: OFFICIAL_SOURCE_ID,
			label: "Official & Author (badlogic / Earendil)",
			kind: "official",
			url: OFFICIAL_SOURCE_URL,
		},
		{
			id: COMMUNITY_SOURCE_ID,
			label: "Pi Roam Directory (exomoon0)",
			kind: "community",
			url: COMMUNITY_DIRECTORY_URL,
		},
	] as const;
	return [
		...builtins.map((s) => ({ ...s, enabled: !config.disabledIds.includes(s.id) })),
		...config.customSources.map((s) => ({ ...s, kind: "custom" as const })),
	];
}

/** One server-wide cache, independent of the number and lifetime of open store windows. */
export class CatalogCache {
	private readonly path: string | null;
	readonly fetchImpl: FetchLike;
	private readonly now: () => number;
	private buckets = new Map<string, Bucket>();
	private stars = new Map<string, Static<typeof Star>>();
	private previews = new Map<string, PreviewRecord>();
	readonly images = new Map<string, string>();
	private errors = new Map<string, string>();
	private fetching = new Map<string, Promise<void>>();
	private previewBackoff = 0;
	private starBackoff = 0;
	private saving = Promise.resolve();
	private loading?: Promise<void>;
	private config: Config = { customSources: [], disabledIds: [] };
	private controller = new AbortController();
	private timer?: NodeJS.Timeout;
	private previewJob?: Promise<void>;
	private starJob?: Promise<void>;
	private options: CatalogOptions;
	private publish: (state: Snapshot) => void;
	private publishLinks: (links: PreviewKey[]) => void;
	constructor(
		options: CatalogOptions = {},
		publish: (state: Snapshot) => void = () => {},
		publishLinks: (links: PreviewKey[]) => void = () => {},
	) {
		this.options = options;
		this.publish = publish;
		this.publishLinks = publishLinks;
		this.path = options.cachePath === undefined ? defaultCachePath() : options.cachePath;
		this.fetchImpl = options.fetchImpl ?? fetch;
		this.now = options.now ?? Date.now;
		this.buckets.set(OFFICIAL_SOURCE_ID, {
			id: OFFICIAL_SOURCE_ID,
			url: OFFICIAL_SOURCE_URL,
			fetchedAt: 0,
			entries: [...OFFICIAL_AUTHOR_SNAPSHOT],
			warning: "",
		});
	}
	private async restore() {
		if (!this.path) return;
		try {
			const data = JSON.parse(await readFile(this.path, "utf8"));
			if (data?.schema !== 1) return;
			const now = this.now();
			for (const b of data.sources ?? [])
				if (
					!checkValue(Bucket, b) &&
					b.entries.length &&
					b.fetchedAt <= now &&
					b.entries.every((e: CatalogEntry) => e.sourceId === b.id)
				)
					this.buckets.set(b.id, b);
			for (const s of data.stars ?? []) if (!checkValue(Star, s) && s.checkedAt <= now) this.stars.set(s.key, s);
			for (const p of data.previews ?? [])
				if (!checkValue(Preview, p) && p.expires <= now + 30 * 24 * HOUR && (!p.url || isPreviewUrl(p.url)))
					this.previews.set(p.repoUrl, p);
			const until = (n: number) => (Number.isSafeInteger(n) && n < now + 24 * HOUR ? n : 0);
			this.previewBackoff = until(data.previewBackoff);
			this.starBackoff = until(data.starBackoff);
		} catch {
			/* Missing or malformed cache is recoverable. */
		}
	}
	private persist() {
		const file = this.path;
		if (!file) return Promise.resolve();
		this.saving = this.saving.then(async () => {
			if (this.controller.signal.aborted) return;
			const tmp = `${file}.${randomUUID()}.tmp`;
			try {
				await mkdir(dirname(file), { recursive: true, mode: 0o700 });
				const data = {
					schema: 1,
					sources: [...this.buckets.values()],
					previews: [...this.previews.values()],
					stars: [...this.stars.values()],
					starBackoff: this.starBackoff,
					previewBackoff: this.previewBackoff,
				};
				await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
				if (!this.controller.signal.aborted) await rename(tmp, file);
				else await rm(tmp, { force: true });
			} catch {
				await rm(tmp, { force: true }).catch(() => {});
			}
		});
		return this.saving;
	}
	snapshot(): Snapshot {
		const entries: CatalogEntry[] = [];
		let lastRefreshedAt = 0;
		const sources = sourcesOf(this.config).map((s): CatalogSourceStatus => {
			const bucket = this.buckets.get(s.id);
			const fetchedAt = bucket?.fetchedAt ?? 0;
			lastRefreshedAt = Math.max(lastRefreshedAt, fetchedAt);
			if (s.enabled && bucket)
				for (const entry of bucket.entries) {
					const key = entry.stars === undefined && githubRepo(entry.repoUrl)?.key;
					const stars = key ? this.stars.get(key)?.stars : undefined;
					entries.push(stars === undefined ? entry : { ...entry, stars });
				}
			return {
				...s,
				count: bucket?.entries.length ?? 0,
				fetchedAt,
				status: this.fetching.has(s.id) ? "loading" : this.errors.has(s.id) ? "error" : bucket ? "ready" : "idle",
				error: this.errors.get(s.id) ?? bucket?.warning ?? "",
			};
		});
		return { entries, sources, lastRefreshedAt, refreshing: this.fetching.size > 0 };
	}
	private notify() {
		if (!this.controller.signal.aborted) this.publish(this.snapshot());
	}
	private links() {
		if (this.controller.signal.aborted) return;
		const links: PreviewKey[] = [];
		this.images.clear();
		for (const repoUrl of new Set(this.activeEntries().map((e) => e.repoUrl))) {
			const image = this.previews.get(repoUrl)?.url;
			if (!image) continue;
			const key = createHash("sha256").update(image).digest("hex");
			this.images.set(key, image);
			links.push({ repoUrl, key });
		}
		this.publishLinks(links);
	}
	private activeEntries() {
		return sourcesOf(this.config).flatMap((s) => (s.enabled ? (this.buckets.get(s.id)?.entries ?? []) : []));
	}
	async configure(config: Config) {
		this.loading ??= this.restore();
		await this.loading;
		this.config = config;
		const valid = new Map(sourcesOf(config).map((s) => [s.id, s]));
		let removed = false;
		for (const [id, b] of this.buckets)
			if (valid.get(id)?.url !== b.url || b.entries.some((e) => e.sourceKind !== valid.get(id)?.kind)) {
				this.buckets.delete(id);
				this.errors.delete(id);
				removed = true;
			}
		this.notify();
		this.links();
		if (removed) {
			this.prune();
			await this.persist();
		}
	}
	start() {
		if (this.timer) return;
		this.timer = setInterval(() => {
			void this.refresh(undefined, false).catch(() => {});
		}, HOUR / 2);
		this.timer.unref();
	}
	stop() {
		clearInterval(this.timer);
		this.controller.abort();
	}
	private get ttl() {
		return (this.config.refreshHours ?? 12) * HOUR;
	}
	async refresh(sourceId?: string, force = true) {
		if (this.controller.signal.aborted) return 0;
		const targets = sourcesOf(this.config).filter((s) => {
			const at = this.buckets.get(s.id)?.fetchedAt;
			return s.enabled && (!sourceId || s.id === sourceId) && (force || !at || this.now() - at >= this.ttl);
		});
		const work = targets.map((s) => {
			const pending = this.fetching.get(s.id);
			if (pending) return pending;
			const task = this.fetchSource(s).finally(() => {
				this.fetching.delete(s.id);
				this.notify();
			});
			this.fetching.set(s.id, task);
			return task;
		});
		if (work.length) this.notify();
		await Promise.all(work);
		if (this.controller.signal.aborted) return 0;
		this.prune();
		this.links();
		this.enrich();
		if (work.length) await this.persist();
		return targets.length;
	}
	private async fetchSource(s: ReturnType<typeof sourcesOf>[number]) {
		try {
			const { entries, warning } =
				s.kind === "official"
					? await fetchOfficialCatalog(this.fetchImpl)
					: { entries: await fetchJsonCatalog(s.url, s.id, s.kind, this.fetchImpl), warning: "" };
			if (!sourcesOf(this.config).some((x) => x.id === s.id && x.url === s.url)) return;
			const prev = this.buckets.get(s.id);
			const count = prev?.entries.length ?? 0;
			if (!entries.length || (count >= 50 && entries.length * 2 < count)) {
				this.errors.set(s.id, entries.length ? "catalog-shrank" : "catalog-empty");
				if (prev) this.buckets.set(s.id, { ...prev, warning: this.errors.get(s.id)! });
				return;
			}
			const fetchedAt = this.now();
			this.buckets.set(s.id, { id: s.id, url: s.url, entries, fetchedAt, warning });
			this.errors.delete(s.id);
			for (const e of entries) {
				const key = githubRepo(e.repoUrl)?.key;
				if (key && e.stars !== undefined) this.stars.set(key, { key, stars: e.stars, checkedAt: fetchedAt });
			}
		} catch (error) {
			this.errors.set(s.id, error instanceof Error ? error.message : String(error));
		}
	}
	private prune() {
		const repos = new Set([...this.buckets.values()].flatMap((b) => b.entries.map((e) => e.repoUrl)));
		const keys = new Set([...repos].map((url) => githubRepo(url)?.key));
		for (const url of this.previews.keys()) if (!repos.has(url)) this.previews.delete(url);
		for (const key of this.stars.keys()) if (!keys.has(key)) this.stars.delete(key);
	}
	private enrich() {
		const entries = this.activeEntries();
		const now = this.now();
		if (
			this.options.backgroundStars !== false &&
			(!this.options.fetchImpl || this.options.getToken) &&
			now >= this.starBackoff
		) {
			if (this.starJob) {
				this.starJob.then(() => this.enrichStars(this.activeEntries()));
			} else this.enrichStars(entries);
		}
		if (this.options.backgroundPreviews !== false && now >= this.previewBackoff) {
			if (this.previewJob) {
				this.previewJob.then(() => this.enrichPreviews(this.activeEntries()));
			} else this.enrichPreviews(entries);
		}
	}
	private enrichStars(entries: CatalogEntry[]) {
		if (this.starJob || this.controller.signal.aborted || this.now() < this.starBackoff) return;
		const keys = new Set<string>();
		for (const e of entries) {
			const key = githubRepo(e.repoUrl)?.key;
			if (!key || e.stars !== undefined) continue;
			const cached = this.stars.get(key);
			if (!cached || this.now() - cached.checkedAt >= this.ttl) keys.add(key);
		}
		if (!keys.size) return;
		this.starJob = fetchStars(
			keys,
			this.fetchImpl,
			this.options.getToken ?? githubToken,
			this.now,
			this.options.starsSnapshotUrl,
		)
			.then(async ({ stars, backoff }) => {
				this.starBackoff = backoff;
				for (const [key, count] of stars) this.stars.set(key, { key, stars: count, checkedAt: this.now() });
				this.prune();
				this.notify();
				await this.persist();
			})
			.finally(() => {
				this.starJob = undefined;
			});
	}
	private enrichPreviews(entries: CatalogEntry[]) {
		if (this.previewJob || this.controller.signal.aborted || this.now() < this.previewBackoff) return;
		const pending = [...new Set(entries.map((e) => e.repoUrl))].filter(
			(url) => githubRepo(url) && (this.previews.get(url)?.expires ?? 0) <= this.now(),
		);
		if (!pending.length) return;
		let count = 0;
		this.previewJob = resolvePreviews(
			pending,
			this.fetchImpl,
			this.now,
			(record) => {
				this.previews.set(record.repoUrl, record);
				if (++count % 60 === 0) {
					this.links();
					void this.persist();
				}
			},
			this.controller.signal,
		)
			.then(async (deadline) => {
				this.previewBackoff = deadline;
				this.prune();
				this.links();
				await this.persist();
			})
			.finally(() => {
				this.previewJob = undefined;
			});
	}
	async settled() {
		while (this.starJob || this.previewJob) await Promise.all([this.starJob, this.previewJob]);
		await this.saving;
	}
}
