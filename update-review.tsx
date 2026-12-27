import { Button, Stack } from "@earendil-works/elanor-react";
import { type Artifact, shownVersion } from "@earendil-works/pi-roam/v1";
import {
	type ControlPlugins,
	outcomeUnsettled,
	recordFailed,
	type SourcesChanged,
} from "@earendil-works/pi-roam/v1/control";
import {
	ConfirmSheet,
	ErrorLine,
	type PlainAccess,
	RowNote,
	SheetFrame,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { UpdateSummary } from "./catalog-view.ts";
import type { StoreCatalog } from "./contract.ts";
import { messages, type StoreWords } from "./messages.ts";
import styles from "./store-app.module.css";

function artifactText(artifact: Artifact) {
	return artifact.kind === "dir"
		? artifact.path
		: artifact.kind === "npm"
			? `${artifact.name}@${artifact.version}`
			: `${shownVersion(artifact)} · ${artifact.commit}`;
}
export function changeNotice(answer: SourcesChanged, t: StoreWords) {
	for (const { outcome } of answer.sources) if (outcomeUnsettled(outcome)) return t("sourceIncomplete", outcome.why);
	if (answer.rollout.kind === "owed") return t("sourceIncomplete", answer.rollout.why);
	if (answer.rollout.kind === "applied" && answer.rollout.record && recordFailed(answer.rollout.record))
		return t("rolloutFailed");
	if (answer.restartNeeded) return t("restartNeeded");
	if (answer.neededBy.length) return t("stillNeeded", answer.neededBy.map((p) => p.plugin).join(", "));
	return answer.sources.length ? t("sourceDone") : t("sourceUnchanged");
}
export function UpdateReviewSheet({
	summary,
	plugins,
	catalog,
	onClose,
	focus,
}: {
	summary: UpdateSummary;
	plugins: PlainAccess<typeof ControlPlugins>;
	catalog: PlainAccess<typeof StoreCatalog>;
	onClose: () => void;
	focus: string;
}) {
	const { t } = useMessages(messages);
	const action = useAction(plugins);
	const [remove, setRemove] = useState<UpdateSummary["groups"][number] | undefined>();
	const [notice, setNotice] = useState("");
	const rows = (items: UpdateSummary["unlisted"]) => (
		<ul className={styles.comparisons}>
			{items.map((p) => (
				<li key={p.name}>
					<strong>{p.name}</strong>
					<span>{t("versionPair", p.local || "—", p.entry?.version || "—")}</span>
				</li>
			))}
		</ul>
	);
	const groups = focus
		? [...summary.groups].sort((a, b) => Number(b.source.source === focus) - Number(a.source.source === focus))
		: summary.groups;
	return (
		<SheetFrame title={t("reviewTitle")} onClose={onClose}>
			<Stack gap="small">
				<div className={styles.sheetButtons}>
					<Button
						disabled={action.pending}
						onClick={() =>
							void action.run(async (ctx) => {
								setNotice("");
								await plugins.checkUpdates({}, ctx);
								setNotice(t("checkedSources"));
							})
						}
					>
						{t("checkSources")}
					</Button>
				</div>
				<RowNote>{t("sourceImpact")}</RowNote>
				<output>{action.pending ? t("working") : notice}</output>
				<ErrorLine text={action.error} />
				{!groups.length && !summary.unlisted.length ? <RowNote>{t("noSources")}</RowNote> : null}
				{groups.map(({ source: s, plugins: items, hasUpdate, releases, sparse, managedNpm }) => {
					const result = s.update?.result;
					const blocked =
						result?.kind === "available" ? result.blocked : result?.kind === "blocked" ? result : null;
					return (
						<section className={styles.sourceRowCard} data-update-source={s.source} key={s.source}>
							<div className={styles.sourceRowHead}>
								<strong>{s.label}</strong>
								{hasUpdate ? (
									<span className={`${styles.badge} ${styles.badgeUpdate}`}>{t("stateUpdateAvailable")}</span>
								) : null}
							</div>
							<code className={styles.sourceRowUrl}>{s.source}</code>
							{rows(items)}
							{result?.kind === "available" ? (
								<RowNote>{t("nativeTarget", artifactText(result.to))}</RowNote>
							) : null}
							{blocked ? <RowNote>{t("sourceBlocked", artifactText(blocked.to), blocked.needs)}</RowNote> : null}
							{result?.kind === "failed" ? <ErrorLine text={result.why} /> : null}
							{s.pinned ? <RowNote>{t("previewPinned")}</RowNote> : null}
							{sparse ? <RowNote>{t("sparseImpact", sparse)}</RowNote> : null}
							{managedNpm ? <RowNote>{t("npmImpact", managedNpm)}</RowNote> : null}
							{releases.map((link) => (
								<a key={link} className={styles.repoLink} href={link} rel="noopener noreferrer" target="_blank">
									{t("releases")} · {new URL(link).pathname.slice(1, -9)}
								</a>
							))}
							<div className={styles.sheetButtons}>
								<Button
									hierarchy="secondary"
									disabled={
										action.pending ||
										s.state.kind === "working" ||
										result?.kind === "blocked" ||
										(s.pinned && result?.kind !== "available" && !sparse && !managedNpm)
									}
									onClick={() =>
										void action.run(async (ctx) => {
											setNotice("");
											if (sparse) {
												const prepared = await catalog.prepareSubfolder({ repoUrl: sparse }, ctx);
												if (`dir:${prepared.localPath}` !== s.source) {
													setNotice(t("cloneMismatch"));
													return;
												}
												const { seq } = await plugins.apply({}, ctx);
												setNotice(t("sparseDone", seq));
											} else if (managedNpm) {
												const prepared = await catalog.prepareNpmPackage({ spec: managedNpm }, ctx);
												if (`dir:${prepared.localPath}` !== s.source) {
													setNotice(t("cloneMismatch"));
													return;
												}
												const { seq } = await plugins.apply({}, ctx);
												setNotice(t("npmDone", prepared.name, prepared.version, seq));
											} else setNotice(changeNotice(await plugins.update({ source: s.source }, ctx), t));
										})
									}
								>
									{t("updateSource")}
								</Button>
								{s.listing.layer === "app" ? (
									<Button
										semantic="negative"
										hierarchy="tertiary"
										disabled={action.pending}
										onClick={() => setRemove(groups.find((g) => g.source === s))}
									>
										{t("removeInstalledSource")}
									</Button>
								) : null}
							</div>
						</section>
					);
				})}
				{summary.unlisted.length ? (
					<section className={styles.sourceRowCard}>
						<strong>{t("unlisted")}</strong>
						{rows(summary.unlisted)}
					</section>
				) : null}
				{remove ? (
					<ConfirmSheet
						danger
						act={t("remove")}
						title={t("confirmRemoveTitle")}
						text={t("confirmRemoveText", remove.source.label)}
						onClose={() => setRemove(undefined)}
						onConfirm={async (ctx) => {
							setNotice(changeNotice(await plugins.removeSource({ source: remove.source.source }, ctx), t));
						}}
					/>
				) : null}
			</Stack>
		</SheetFrame>
	);
}
