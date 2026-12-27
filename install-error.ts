// Translates raw server refusal/failure strings from `pi.control.plugins` (`lookUp` / `install`) into
// localized, actionable title + detail messages while preserving the raw server string for debugging.

import type { StoreWords } from "./messages.ts";

export type LocalizedInstallError = {
	readonly title: string;
	readonly detail: string;
	readonly raw: string;
	readonly isNoRootPlugin: boolean;
	readonly isNpmUnavailable: boolean;
};

/** Classifies a raw `ControlPlugins` refusal/failure string into localized user-facing guidance. */
export function explainInstallError(why: string, t: StoreWords): LocalizedInstallError {
	const raw = why.trim();

	// 1. Pi Roam version range mismatch: "... needs Pi Roam ^1.11.0; this is 1.10.0"
	const versionMatch = raw.match(/needs Pi Roam\s+([^;]+);\s*this is\s+([^\s,]+)/i);
	if (versionMatch?.[1] && versionMatch[2]) {
		return {
			title: t("errVersionTitle"),
			detail: t("errVersionDetail", versionMatch[1].trim(), versionMatch[2].trim()),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// 2. Device policy refusal
	if (/not allowed by device policy/i.test(raw)) {
		return {
			title: t("errPolicyTitle"),
			detail: t("errPolicyDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// 3. Pi Roam runtime has no bundled npm
	if (/npm isn't available/i.test(raw)) {
		return {
			title: t("errNpmUnavailableTitle"),
			detail: t("errNpmUnavailableDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: true,
		};
	}

	// 4. Missing plugin.json / monorepo subfolder / not a plugin repo
	if (
		/no plugin found|list your plugins in chord\.plugins|holds no plugin|holds several repositories|plugin\.json is missing|a plugin is a folder with a plugin\.json|no package\.json or facet file/i.test(
			raw,
		)
	) {
		return {
			title: t("errNoPluginTitle"),
			detail: t("errNoPluginDetail"),
			raw,
			isNoRootPlugin: true,
			isNpmUnavailable: false,
		};
	}

	// 5. Already loaded from a local plugin root
	if (/is in a plugin folder|loaded from there already|holds a plugin folder/i.test(raw)) {
		return {
			title: t("errAlreadyLoadedTitle"),
			detail: t("errAlreadyLoadedDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// 6. Host-provided dependency listed in package.json or reserved plugin name
	if (/the host gives it|reserved for Pi Roam|a source may not configure npm/i.test(raw)) {
		return {
			title: t("errManifestTitle"),
			detail: t("errManifestDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// 7. Manifest vs plugin.ts mismatch or invalid plugin.json
	if (/plugin\.ts declares|plugin\.json:|two of its plugins are named/i.test(raw)) {
		return {
			title: t("errManifestTitle"),
			detail: t("errManifestDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// 8. Missing folder / branch / tag / tool
	if (/the folder isn't there|is no folder|no branch|no tag|has no HEAD|no version matches/i.test(raw)) {
		return {
			title: t("errTargetMissingTitle"),
			detail: t("errTargetMissingDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// 9. Dependency install failure during staging
	if (/installing its dependencies failed|npm install|ERESOLVE|ETARGET/i.test(raw)) {
		return {
			title: t("errDepsTitle"),
			detail: t("errDepsDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// 10. Expired lookup ticket
	if (/lookup is gone/i.test(raw)) {
		return {
			title: t("errExpiredTitle"),
			detail: t("errExpiredDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// 11. Network / repository / npm fetch errors
	if (
		/E404|404|not found|could not resolve|timed? ?out|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|authentication failed|permission denied|fetch failed|git .* failed|isn't installed on this computer/i.test(
			raw,
		)
	) {
		return {
			title: t("errFetchTitle"),
			detail: t("errFetchDetail"),
			raw,
			isNoRootPlugin: false,
			isNpmUnavailable: false,
		};
	}

	// Fallback
	return {
		title: t("errGenericTitle"),
		detail: t("errGenericDetail"),
		raw,
		isNoRootPlugin: false,
		isNpmUnavailable: false,
	};
}
