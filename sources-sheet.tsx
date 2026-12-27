// Catalog Sources management sheet: inspect Official, Community, and Custom JSON catalog sources,
// toggle each source on/off, refresh individual sources, and add or remove custom JSON catalog URLs.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	DeleteIcon,
	ErrorLine,
	InputRow,
	type PlainAccess,
	RefreshIcon,
	RowHeading,
	RowList,
	RowNote,
	SheetFrame,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { CatalogSourceStatus, StoreCatalog } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./store-app.module.css";

type CatalogPlain = PlainAccess<typeof StoreCatalog>;

export function SourcesSheet({
	sources,
	refreshHours,
	catalog,
	onClose,
}: {
	readonly refreshHours: number;
	readonly sources: readonly CatalogSourceStatus[];
	readonly catalog: CatalogPlain;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [hours, setHours] = useState(String(refreshHours));
	const [label, setLabel] = useState("");
	const [url, setUrl] = useState("");
	const addAction = useAction(catalog);
	const mutateAction = useAction(catalog);

	const builtIn = sources.filter((s) => s.kind !== "custom");
	const custom = sources.filter((s) => s.kind === "custom");

	const handleAdd = () => {
		if (!label.trim() || !url.trim()) return;
		void addAction.run(async (ctx: Context) => {
			await catalog.addCustomSource({ label: label.trim(), url: url.trim() }, ctx);
			setLabel("");
			setUrl("");
		});
	};

	const renderSourceCard = (s: CatalogSourceStatus) => {
		const warning =
			s.error === "catalog-empty" ? t("emptyWarning") : s.error === "catalog-shrank" ? t("shrinkWarning") : s.error;
		const statusLabel =
			s.status === "loading"
				? t("sourceStatusLoading")
				: s.status === "error"
					? t("sourceStatusError", warning)
					: s.status === "ready"
						? t("sourceStatusReady", s.count)
						: t("sourceStatusIdle");

		return (
			<div className={styles.sourceRowCard} key={s.id}>
				<div className={styles.sourceRowHead}>
					<strong>{s.label}</strong>
					<span
						className={`${styles.badge} ${
							s.kind === "official"
								? styles.badgeOfficial
								: s.kind === "community"
									? styles.badgeCommunity
									: styles.badgeCustom
						}`}
					>
						{s.kind === "official"
							? t("badgeOfficial")
							: s.kind === "community"
								? t("badgeCommunity")
								: t("badgeCustom")}
					</span>
				</div>
				<span className={styles.sourceRowUrl}>{s.url}</span>
				<div className={styles.sourceRowFooter}>
					<Text>{statusLabel}</Text>
					<div className={styles.cardActionButtons}>
						<Button
							disabled={mutateAction.pending || !s.enabled}
							hierarchy="tertiary"
							onClick={() => void mutateAction.run((ctx) => catalog.refresh({ sourceId: s.id }, ctx))}
						>
							<RefreshIcon />
							{t("refreshSource")}
						</Button>
						<Button
							disabled={mutateAction.pending}
							hierarchy="secondary"
							onClick={() =>
								void mutateAction.run((ctx) => catalog.toggleSource({ id: s.id, enabled: !s.enabled }, ctx))
							}
						>
							{s.enabled ? t("turnOff") : t("turnOn")}
						</Button>
						{s.kind === "custom" ? (
							<Button
								disabled={mutateAction.pending}
								hierarchy="tertiary"
								semantic="negative"
								onClick={() => void mutateAction.run((ctx) => catalog.removeCustomSource({ id: s.id }, ctx))}
							>
								<DeleteIcon />
								{t("removeSource")}
							</Button>
						) : null}
					</div>
				</div>
				{s.status === "ready" && s.error ? <RowNote>{warning}</RowNote> : null}
			</div>
		);
	};

	return (
		<SheetFrame onClose={onClose} title={t("sourcesSheetTitle")}>
			<Stack gap="medium">
				<div className={styles.sheetButtons}>
					<label>
						{t("refreshHours")}{" "}
						<input
							type="number"
							min="1"
							max="168"
							step="1"
							value={hours}
							onChange={(e) => setHours(e.target.value)}
							className={styles.hours}
						/>
					</label>
					<Button
						hierarchy="secondary"
						disabled={
							mutateAction.pending ||
							!Number.isInteger(Number(hours)) ||
							Number(hours) < 1 ||
							Number(hours) > 168 ||
							Number(hours) === refreshHours
						}
						onClick={() => void mutateAction.run((ctx) => catalog.setRefreshHours({ hours: Number(hours) }, ctx))}
					>
						{t("saveInterval")}
					</Button>
				</div>
				<Stack gap="small">
					<RowHeading>{t("sourcesBuiltInHeading")}</RowHeading>
					{builtIn.map(renderSourceCard)}
				</Stack>

				<Stack gap="small">
					<RowHeading>{t("sourcesCustomHeading")}</RowHeading>
					{custom.length === 0 ? <RowNote>{t("sourcesNoneCustom")}</RowNote> : custom.map(renderSourceCard)}
				</Stack>

				<ErrorLine text={mutateAction.error} />

				<Stack gap="small">
					<RowHeading>{t("addSourceHeading")}</RowHeading>
					<RowNote>{t("addSourceHint")}</RowNote>
					<RowList>
						<InputRow
							label={t("addSourceLabel")}
							onChange={setLabel}
							placeholder={t("addSourceLabelPlaceholder")}
							value={label}
						/>
						<InputRow
							label={t("addSourceUrl")}
							onChange={setUrl}
							onSubmit={handleAdd}
							placeholder={t("addSourceUrlPlaceholder")}
							value={url}
						/>
					</RowList>
					<div className={styles.sheetButtons}>
						<Button disabled={addAction.pending || !label.trim() || !url.trim()} onClick={handleAdd}>
							<AddIcon />
							{addAction.pending ? t("addingSource") : t("addSourceButton")}
						</Button>
						<ErrorLine text={addAction.error} />
					</div>
				</Stack>
			</Stack>
		</SheetFrame>
	);
}
