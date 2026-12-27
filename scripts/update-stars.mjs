#!/usr/bin/env node
// Generates public data/stars.json for Plugin Store users who do not have a local GitHub token configured.
// Uses GITHUB_TOKEN / GH_TOKEN (provided automatically by GitHub Actions) or `gh auth token` locally.
// Writes only public repository stargazer counts — never credentials or personal data.

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_PATH = path.join(ROOT, "data", "stars.json");
const COMMUNITY_URL = "https://raw.githubusercontent.com/exomoon0/pi-roam-directory/main/data/plugins.json";
const OFFICIAL_OWNERS = ["badlogic", "earendil-works"];

async function resolveToken() {
	const envToken = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
	if (envToken) return envToken;
	try {
		const { stdout } = await promisify(execFile)("gh", ["auth", "token"], { timeout: 5000, maxBuffer: 8192 });
		return stdout.trim() || undefined;
	} catch {
		return undefined;
	}
}

function extractGitHubRepo(raw) {
	if (typeof raw !== "string") return null;
	try {
		const url = new URL(raw.trim());
		if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") return null;
		const [owner, repoRaw] = url.pathname.split("/").filter(Boolean);
		if (!owner || !repoRaw) return null;
		const repo = repoRaw.replace(/\.git$/i, "");
		if (!/^[a-z0-9-]+$/i.test(owner) || !/^[a-z0-9._-]+$/i.test(repo)) return null;
		return `${owner.toLowerCase()}/${repo.toLowerCase()}`;
	} catch {
		return null;
	}
}

async function collectRepoKeys(token) {
	const keys = new Set();

	const dirRes = await fetch(COMMUNITY_URL, { headers: { Accept: "application/json" } });
	if (!dirRes.ok) throw new Error(`Failed to fetch community directory: HTTP ${dirRes.status}`);
	const dirJson = await dirRes.json();
	const items = Array.isArray(dirJson) ? dirJson : Array.isArray(dirJson?.plugins) ? dirJson.plugins : [];
	for (const item of items) {
		const key = extractGitHubRepo(item?.repo_url ?? item?.repoUrl ?? item?.repository ?? item?.url);
		if (key) keys.add(key);
	}

	// Include official author repositories as well.
	for (const owner of OFFICIAL_OWNERS) {
		try {
			const res = await fetch(`https://api.github.com/users/${owner}/repos?per_page=100`, {
				headers: {
					Accept: "application/vnd.github+json",
					Authorization: `Bearer ${token}`,
				},
			});
			if (!res.ok) continue;
			const repos = await res.json();
			if (!Array.isArray(repos)) continue;
			for (const r of repos) {
				if (typeof r?.full_name === "string" && /pi-roam|pi-/i.test(r.name ?? "")) {
					keys.add(r.full_name.toLowerCase());
				}
			}
		} catch {
			// Best-effort for official author repos.
		}
	}

	return [...keys].sort();
}

async function fetchAllStars(keys, token) {
	const stars = new Map();
	for (let i = 0; i < keys.length; i += 50) {
		const batch = keys.slice(i, i + 50);
		const fields = batch.map((key, idx) => {
			const [owner, name] = key.split("/");
			return `r${idx}: repository(owner: "${owner}", name: "${name}") { stargazerCount }`;
		});
		const res = await fetch("https://api.github.com/graphql", {
			method: "POST",
			redirect: "error",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ query: `query { ${fields.join("\n")} }` }),
		});
		if (!res.ok) {
			throw new Error(`GitHub GraphQL failed at batch ${i}: HTTP ${res.status}`);
		}
		const payload = await res.json();
		batch.forEach((key, idx) => {
			const count = payload?.data?.[`r${idx}`]?.stargazerCount;
			if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) {
				stars.set(key, count);
			}
		});
	}
	return stars;
}

const token = await resolveToken();
if (!token) {
	throw new Error("Missing GITHUB_TOKEN (or GH_TOKEN / gh auth token) to generate data/stars.json.");
}

const keys = await collectRepoKeys(token);
const starsMap = await fetchAllStars(keys, token);
if (starsMap.size === 0) {
	throw new Error("Refusing to write empty data/stars.json.");
}

let existingCount = 0;
try {
	const prev = JSON.parse(await readFile(OUTPUT_PATH, "utf8"));
	if (prev && typeof prev.stars === "object" && prev.stars !== null) {
		existingCount = Object.keys(prev.stars).length;
	}
} catch {
	// First run.
}

if (existingCount >= 50 && starsMap.size * 2 < existingCount) {
	throw new Error(`Refusing to shrink data/stars.json from ${existingCount} to ${starsMap.size} repos.`);
}

const sortedStars = Object.fromEntries([...starsMap.entries()].sort(([a], [b]) => a.localeCompare(b)));
await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
await writeFile(
	OUTPUT_PATH,
	`${JSON.stringify(
		{
			updatedAt: new Date().toISOString(),
			count: starsMap.size,
			stars: sortedStars,
		},
		null,
		"\t",
	)}\n`,
	"utf8",
);
console.log(`Wrote ${starsMap.size} repository star counts to ${OUTPUT_PATH}`);
