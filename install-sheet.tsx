// Safe install sheet for a Plugin Store item:
// - For GitHub subfolder plugins (`installMode === "subfolder"`), automatically sparse-clones just that subfolder
//   onto the Pi server via `StoreCatalog.prepareSubfolder`, then runs `ControlPlugins.lookUp` on the local folder.
// - For direct `npm:` / `git:` plugins, immediately runs `ControlPlugins.lookUp` for an inert preview.
// - Lets the owner inspect plugins & dependencies, confirm installation, and cleans up declined tickets on close.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { type Context, shownVersion } from "@earendil-works/pi-roam/v1";
import {
	type ControlPlugins,
	type InstallAnswer,
	outcomeUnsettled,
	type PreviewPlugin,
	recordFailed,
	type SourcePreview,
} from "@earendil-works/pi-roam/v1/control";
import {
	CheckRow,
	ErrorLine,
	InputRow,
	type PlainAccess,
	RowHeading,
	RowList,
	RowNote,
	SheetFrame,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { parseNpmSpec } from "./catalog-view.ts";
import type { CatalogEntry, StoreCatalog } from "./contract.ts";
import { explainInstallError } from "./install-error.ts";
import { messages, type StoreWords } from "./messages.ts";
import styles from "./store-app.module.css";

type ControlPlain = PlainAccess<typeof ControlPlugins>;
type CatalogPlain = PlainAccess<typeof StoreCatalog>;

/** Sheet that prepares subfolder plugins when needed, looks up the source, and lets the owner confirm installation. */
export function InstallSheet({
	entry,
	plugins,
	catalog,
	onClose,
}: {
	readonly entry: CatalogEntry;
	readonly plugins: ControlPlain;
	readonly catalog: CatalogPlain;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [sourceText, setSourceText] = useState(entry.installSource);
	const [looked, setLooked] = useState<{ readonly text: string; readonly preview: SourcePreview } | undefined>(
		undefined,
	);
	const [preparedInfo, setPreparedInfo] = useState<
		| {
				readonly repo: string;
				readonly subpath: string;
				readonly npmPackage?: string;
				readonly npmVersion?: string;
		  }
		| undefined
	>(undefined);
	const [preparedNpmInfo, setPreparedNpmInfo] = useState<
		{ readonly name: string; readonly version: string } | undefined
	>(undefined);
	const [leftOff, setLeftOff] = useState<ReadonlySet<string>>(() => new Set());
	const [trouble, setTrouble] = useState<string | undefined>(undefined);

	const prepareAction = useAction(catalog);
	const prepareNpmAction = useAction(catalog);
	const lookUp = useAction(plugins);
	const install = useAction(plugins);
	const cancelAction = useAction(plugins);

	const autoNpmTried = useRef<Set<string>>(new Set());

	const waitingTickets = useRef<Set<string>>(new Set());
	const dropTicket = useRef((_ticket: string) => {});
	useLayoutEffect(() => {
		dropTicket.current = (ticket) => {
			void cancelAction.overlap((ctx) => plugins.cancel({ ticket }, ctx));
		};
	});

	// Cancel any unconsumed preview tickets when the sheet unmounts.
	useEffect(() => {
		const waiting = waitingTickets.current;
		return () => {
			for (const ticket of waiting) dropTicket.current(ticket);
			waiting.clear();
		};
	}, []);

	const hasTreeSubfolder = /https:\/\/github\.com\/[^/]+\/[^/]+\/tree\/[^/]+\/.+/i.test(entry.repoUrl);

	const runPrepareNpmAndLookup = (rawSpec: string) => {
		const spec = rawSpec.trim();
		if (!parseNpmSpec(spec)) return;
		setTrouble(undefined);
		setLooked(undefined);
		setPreparedNpmInfo(undefined);
		void prepareNpmAction.run(async (ctx: Context) => {
			const prepared = await catalog.prepareNpmPackage({ spec }, ctx);
			setPreparedNpmInfo({ name: prepared.name, version: prepared.version });
			setSourceText(prepared.localPath);
			runLookup(prepared.localPath);
		});
	};

	const runLookup = (raw: string) => {
		const src = raw.trim();
		if (!src) return;
		setTrouble(undefined);
		setLeftOff(new Set());
		if (looked?.preview.kind === "ready") {
			const old = looked.preview.ticket;
			if (waitingTickets.current.delete(old)) dropTicket.current(old);
		}
		void lookUp.run(async (ctx: Context) => {
			const preview = await plugins.lookUp({ source: src }, ctx);
			if (preview.kind === "ready") waitingTickets.current.add(preview.ticket);
			if (
				(preview.kind === "refused" || preview.kind === "failed") &&
				explainInstallError(preview.why, t).isNpmUnavailable &&
				parseNpmSpec(src) !== null &&
				!autoNpmTried.current.has(src)
			) {
				autoNpmTried.current.add(src);
				setLooked({ text: src, preview });
				runPrepareNpmAndLookup(src);
				return;
			}
			setLooked({ text: src, preview });
		});
	};

	const runPrepareAndLookup = () => {
		if (!hasTreeSubfolder) return;
		setTrouble(undefined);
		setLooked(undefined);
		void prepareAction.run(async (ctx: Context) => {
			const prepared = await catalog.prepareSubfolder({ repoUrl: entry.repoUrl }, ctx);
			setPreparedInfo({
				repo: prepared.repo,
				subpath: prepared.subpath,
				npmPackage: prepared.npmPackage,
				npmVersion: prepared.npmVersion,
			});
			setSourceText(prepared.localPath);
			runLookup(prepared.localPath);
		});
	};

	// Auto-run on open: sparse-clone subfolder first for subfolder entries, otherwise look up directly.
	const autoRan = useRef(false);
	useEffect(() => {
		if (autoRan.current) return;
		autoRan.current = true;
		if (entry.installMode === "subfolder" && hasTreeSubfolder) {
			runPrepareAndLookup();
		} else if (entry.installSource.trim()) {
			runLookup(entry.installSource);
		}
	});

	const trimmed = sourceText.trim();
	const shown = looked !== undefined && looked.text === trimmed ? looked.preview : undefined;
	const errorInfo =
		shown?.kind === "refused" || shown?.kind === "failed" ? explainInstallError(shown.why, t) : undefined;
	const isNpmSource = parseNpmSpec(trimmed) !== null;
	const busy = prepareAction.pending || prepareNpmAction.pending || lookUp.pending;

	const confirmInstall = (preview: Extract<SourcePreview, { kind: "ready" }>) => {
		void install.run(async (ctx: Context) => {
			const turnOn = preview.offered.filter((name) => !leftOff.has(name));
			waitingTickets.current.delete(preview.ticket);
			const answer = await plugins.install({ ticket: preview.ticket, turnOn }, ctx);
			const err = formatInstallTrouble(answer, t);
			setTrouble(err);
			if (err === undefined) onClose();
		});
	};

	return (
		<SheetFrame onClose={onClose} title={`${t("installSheetTitle")}: ${entry.name}`}>
			<Stack gap="small">
				{entry.installMode === "subfolder" && hasTreeSubfolder ? (
					<div className={styles.hintBox}>
						<span>{t("installSubfolderHint")}</span>
						{preparedInfo !== undefined ? (
							<strong className="notranslate" translate="no">
								{preparedInfo.npmPackage && preparedInfo.npmVersion
									? t("preparedSubfolderNpm", preparedInfo.npmPackage, preparedInfo.npmVersion)
									: t("preparedSubfolder", preparedInfo.repo, preparedInfo.subpath)}
							</strong>
						) : null}
					</div>
				) : null}

				{preparedNpmInfo !== undefined ? (
					<div className={styles.hintBox}>
						<span>{t("npmFallbackHint")}</span>
						<strong className="notranslate" translate="no">
							{t("preparedNpm", preparedNpmInfo.name, preparedNpmInfo.version)}
						</strong>
					</div>
				) : null}

				<div className="notranslate" translate="no">
					<RowList>
						<InputRow
							label={t("installSourceLabel")}
							onChange={setSourceText}
							onSubmit={() => runLookup(sourceText)}
							placeholder={t("installSourceHint")}
							value={sourceText}
						/>
					</RowList>
				</div>

				{prepareAction.pending ? <RowNote>{t("preparingSubfolder")}</RowNote> : null}
				{prepareAction.error ? <InstallErrorCallout rawWhy={prepareAction.error} t={t} /> : null}
				{prepareNpmAction.pending ? <RowNote>{t("preparingNpm")}</RowNote> : null}
				{prepareNpmAction.error ? <InstallErrorCallout rawWhy={prepareNpmAction.error} t={t} /> : null}

				{shown?.kind === "ready" ? null : (
					<div className={styles.sheetButtons}>
						{errorInfo !== undefined && !prepareNpmAction.pending ? (
							<Button disabled>{t("cannotInstall")}</Button>
						) : null}
						{errorInfo?.isNoRootPlugin && hasTreeSubfolder && preparedInfo === undefined ? (
							<Button disabled={busy} onClick={runPrepareAndLookup}>
								{prepareAction.pending ? t("preparingSubfolder") : t("prepareSubfolderButton")}
							</Button>
						) : null}
						{errorInfo?.isNpmUnavailable && isNpmSource && !prepareNpmAction.pending ? (
							<Button disabled={busy} onClick={() => runPrepareNpmAndLookup(trimmed)}>
								{t("prepareNpmButton")}
							</Button>
						) : null}
						<Button
							disabled={busy || trimmed === ""}
							hierarchy={errorInfo !== undefined ? "secondary" : "primary"}
							onClick={() => runLookup(sourceText)}
						>
							{prepareAction.pending
								? t("preparingSubfolder")
								: prepareNpmAction.pending
									? t("preparingNpm")
									: lookUp.pending
										? t("lookingUp")
										: errorInfo !== undefined
											? t("retryLookup")
											: t("lookUp")}
						</Button>
						<Button hierarchy="tertiary" onClick={onClose}>
							{t("cancel")}
						</Button>
						<ErrorLine text={lookUp.error} />
					</div>
				)}

				{shown?.kind === "listed" ? <RowNote>{t("alreadyListed")}</RowNote> : null}
				{shown?.kind === "refused" || shown?.kind === "failed" ? (
					<InstallErrorCallout rawWhy={shown.why} t={t} />
				) : null}

				{shown?.kind === "ready" ? (
					<Stack gap="small">
						<Text className="notranslate" translate="no">
							{shownVersion(shown.artifact) === ""
								? shown.label
								: t("previewFrom", shown.label, shownVersion(shown.artifact))}
							{shown.pinned ? ` · ${t("previewPinned")}` : ""}
						</Text>

						<RowHeading>{t("previewPluginsHeading")}</RowHeading>
						<Stack gap="xSmall">
							{shown.plugins.map((p: PreviewPlugin) => (
								<div className={styles.previewPluginCard} key={p.name}>
									<strong>
										{p.title}{" "}
										<code className={`${styles.cardId} notranslate`} translate="no">
											({p.name} v{p.version})
										</code>
									</strong>
									<Text>{p.description}</Text>
									{p.requires.length > 0 ? (
										<span className={`${styles.cardId} notranslate`} translate="no">
											{t("detailsRequires")}: {p.requires.map((r) => `${r.name} [${r.state}]`).join(", ")}
										</span>
									) : null}
								</div>
							))}
						</Stack>

						{shown.offered.length > 0 ? (
							<>
								<RowHeading>{t("previewRequiresHeading")}</RowHeading>
								<RowList>
									{shown.offered.map((name) => (
										<CheckRow
											checked={!leftOff.has(name)}
											key={name}
											label={t("turnOnWith", name)}
											onChange={(checked) =>
												setLeftOff((prev) => {
													const next = new Set(prev);
													if (checked) next.delete(name);
													else next.add(name);
													return next;
												})
											}
										/>
									))}
								</RowList>
							</>
						) : null}

						{shown.warnings.map((w) => (
							<RowNote key={w}>{w}</RowNote>
						))}

						<div className={styles.sheetButtons}>
							<Button disabled={install.pending} onClick={() => confirmInstall(shown)}>
								{install.pending ? t("installing") : t("confirmInstall")}
							</Button>
							<Button hierarchy="tertiary" onClick={onClose}>
								{t("cancel")}
							</Button>
							<ErrorLine text={install.error ?? trouble} />
						</div>
					</Stack>
				) : null}
			</Stack>
		</SheetFrame>
	);
}

function InstallErrorCallout({ rawWhy, t }: { readonly rawWhy: string; readonly t: StoreWords }) {
	const info = explainInstallError(rawWhy, t);
	return (
		<div className={styles.errorBox} data-store-install-error="" role="alert">
			<span className={styles.errorBoxTitle}>{info.title}</span>
			<p className={styles.errorBoxDetail}>{info.detail}</p>
			<p className={`${styles.errorBoxRaw} notranslate`} translate="no">
				{t("rawDetailLabel")}: {info.raw}
			</p>
		</div>
	);
}

function formatInstallTrouble(answer: InstallAnswer, t: StoreWords): string | undefined {
	switch (answer.kind) {
		case "listed":
			return t("alreadyListed");
		case "refused":
		case "failed": {
			const info = explainInstallError(answer.why, t);
			return `${info.title} — ${info.detail}`;
		}
		case "installed": {
			const { outcome, rollout, switched } = answer;
			if (outcomeUnsettled(outcome)) return t("installPending", outcome.why);
			if (rollout.kind === "owed") return t("installOwed", rollout.why);
			if (rollout.kind === "applied" && rollout.record !== null && recordFailed(rollout.record)) {
				return t("installFailed", "rollout failed — check Plugins page for details");
			}
			if (switched !== null && switched.kind !== "delivered") {
				return t("installOwed", "some required plugins could not be enabled");
			}
			return undefined;
		}
	}
}
