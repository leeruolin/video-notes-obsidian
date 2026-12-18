import { App, Component, MarkdownRenderer, Modal, Notice, normalizePath, setIcon } from "obsidian";
import type VideoNotesPlugin from "./main";
import {
	addDaysToKey,
	formatLearningDuration,
	generateLearningReport,
	learningReportBlock,
	localDateKey,
	normaliseLearningReportFolder,
	rangeDisplayLabel,
	resolveLearningRange,
	type LearningPeriod,
	type LearningRange,
	type LearningReport,
	type LearningReportRequest,
} from "./learning";

const PERIOD_TABS: Array<{ period: LearningPeriod; label: string; nav: string }> = [
	{ period: "day", label: "日报", nav: "日" },
	{ period: "week", label: "周报", nav: "周" },
	{ period: "month", label: "月报", nav: "月" },
	{ period: "custom", label: "自定义", nav: "" },
];

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	return typeof error === "string" ? error : String(error);
}

function isEditableTarget(target: EventTarget | null): boolean {
	return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

/**
 * Report browser: all report content is deterministic Markdown from the
 * playback records. No API key, model call or note content is involved.
 */
export class VideoNotesLearningReportModal extends Modal {
	private period: LearningPeriod;
	private anchor: string;
	private customFrom: string;
	private customTo: string;
	private previewComponent: Component | null = null;
	private report: LearningReport | null = null;
	private previewEl: HTMLElement | null = null;
	private saveButtonEl: HTMLButtonElement | null = null;
	private statusEl: HTMLElement | null = null;
	private periodLabelEl: HTMLElement | null = null;
	private anchorInputEl: HTMLInputElement | null = null;
	private customFromEl: HTMLInputElement | null = null;
	private customToEl: HTMLInputElement | null = null;

	constructor(app: App, private readonly plugin: VideoNotesPlugin, period: LearningPeriod = "day") {
		super(app);
		this.period = period;
		this.anchor = localDateKey(Date.now());
		this.customFrom = addDaysToKey(this.anchor, -6);
		this.customTo = this.anchor;
	}

	async onOpen(): Promise<void> {
		this.modalEl.addClass("vn-report-modal");
		this.contentEl.addClass("vn-report-root");
		this.render();
		this.modalEl.addEventListener("keydown", (event: KeyboardEvent) => {
			if (!isEditableTarget(event.target) && event.key === "Escape") this.close();
		});
	}

	onClose(): void {
		this.previewComponent?.unload();
		this.previewComponent = null;
		this.contentEl.empty();
		this.plugin.learningReportModalClosed(this);
	}

	setPeriod(period: LearningPeriod): void {
		this.period = period;
		if (this.previewEl) this.render();
	}

	focus(): void {
		if (this.previewEl) this.previewEl.focus();
	}

	private currentRequest(): LearningReportRequest {
		return this.period === "custom"
			? { period: this.period, from: this.customFrom, to: this.customTo }
			: { period: this.period, anchor: this.anchor };
	}

	private currentRange(): LearningRange | null {
		try {
			return resolveLearningRange(this.currentRequest());
		} catch {
			return null;
		}
	}

	private moveAnchor(amount: number): void {
		if (this.period === "day") this.anchor = addDaysToKey(this.anchor, amount);
		else if (this.period === "week") this.anchor = addDaysToKey(this.anchor, amount * 7);
		else if (this.period === "month") {
			const date = new Date(`${this.anchor}T12:00:00`);
			date.setDate(1);
			date.setMonth(date.getMonth() + amount);
			this.anchor = localDateKey(date.getTime());
		}
		this.render();
	}

	private clearRenderComponent(): void {
		this.previewComponent?.unload();
		this.previewComponent = null;
	}

	private render(): void {
		this.clearRenderComponent();
		this.contentEl.empty();
		const shell = this.contentEl.createDiv({ cls: "vn-report-shell" });

		const header = shell.createDiv({ cls: "vn-report-header" });
		const heading = header.createDiv({ cls: "vn-report-heading" });
		const mark = heading.createSpan({ cls: "vn-report-mark" });
		setIcon(mark, "calendar-days");
		const headingCopy = heading.createDiv();
		headingCopy.createDiv({ cls: "vn-report-title", text: "学习记录" });
		headingCopy.createDiv({
			cls: "vn-report-subtitle",
			text: "只看真实播放时间 · 日报 / 周报 / 月报 · 本地生成，不调用 AI",
		});
		const closeButton = header.createEl("button", {
			cls: "vn-report-close",
			attr: { type: "button", "aria-label": "关闭学习记录" },
		});
		setIcon(closeButton, "x");
		closeButton.addEventListener("click", () => this.close());

		this.renderTabs(shell);
		this.renderRangeControls(shell);

		let report: LearningReport | null = null;
		let error: string | null = null;
		try {
			report = generateLearningReport(this.plugin.data.learning, this.currentRequest());
		} catch (caught) {
			error = errorMessage(caught);
		}
		this.report = report;

		if (report && report.markdown.trim()) {
			const stats = this.renderStats(shell, report);
			this.previewEl = shell.createDiv({
				cls: "vn-report-preview markdown-rendered",
				attr: { tabindex: "0", "aria-label": "学习报告预览" },
			});
			this.previewComponent = new Component();
			this.previewComponent.load();
			void MarkdownRenderer.render(this.app, report.markdown, this.previewEl, "", this.previewComponent).catch((failure) => {
				if (this.previewEl) this.previewEl.setText(`学习报告预览失败：${errorMessage(failure)}`);
			});
			stats.dataset.period = report.period;
		} else {
			const errorEl = shell.createDiv({ cls: "vn-report-error", attr: { role: "alert" } });
			errorEl.setText(error ?? "当前区间无法生成学习报告。");
		}

		this.renderFooter(shell, report);
		this.statusEl = shell.createDiv({ cls: "vn-report-status", attr: { role: "status", "aria-live": "polite" } });
		shell.addEventListener("keydown", (event: KeyboardEvent) => {
			if (isEditableTarget(event.target) || !this.report) return;
			if (event.key === "ArrowLeft") {
				event.preventDefault();
				this.moveAnchor(-1);
			} else if (event.key === "ArrowRight") {
				event.preventDefault();
				this.moveAnchor(1);
			}
		});
	}

	private renderTabs(shell: HTMLElement): void {
		const tabs = shell.createDiv({ cls: "vn-report-tabs", attr: { role: "tablist", "aria-label": "学习报告周期" } });
		for (const tab of PERIOD_TABS) {
			const active = tab.period === this.period;
			const button = tabs.createEl("button", {
				cls: `vn-report-tab${active ? " is-active" : ""}`,
				text: tab.label,
				attr: { type: "button", role: "tab", "aria-selected": active ? "true" : "false" },
			});
			button.addEventListener("click", () => this.setPeriod(tab.period));
		}
	}

	private renderRangeControls(shell: HTMLElement): void {
		const bar = shell.createDiv({ cls: "vn-report-range" });
		if (this.period === "custom") {
			const fromLabel = bar.createEl("label", { cls: "vn-report-date-field" });
			fromLabel.createSpan({ text: "开始日期" });
			this.customFromEl = fromLabel.createEl("input", {
				cls: "vn-report-date-input",
				attr: { type: "date", "aria-label": "自定义报告开始日期" },
			});
			this.customFromEl.value = this.customFrom;
			this.customFromEl.addEventListener("change", () => {
				this.customFrom = this.customFromEl?.value || "";
				this.render();
			});

			bar.createSpan({ cls: "vn-report-date-sep", text: "至" });
			const toLabel = bar.createEl("label", { cls: "vn-report-date-field" });
			toLabel.createSpan({ text: "结束日期" });
			this.customToEl = toLabel.createEl("input", {
				cls: "vn-report-date-input",
				attr: { type: "date", "aria-label": "自定义报告结束日期" },
			});
			this.customToEl.value = this.customTo;
			this.customToEl.addEventListener("change", () => {
				this.customTo = this.customToEl?.value || "";
				this.render();
			});
			this.periodLabelEl = bar.createSpan({ cls: "vn-report-range-label" });
			this.periodLabelEl.setText("选择一段日期，查看并保存这段时间的学习记录。");
			return;
		}

		const tab = PERIOD_TABS.find((item) => item.period === this.period) ?? PERIOD_TABS[0];
		const previous = bar.createEl("button", {
			cls: "vn-report-nav",
			attr: { type: "button", "aria-label": `上一${tab.nav}` },
		});
		setIcon(previous, "chevron-left");
		previous.addEventListener("click", () => this.moveAnchor(-1));

		const range = this.currentRange() ?? { from: this.anchor, to: this.anchor };
		this.periodLabelEl = bar.createSpan({ cls: "vn-report-range-label", text: rangeDisplayLabel(this.period, range.from, range.to) });

		const next = bar.createEl("button", {
			cls: "vn-report-nav",
			attr: { type: "button", "aria-label": `下一${tab.nav}` },
		});
		setIcon(next, "chevron-right");
		next.addEventListener("click", () => this.moveAnchor(1));

		const today = bar.createEl("button", { cls: "vn-report-today", text: "今天", attr: { type: "button" } });
		today.addEventListener("click", () => {
			this.anchor = localDateKey(Date.now());
			this.render();
		});

		const anchorLabel = bar.createEl("label", { cls: "vn-report-date-field vn-report-anchor-field" });
		anchorLabel.createSpan({ text: "定位日期" });
		this.anchorInputEl = anchorLabel.createEl("input", {
			cls: "vn-report-date-input",
			attr: { type: "date", "aria-label": `${tab.label}定位日期` },
		});
		this.anchorInputEl.value = this.anchor;
		this.anchorInputEl.addEventListener("change", () => {
			const value = this.anchorInputEl?.value ?? "";
			if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
				this.anchor = value;
				this.render();
			}
		});
	}

	private renderStats(shell: HTMLElement, report: LearningReport): HTMLElement {
		const summary = this.summaryNumbers(report);
		const row = shell.createDiv({ cls: "vn-report-stats" });
		for (const item of summary) {
			const card = row.createDiv({ cls: "vn-report-stat-card" });
			card.createDiv({ cls: "vn-report-stat-value", text: item[1] });
			card.createDiv({ cls: "vn-report-stat-label", text: item[0] });
		}
		return row;
	}

	private summaryNumbers(report: LearningReport): Array<[string, string]> {
		const store = this.plugin.data.learning;
		const range = { from: report.from, to: report.to };
		const relevant = store.sessions.filter((session) => session.date >= range.from && session.date <= range.to);
		const seconds = Math.round(relevant.reduce((total, session) => total + session.seconds, 0));
		const days = new Set(relevant.map((session) => session.date)).size;
		const courses = new Set(relevant.map((session) => session.courseKey)).size;
		const contents = new Set(relevant.map((session) => session.contentKey)).size;
		const duration = formatLearningDuration(seconds);
		return [
			["学习时长", duration],
			["学习天数", `${days}`],
			["课程", `${courses}`],
			["学习内容", `${contents}`],
		];
	}

	private renderFooter(shell: HTMLElement, report: LearningReport | null): void {
		const footer = shell.createDiv({ cls: "vn-report-footer" });
		const baseFolder = normaliseLearningReportFolder(this.plugin.settings.learningReportFolder);
		const destination = report
			? normalizePath(`${baseFolder}/${report.folderName}/${report.fileName}`)
			: "";
		const hint = footer.createDiv({ cls: "vn-report-save-hint" });
		if (report) hint.setText(`保存到：${destination}`);
		else hint.setText("调整上方日期后即可生成报告。");

		const actions = footer.createDiv({ cls: "vn-report-actions" });
		const copy = actions.createEl("button", {
			cls: "vn-report-button",
			text: "复制 Markdown",
			attr: { type: "button" },
		});
		copy.disabled = !report;
		copy.addEventListener("click", () => {
			if (this.report) void this.copyReport(this.report);
		});

		this.saveButtonEl = actions.createEl("button", {
			cls: "vn-report-button mod-cta",
			text: "保存为学习记录",
			attr: { type: "button" },
		});
		this.saveButtonEl.disabled = !report;
		this.saveButtonEl.addEventListener("click", () => {
			if (this.report) void this.saveReport(this.report);
		});
	}

	private setStatus(text: string, kind: "ok" | "error" | "" = ""): void {
		if (!this.statusEl) return;
		this.statusEl.setText(text);
		this.statusEl.dataset.kind = kind;
	}

	private async copyReport(report: LearningReport): Promise<void> {
		try {
			await navigator.clipboard.writeText(report.markdown);
			this.setStatus("已复制 Markdown，可以粘贴到任意笔记。", "ok");
		} catch (error) {
			this.setStatus(`复制失败：${errorMessage(error)}`, "error");
		}
	}

	private async saveReport(report: LearningReport): Promise<void> {
		const button = this.saveButtonEl;
		if (button) {
			button.disabled = true;
			button.setText("保存中…");
		}
		try {
			const path = await this.plugin.saveLearningReport(report);
			new Notice(`已保存学习记录：${path}`);
			this.setStatus(`已保存：${path}`, "ok");
			if (button) {
				button.setText("已保存");
				window.setTimeout(() => {
					if (button.isConnected) {
						button.disabled = false;
						button.setText("保存为学习记录");
					}
				}, 1500);
			}
		} catch (error) {
			const message = errorMessage(error);
			new Notice(`保存学习记录失败：${message}`, 8000);
			this.setStatus(`保存失败：${message}`, "error");
			if (button) {
				button.disabled = false;
				button.setText("保存为学习记录");
			}
		}
	}

	/** Exposed for tests/manual diagnostics: the same text that the preview renders. */
	currentReportMarkdown(): string {
		return this.report?.markdown ?? "";
	}

	/** Exposed for tests/manual diagnostics: exactly what would be written to the vault. */
	currentReportBlock(): string {
		return this.report ? learningReportBlock(this.report) : "";
	}
}
