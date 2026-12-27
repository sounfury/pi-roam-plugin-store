// Built-in catalog source definitions and the verified Official & Author (badlogic / Earendil) plugin snapshot.
// The server merges live GitHub discovery from `badlogic` and `earendil-works` on top of this snapshot so the
// Official & Author catalog works immediately offline or under GitHub rate limits while staying fresh online.

import type { CatalogEntry } from "./contract.ts";

/** Source ID for the built-in Official & Author catalog (Mario Zechner / badlogic & Earendil). */
export const OFFICIAL_SOURCE_ID = "official-author";

/** Source ID for the built-in Community Directory (`exomoon0/pi-roam-directory`). */
export const COMMUNITY_SOURCE_ID = "community-directory";

/** Raw JSON URL for `exomoon0/pi-roam-directory`. */
export const COMMUNITY_DIRECTORY_URL =
	"https://raw.githubusercontent.com/exomoon0/pi-roam-directory/main/data/plugins.json";

/** Display URL for the Official & Author source. */
export const OFFICIAL_SOURCE_URL = "https://github.com/badlogic";

/** GitHub endpoints probed when refreshing the Official & Author catalog. */
export const OFFICIAL_GITHUB_OWNERS = [
	{ owner: "badlogic", apiUrl: "https://api.github.com/users/badlogic/repos?sort=pushed&per_page=40" },
	{ owner: "earendil-works", apiUrl: "https://api.github.com/orgs/earendil-works/repos?sort=pushed&per_page=40" },
] as const;

/** Verified snapshot of official/author Pi Roam plugins published by Mario Zechner (`badlogic`). */
export const OFFICIAL_AUTHOR_SNAPSHOT: readonly CatalogEntry[] = [
	{
		id: "badlogic.approvals",
		name: "Bash approvals",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Approvals, Secrets & Sign-in",
		description: "Asks a person before the agent runs a bash command your rules don't allow.",
		repoUrl: "https://github.com/badlogic/pi-roam-approvals",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-roam-approvals",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-roam-approvals",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.1.0",
		notes: "Official author plugin: allow/ask/deny bash rules and Inbox approval workflow.",
		requires: [],
	},
	{
		id: "badlogic.automation",
		name: "Automation",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Automation & Scheduling",
		description:
			"Schedules that wake a session's agent on a timer: the agent sets them up, each run's input is the schedule's task, its answer the report.",
		repoUrl: "https://github.com/badlogic/pi-roam-automation",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-roam-automation",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-roam-automation",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.1.0",
		notes: "Official author plugin: timer schedules with agent tools and Coding rail Automations tab.",
		requires: ["pi.harness", "pi.sessions", "pi.coding"],
	},
	{
		id: "badlogic.discord",
		name: "Discord",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Messaging & Collaboration",
		description:
			"Discord in Pi, two things: a bot that answers people in Discord (each channel a session, each thread a subagent), and a connector with which your agents search and read Discord, and post once you confirmed.",
		repoUrl: "https://github.com/badlogic/pi-roam-discord",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-roam-discord",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-roam-discord",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.1.0",
		notes: "Official author plugin: Discord bot and agent connector bridged into Pi Roam.",
		requires: [],
	},
	{
		id: "badlogic.gondolin",
		name: "Gondolin sandboxes",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Sandboxes & Machines",
		description:
			"Gondolin sandboxes as machines: sessions' agents work inside a local Linux micro-VM, with the folders and network hosts you allow.",
		repoUrl: "https://github.com/badlogic/pi-roam-gondolin",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-roam-gondolin",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-roam-gondolin",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.1.0",
		notes: "Official author plugin: isolated local Linux micro-VM machines on This device.",
		requires: [],
	},
	{
		id: "badlogic.voice",
		name: "Voice mode",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Voice, Dictation & Media",
		description:
			"Talk to a session's agent by voice: a microphone button in every session's composer streams your speech to a speech service, each finished utterance is sent as your message, and the agent's answers are read aloud sentence by sentence. Talking over an answer stops it; saying \"stop\" also stops the agent.",
		repoUrl: "https://github.com/badlogic/pi-roam-voice",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-roam-voice",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-roam-voice",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.1.0",
		notes: "Official author plugin: bidirectional voice conversation mode.",
		requires: ["pi.harness", "pi.preferences", "pi.secrets", "pi.sessions", "pi.sign-in", "pi.transcript"],
	},
	{
		id: "demo.gamelab",
		name: "Game lab",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Fun & Games",
		description: "Children talk to a robot to make games. Parents can follow the conversation and manage the games.",
		repoUrl: "https://github.com/badlogic/pi-gamelab",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-gamelab",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-gamelab",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.1.0",
		notes: "Official author demo plugin: voice & robot workspace for creating HTML5 games.",
		requires: [
			"pi.chrome",
			"pi.harness",
			"pi.prompt",
			"pi.secrets",
			"pi.sessions",
			"pi.sign-in",
			"pi.tools",
			"pi.transcript",
		],
	},
	{
		id: "demo.build",
		name: "Build your Pi",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Notes, Learning & Onboarding",
		description:
			"A first-start walk-through that explains Pi's concepts by building the person's real Pi, one thing at a time.",
		repoUrl: "https://github.com/badlogic/pi-build-your-pi",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-build-your-pi",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-build-your-pi",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.1.0",
		notes: "Official author onboarding walkthrough plugin.",
		requires: [],
	},
	{
		id: "badlogic.public-address",
		name: "Public address",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Remote Access & Host Utilities",
		description:
			"The host names this Pi answers on besides localhost, such as the one a reverse proxy forwards to it. Set in the Public address thing at Pi.",
		repoUrl: "https://github.com/badlogic/pi-public-address",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-public-address",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-public-address",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.2.0",
		notes: "Official author plugin (note: Pi Roam also ships a built-in pi.public-address plugin).",
		requires: [],
	},
	{
		id: "rolandkakonyi.browser",
		name: "Pi Roam Browser (badlogic repo)",
		sourceId: OFFICIAL_SOURCE_ID,
		sourceKind: "official",
		category: "Search, Web & Browsing",
		description:
			"A Chromium browser beside Pi Roam conversations, with shared control, annotations and developer tools.",
		repoUrl: "https://github.com/badlogic/pi-roam-browser",
		demoUrl: "",
		installSource: "git:github.com/badlogic/pi-roam-browser",
		installCmd: "pi-roam plugin install git:github.com/badlogic/pi-roam-browser",
		installMode: "direct",
		authorName: "Mario Zechner (badlogic)",
		authorUrl: "https://github.com/badlogic",
		version: "0.1.0",
		notes: "Hosted under github.com/badlogic/pi-roam-browser (manifest id: rolandkakonyi.browser).",
		requires: ["pi.harness", "pi.sessions", "pi.transcript", "pi.files", "pi.environments"],
	},
];
