// Web facet for `local.plugin-store`: registers the Plugin Store app on Home, adds a row in Settings → This Pi,
// binds the `⌘K` Open Plugin Store command, and contributes English & Simplified Chinese translations.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, command, DownloadIcon, PiSettings, pageHold } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { StoreApp } from "./contract.ts";
import { messages } from "./messages.ts";
import { pluginStorePlugin } from "./plugin.ts";
import { OpenPluginStore, StoreAppView, StoreCommandHold, StoreHomeTile, StoreSettingRow } from "./store-app.tsx";

export default defineFacet((_host, self) => {
	appView(self, {
		id: StoreApp,
		title: messages.message("appTitle"),
		icon: DownloadIcon,
		component: StoreAppView,
	});
	homePart(self, { slot: "tile", part: pluginStorePlugin.id("home-tile"), component: StoreHomeTile });
	self.contribute(PiSettings, [
		{ slot: "this-pi", part: pluginStorePlugin.id("store"), order: 12, component: StoreSettingRow },
	]);
	command(self, OpenPluginStore);
	pageHold(self, StoreCommandHold);
	self.contribute(Translations, messages.translations);
});
