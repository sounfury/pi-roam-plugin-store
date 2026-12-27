import { NO_TIME, type PluginName, type PluginPath, type PluginSourceKey } from "@earendil-works/pi-roam/v1";
import type { PluginEntry, SourceRow } from "@earendil-works/pi-roam/v1/control";
export function installed(id: string, version = "1.0.0"): PluginEntry {
	return {
		root: `/pkg/${id}`,
		plugin: id as PluginPath,
		origin: "installed",
		manifest: { name: id as PluginName, title: id, version, description: "", icon: null },
		rootRequired: false,
		warnings: 0,
		needs: 0,
		state: { kind: "loaded" },
		switch: { kind: "free", on: true, from: "default" },
	};
}
export function source(key: string, plugins: string[], result?: NonNullable<SourceRow["update"]>["result"]): SourceRow {
	return {
		source: key as PluginSourceKey,
		label: `Source ${key}`,
		listing: { layer: "app", file: null, shadows: [] },
		running: null,
		wanted: null,
		repository: "suite",
		boundary: [],
		pinned: false,
		state: { kind: "ready" },
		plugins: plugins as PluginName[],
		update: result ? { checkedAt: NO_TIME, result } : null,
	};
}
