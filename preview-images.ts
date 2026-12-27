// README image selection adapted from ndk.marketplace (MIT, see LICENSE.preview-images).
import type { FetchLike } from "./catalog-fetch.ts";
import { githubRepo, retryAt } from "./github.ts";

const RAW = "raw.githubusercontent.com";
const hosts = new Set([
	RAW,
	"github.com",
	"user-images.githubusercontent.com",
	"private-user-images.githubusercontent.com",
	"objects.githubusercontent.com",
]);
export function isPreviewUrl(raw: string, readme = false) {
	try {
		const url = new URL(raw);
		return (
			raw.length <= 4096 &&
			url.protocol === "https:" &&
			!url.username &&
			!url.password &&
			!url.port &&
			(readme ? url.hostname === RAW : hosts.has(url.hostname)) &&
			!/\.svgz?$/i.test(decodeURIComponent(url.pathname))
		);
	} catch {
		return false;
	}
}
const BADGE_HOSTS = ["shields.io", "badgen.net", "badge.fury.io", "codecov.io", "coveralls.io"];
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif"];
/** Extensionless image URLs are only trusted from GitHub's own attachment hosts. */
const EXTENSIONLESS_HOSTS = ["user-images.githubusercontent.com", "raw.githubusercontent.com", "github.com"];

function isSuitableImage(url: URL, alt: string, width: number | undefined, height: number | undefined): boolean {
	if (!isPreviewUrl(url.href)) return false;
	const host = url.hostname.toLowerCase();
	const path = url.pathname.toLowerCase();
	const filename = path.split("/").pop() ?? "";
	if (BADGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return false;
	if (host.includes("badge") || path.includes("/badge") || filename.startsWith("badge")) return false;
	if (/badge|shield/i.test(alt) || filename.includes("shield")) return false;
	// Logos and icons make poor card previews; the generated fallback tile looks better.
	if (/logo|icon/i.test(alt) || /(^|[-_.])(logo|icon)([-_.]|$)/.test(filename)) return false;
	if (width !== undefined && width < 120) return false;
	if (height !== undefined && height < 60) return false;
	// SVGs in READMEs are overwhelmingly badges and logos, not screenshots.
	if (path.endsWith(".svg")) return false;
	if (IMAGE_EXTENSIONS.some((ext) => path.endsWith(ext))) return true;
	const hasExtension = /\.[a-z0-9]{2,5}$/.test(filename);
	return !hasExtension && EXTENSIONLESS_HOSTS.includes(host);
}

function resolveImageUrl(raw: string, readmeUrl: string): URL | undefined {
	const cleaned = raw.replaceAll("&amp;", "&").trim();
	if (cleaned === "") return undefined;
	try {
		if (cleaned.startsWith("//")) return new URL(`https:${cleaned}`);
		if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned)) return new URL(cleaned);
		// Relative path: resolve against the README's raw URL and keep it inside the same repo,
		// so "../.." tricks cannot point the card at another repository's files.
		const resolved = new URL(cleaned, readmeUrl);
		const readme = new URL(readmeUrl);
		if (resolved.hostname !== "raw.githubusercontent.com") return undefined;
		const repoPrefix = readme.pathname.split("/").slice(0, 3).join("/");
		if (!resolved.pathname.startsWith(`${repoPrefix}/`)) return undefined;
		return resolved;
	} catch {
		return undefined;
	}
}

function attrValue(tag: string, name: string): string | undefined {
	const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
	return match?.[1] ?? match?.[2] ?? match?.[3];
}

function dimension(tag: string, name: string): number | undefined {
	const value = attrValue(tag, name);
	if (value === undefined) return undefined;
	const match = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(value.trim());
	return match?.[1] === undefined ? undefined : Number.parseFloat(match[1]);
}

/**
 * First suitable preview image in a README, as an https URL, or undefined.
 * Markdown images and HTML <img> tags are scanned in document order; badges, shields,
 * logos/icons, tiny images, and non-https URLs are skipped. Code fences are ignored.
 */
export function extractPreviewImage(markdown: string, readmeUrl: string): string | undefined {
	const text = markdown.replace(/^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)\s*$/gm, "");
	const pattern = /!\[([^\]\n]{0,512})\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)|<img\b[^>]{0,8192}>/gi;
	for (const match of text.matchAll(pattern)) {
		const isMarkdown = match[2] !== undefined;
		const raw = isMarkdown ? match[2] : attrValue(match[0], "src");
		if (raw === undefined) continue;
		const alt = isMarkdown ? (match[1] ?? "") : (attrValue(match[0], "alt") ?? "");
		const width = isMarkdown ? undefined : dimension(match[0], "width");
		const height = isMarkdown ? undefined : dimension(match[0], "height");
		const url = resolveImageUrl(raw, readmeUrl);
		if (url !== undefined && isSuitableImage(url, alt, width, height))
			return url.href.replace(
				/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//,
				"https://raw.githubusercontent.com/$1/",
			);
	}
	return undefined;
}

/** Check each hop before sending a request, and independently check the returned URL. */
async function download(url: string, fetchImpl: FetchLike, readme: boolean) {
	const signal = AbortSignal.timeout(9000);
	for (let hop = 0; hop <= 4 && isPreviewUrl(url, readme); hop++) {
		const response = await fetchImpl(url, { redirect: "manual", signal });
		const final = response.url || url;
		if (!isPreviewUrl(final, readme)) {
			await response.body?.cancel();
			break;
		}
		if (![301, 302, 303, 307, 308].includes(response.status)) return { response, final };
		await response.body?.cancel();
		const location = response.headers.get("location");
		if (!location) break;
		url = new URL(location, final).href;
	}
	throw new Error("Invalid preview address");
}
async function boundedBytes(response: Response, limit: number) {
	if (!response.body || Number(response.headers.get("content-length")) > limit) {
		await response.body?.cancel();
		return;
	}
	const chunks: Uint8Array[] = [];
	let total = 0;
	const reader = response.body.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.length;
		if (total > limit) {
			await reader.cancel();
			return;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks, total);
}
export function imageMime(data: Buffer) {
	if (data.length < 12) return;
	if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
	if (data[0] === 255 && data[1] === 216 && data[2] === 255) return "image/jpeg";
	if (/^GIF8[79]a/.test(data.toString("latin1", 0, 6))) return "image/gif";
	if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
	if (/^ftypavi[fs]$/.test(data.toString("latin1", 4, 12))) return "image/avif";
}
export async function fetchImage(url: string, fetchImpl: FetchLike) {
	try {
		const { response } = await download(url, fetchImpl, false);
		if (!response.ok || /svg/i.test(response.headers.get("content-type") ?? "")) {
			await response.body?.cancel();
			return;
		}
		const bytes = await boundedBytes(response, 4 * 1024 * 1024);
		const mime = bytes && imageMime(bytes);
		if (bytes && mime) return { bytes, mime };
	} catch {
		/* A bad image leaves the fallback visible. */
	}
}

type ImageResult = Awaited<ReturnType<typeof fetchImage>>;
export class ImageCache {
	private items = new Map<string, { image: ImageResult; expires: number }>();
	private running = new Map<string, Promise<ImageResult>>();
	private size = 0;
	async get(url: string, fetchImpl: FetchLike) {
		const cached = this.items.get(url);
		if (cached) {
			this.items.delete(url);
			if (cached.expires > Date.now()) {
				this.items.set(url, cached);
				return cached.image;
			}
			this.size -= cached.image?.bytes.length ?? 0;
		}
		const pending = this.running.get(url);
		if (pending) return pending;
		const task = fetchImage(url, fetchImpl);
		this.running.set(url, task);
		const image = await task;
		this.running.delete(url);
		this.items.set(url, { image, expires: Date.now() + (image ? 86400_000 : 600_000) });
		this.size += image?.bytes.length ?? 0;
		for (const [key, value] of this.items) {
			if (this.items.size <= 128 && this.size <= 32 * 1024 * 1024) break;
			this.size -= value.image?.bytes.length ?? 0;
			this.items.delete(key);
		}
		return image;
	}
}

export type PreviewRecord = { repoUrl: string; url: string; expires: number };
export async function resolvePreviews(
	repos: string[],
	fetchImpl: FetchLike,
	now: () => number,
	save: (record: PreviewRecord) => void,
	signal?: AbortSignal,
) {
	let backoff = 0;
	const memo = new Map<string, Promise<string | undefined>>();
	const scan = async (url: string) => {
		const { response, final } = await download(url, fetchImpl, true);
		if (!response.ok) {
			await response.body?.cancel();
			if ([403, 429].includes(response.status) || response.headers.has("retry-after"))
				backoff = Math.max(backoff, retryAt(response, now()));
			if (response.status === 404 || response.status === 410) return;
			throw new Error("README unavailable");
		}
		const bytes = await boundedBytes(response, 512 * 1024);
		if (bytes) return extractPreviewImage(bytes.toString(), final);
	};
	let cursor = 0;
	async function worker() {
		while (cursor < repos.length && !backoff && !signal?.aborted) {
			const repoUrl = repos[cursor++]!;
			const ref = githubRepo(repoUrl);
			if (!ref) continue;
			const base = `https://${RAW}/${ref.owner}/${ref.repo}`;
			const paths = ref.branch ? [...(ref.subpath ? [`${ref.branch}/${ref.subpath}`] : []), ref.branch] : ["HEAD"];
			let image: string | undefined;
			try {
				for (const path of paths) {
					if (backoff || signal?.aborted) return;
					const url = `${base}/${path}/README.md`;
					const pending = memo.get(url) ?? scan(url);
					memo.set(url, pending);
					image = await pending;
					if (image) break;
				}
				save({ repoUrl, url: image ?? "", expires: now() + (image ? 30 : 3) * 86400_000 });
			} catch {
				save({ repoUrl, url: "", expires: backoff || now() + 3600_000 });
			}
		}
	}
	await Promise.all(Array.from({ length: 6 }, worker));
	return backoff;
}
