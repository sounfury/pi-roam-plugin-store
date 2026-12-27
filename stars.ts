import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FetchLike } from "./catalog-fetch.ts";
import { retryAt } from "./github.ts";

export const PUBLIC_STARS_SNAPSHOT_URL =
	"https://raw.githubusercontent.com/sounfury/pi-roam-plugin-store/main/data/stars.json";

export type TokenProvider = () => Promise<string | undefined>;
export async function githubToken() {
	const token = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
	if (token) return token;
	try {
		return (await promisify(execFile)("gh", ["auth", "token"], { timeout: 3000, maxBuffer: 8192 })).stdout.trim();
	} catch {
		return undefined;
	}
}
export function starCount(value: unknown) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

async function fetchPublicStarsSnapshot(
	pending: readonly string[],
	fetchImpl: FetchLike,
	snapshotUrl: string,
	now: () => number,
) {
	const stars = new Map<string, number>();
	try {
		const response = await fetchImpl(snapshotUrl, {
			redirect: "error",
			headers: { Accept: "application/json" },
			signal: AbortSignal.timeout(10000),
		});
		if (!response.ok) return { stars, backoff: now() + 3600_000 };
		const body = (await response.json()) as { stars?: unknown } | Record<string, unknown>;
		const rawMap =
			body && typeof body === "object" && "stars" in body && body.stars && typeof body.stars === "object"
				? (body.stars as Record<string, unknown>)
				: body && typeof body === "object"
					? (body as Record<string, unknown>)
					: undefined;
		if (!rawMap) return { stars, backoff: now() + 3600_000 };
		const normalized = new Map<string, number>();
		for (const [k, v] of Object.entries(rawMap)) {
			const count = starCount(v);
			if (count !== undefined) normalized.set(k.toLowerCase(), count);
		}
		for (const key of pending) {
			const count = normalized.get(key.toLowerCase());
			if (count !== undefined) stars.set(key, count);
		}
		return { stars, backoff: 0 };
	} catch {
		return { stars, backoff: now() + 3600_000 };
	}
}

/** Keys are normalized by githubRepo. The token never accompanies a redirect or enters error data. */
export async function fetchStars(
	keys: Iterable<string>,
	fetchImpl: FetchLike,
	getToken: TokenProvider,
	now: () => number,
	snapshotUrl: string | null = PUBLIC_STARS_SNAPSHOT_URL,
) {
	const pending = [...new Set(keys)].filter((k) => /^[a-z0-9-]+\/[a-z0-9._-]+$/i.test(k));
	const stars = new Map<string, number>();
	let backoff = 0;
	if (!pending.length) return { stars, backoff };
	try {
		const token = await getToken();
		if (!token) {
			if (snapshotUrl) return await fetchPublicStarsSnapshot(pending, fetchImpl, snapshotUrl, now);
			return { stars, backoff: now() + 3600_000 };
		}
		for (let i = 0; i < pending.length; i += 50) {
			const batch = pending.slice(i, i + 50);
			const fields = batch.map((key, n) => {
				const [owner, name] = key.split("/");
				return `r${n}: repository(owner: "${owner}", name: "${name}") { stargazerCount }`;
			});
			const response = await fetchImpl("https://api.github.com/graphql", {
				method: "POST",
				redirect: "error",
				headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
				body: JSON.stringify({ query: `query { ${fields.join("\n")} }` }),
				signal: AbortSignal.timeout(10000),
			});
			if (!response.ok) {
				backoff = retryAt(response, now());
				break;
			}
			const result = (await response.json()) as {
				data?: Record<string, { stargazerCount?: unknown } | null>;
				errors?: { type?: string }[];
			};
			batch.forEach((key, n) => {
				const count = starCount(result.data?.[`r${n}`]?.stargazerCount);
				if (count !== undefined) stars.set(key, count);
			});
			if (
				!result.data ||
				result.errors?.some((e) => e.type === "RATE_LIMITED") ||
				response.headers.get("x-ratelimit-remaining") === "0"
			) {
				backoff = retryAt(response, now());
				break;
			}
		}
	} catch {
		backoff = now() + 3600_000;
	}
	return { stars, backoff };
}
