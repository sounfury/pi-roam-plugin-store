/** Restrict repository identities to a plain root or an explicit branch/subfolder. */
export function githubRepo(url: string) {
	const match =
		/^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9._-]+?)(?:\.git)?(?:\/tree\/([a-z0-9._-]+)(?:\/([a-z0-9._/-]+?))?)?\/?$/i.exec(
			url,
		);
	if (!match || !match[1] || !match[2]) return;
	const [, owner, repo, branch, subpath] = match;
	if ([repo, branch, ...(subpath?.split("/") ?? [])].some((x) => x === "" || x === "." || x === "..")) return;
	return { owner, repo, branch, subpath, key: `${owner}/${repo}`.toLowerCase() };
}
export function releasesUrl(url: string) {
	const ref = githubRepo(url);
	if (ref && !ref.branch) return `https://github.com/${ref.owner}/${ref.repo}/releases`;
}

export function retryAt(response: Response, now: number) {
	const retry = response.headers.get("retry-after")?.trim();
	const until = retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry ?? "");
	const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;
	const deadline = until > now ? until : reset > now ? reset : now + 3600_000;
	return Math.min(now + 24 * 3600_000, deadline);
}
