import { ItemView, Menu, Notice, setIcon, setTooltip, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type VideoNotesPlugin from "./main";
import { VIDEO_BRIDGE_SCRIPT, LINK_HANDLER_SCRIPT } from "./bridge";
import type { AgentTask } from "./agent";
import {
	canonicalHistoryKey,
	clampNumber,
	formatTime,
	normalizeInputUrl,
	siteLabel,
	truncateText,
	type CitationContext,
	type VideoSide,
} from "./utils";
import {
	EMPTY_VIDEO_INFO,
	MAX_ZOOM,
	MIN_ZOOM,
	NO_VIDEO,
	PLAYBACK_RATES,
	type AudioCaptureResult,
	type AudioCaptureStatus,
	type VideoCaptureRect,
	type VideoFrameCapture,
	type VideoInfo,
	type WebviewTag,
} from "./types";

export const VIEW_TYPE_VIDEO_NOTES = "video-notes-view";
type AgentStatusKind = "idle" | "busy" | "success" | "error";

interface PendingSeek {
	seconds: number;
	key: string;
}

interface WebviewNavigateEvent extends Event {
	url: string;
	isMainFrame?: boolean;
	errorCode?: number;
	errorDescription?: string;
	validatedURL?: string;
}

interface WebviewTitleEvent extends Event {
	title: string;
}

interface WebviewStartNavigationEvent extends Event {
	url: string;
	isMainFrame?: boolean;
	isInPlace?: boolean;
	isSameDocument?: boolean;
}

interface VideoCaptureTarget extends VideoInfo {
	captureRect?: VideoCaptureRect | null;
	captureTime?: number;
}

interface ElectronNavigationHistory {
	canGoBack(): boolean;
	goBack(): void;
	getActiveIndex?(): number;
	goToIndex?(index: number): void;
}

interface RemoteWebContents {
	navigationHistory?: ElectronNavigationHistory;
	canGoBack?: () => boolean;
	goBack?: () => void;
}

interface ElectronRemoteModule {
	remote?: { webContents?: { fromId(id: number): RemoteWebContents | null } };
}

function getRemoteWebContents(webview: WebviewTag): RemoteWebContents | null {
	try {
		const electron = window.require("electron") as ElectronRemoteModule;
		return electron.remote?.webContents?.fromId(webview.getWebContentsId()) ?? null;
	} catch {
		return null;
	}
}

/**
 * A right-sidebar view that hosts a real Electron <webview> (so pages keep
 * their normal cookies/login state) and exposes video controls + citation tools.
 */
export class VideoNotesView extends ItemView {
	navigation = false;

	private readonly plugin: VideoNotesPlugin;
	private rootEl!: HTMLElement;
	private urlInput!: HTMLInputElement;
	private historyButtonEl!: HTMLButtonElement;
	private favoritesButtonEl!: HTMLButtonElement;
	private pageTitleEl!: HTMLElement;
	private backButtonEl!: HTMLButtonElement;
	private reloadButtonEl!: HTMLButtonElement;
	private externalButtonEl!: HTMLButtonElement;
	private favoriteButtonEl!: HTMLButtonElement;
	private zoomOutEl!: HTMLButtonElement;
	private zoomInEl!: HTMLButtonElement;
	private zoomLabelEl!: HTMLElement;
	private stageEl!: HTMLElement;
	private emptyStateEl!: HTMLElement;
	private errorStateEl!: HTMLElement;
	private errorDetailEl!: HTMLElement;
	private progressEl!: HTMLInputElement;
	private currentTimeEl!: HTMLElement;
	private durationEl!: HTMLElement;
	private playButtonEl!: HTMLButtonElement;
	private skipBackEl!: HTMLButtonElement;
	private skipForwardEl!: HTMLButtonElement;
	private speedSelectEl!: HTMLSelectElement;
	private insertButtonEl!: HTMLButtonElement;
	private screenshotButtonEl!: HTMLButtonElement;
	private screenshotLabelEl!: HTMLElement;
	private audioOnlyButtonEl!: HTMLButtonElement;
	private moveSideButtonEl!: HTMLButtonElement;
	private statusEl!: HTMLElement;
	private statusTextEl!: HTMLElement;
	private agentStatusEl!: HTMLElement;
	private agentStatusTextEl!: HTMLElement;
	private coursewareButtonEl!: HTMLButtonElement;
	private organizeButtonEl!: HTMLButtonElement;
	private chatButtonEl!: HTMLButtonElement;
	private undoOrganizedButtonEl!: HTMLButtonElement;
	private learningButtonEl!: HTMLButtonElement;

	private webviewEl: WebviewTag | null = null;
	private extraRateOptionEl: HTMLOptionElement | null = null;

	private currentUrl: string | null = null;
	private lastNavigationKey = "";
	private pageTitle = "";
	private video: VideoInfo = { ...NO_VIDEO };
	private loading = false;
	private domReady = false;
	private scrubbing = false;
	private syncing = false;
	private failed = false;
	private rateAppliedKey = "";
	private pendingSeek: PendingSeek | null = null;
	private pendingMoveResume = false;
	private canGoBack = false;
	private backMode: "remote" | "guest" | "native" | null = null;
	private capturing = false;
	private audioOnly = false;
	private agentBusy: AgentTask | null = null;
	private agentRecording = false;
	private agentStatusKind: AgentStatusKind = "idle";
	private agentStatusMessage = "";
	private learningTick: { key: string; at: number; playing: boolean } | null = null;

	private pendingStateUrl: string | null = null;
	private initialised = false;
	private pollId: number | null = null;
	private uiReady = false;

	constructor(leaf: WorkspaceLeaf, plugin: VideoNotesPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.navigation = false;
	}

	getViewType(): string {
		return VIEW_TYPE_VIDEO_NOTES;
	}

	getDisplayText(): string {
		return "视频旁注";
	}

	getIcon(): string {
		return "monitor-play";
	}

	getState(): Record<string, unknown> {
		return { url: this.currentUrl ?? this.pendingStateUrl ?? "" };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const candidate =
			state && typeof state === "object" && typeof (state as { url?: unknown }).url === "string"
				? normalizeInputUrl((state as { url: string }).url)
				: null;
		if (candidate) {
			this.pendingStateUrl = candidate;
			if (this.initialised && this.plugin.settings.resumeLastVideo && candidate !== this.currentUrl) {
				const last = this.plugin.data.lastVideo;
				const resumeAt =
					last && canonicalHistoryKey(last.url) === canonicalHistoryKey(candidate) ? last.lastTime : undefined;
				this.openVideo(candidate, { resumeAt });
			}
		}
		await super.setState(state, result);
	}

	protected async onOpen(): Promise<void> {
		this.uiReady = false;
		this.contentEl.empty();
		this.contentEl.addClass("vn-view");
		this.buildUI();
		this.updateVideoControls();
		this.updateNavButtons();

		this.pollId = window.setInterval(() => {
			void this.syncVideoState();
		}, 500);
		this.registerInterval(this.pollId);

		this.app.workspace.onLayoutReady(() => {
			this.initialised = true;
			this.restoreInitialVideo();
		});
	}

	protected async onClose(): Promise<void> {
		this.uiReady = false;
		if (this.pollId !== null) {
			window.clearInterval(this.pollId);
			this.pollId = null;
		}
		this.learningTick = null;
		if (this.webviewEl) {
			this.webviewEl.remove();
			this.webviewEl = null;
		}
		this.domReady = false;
		this.contentEl.empty();
	}

	/** Called by the plugin after the settings tab changed a value. */
	refreshFromSettings(): void {
		if (!this.rootEl) return;
		this.updateZoomLabel();
		this.updateSkipLabels();
		this.rateAppliedKey = "";
		void this.applyZoom();
		this.updateSideButton();
		this.refreshFavoriteIndicator();
		this.updateVideoControls();
		this.updateProControls();
		void this.syncVideoState();
	}

	/** The snapshot used by citation commands while the sidebar is not focused. */
	getCitationContext(): CitationContext | null {
		if (!this.video.found) return null;
		const url = this.currentUrl ?? this.video.url;
		if (!url) return null;
		const seconds = this.video.currentTime ?? 0;
		if (!Number.isFinite(seconds) || seconds < 0) return null;
		return {
			url,
			seconds,
			title: this.pageTitle || this.video.title,
			duration: this.video.duration ?? 0,
		};
	}

	/** The currently open page, even when it is not a recognised video page. */
	getCurrentPageInfo(): { url: string; title: string } | null {
		if (!this.currentUrl) return null;
		return {
			url: this.currentUrl,
			title: this.pageTitle || this.video.title || siteLabel(this.currentUrl),
		};
	}

	/**
	 * The tab-group move keeps this view alive, but Chromium reloads the
	 * embedded guest page. Remember the current position so syncVideoState can
	 * seek and optionally resume playback once the guest is ready again.
	 */
	prepareForMove(): void {
		this.pendingMoveResume = false;
		if (!this.currentUrl || !this.video.found) return;
		const seconds = Math.max(0, this.video.currentTime ?? 0);
		this.pendingSeek =
			seconds > 0.5 ? { seconds, key: canonicalHistoryKey(this.currentUrl) } : null;
		this.pendingMoveResume = this.video.paused === false && this.video.ended !== true;
		this.plugin.touchVideo({
			key: canonicalHistoryKey(this.currentUrl),
			url: this.currentUrl,
			title: this.pageTitle || this.video.title || siteLabel(this.currentUrl),
			lastTime: seconds,
			duration: this.video.duration ?? 0,
		});
	}

	/**
	 * Jumps to a timestamp link from a note. Same-video links seek in place so
	 * the page does not reload and lose the user's place; other videos open in
	 * the sidebar and seek as soon as their player is available.
	 */
	async jumpToTimestamp(input: string, seconds: number): Promise<void> {
		const url = normalizeInputUrl(input);
		if (!url) return;
		const target = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
		const targetKey = canonicalHistoryKey(url);
		const sameVideo = Boolean(this.currentUrl && canonicalHistoryKey(this.currentUrl) === targetKey);

		if (sameVideo && this.webviewEl && this.domReady && this.video.found) {
			this.pendingSeek = null;
			await this.seekTo(target);
			return;
		}
		if (sameVideo && this.webviewEl && this.loading) {
			this.pendingSeek = { seconds: target, key: targetKey };
			return;
		}
		this.openVideo(url, { resumeAt: target });
	}

	/** Open a page that was clicked in Obsidian's built-in Bookmarks pane. */
	openFavoriteBookmark(input: string): void {
		const url = normalizeInputUrl(input);
		if (url) this.openVideo(url);
	}

	// ------------------------------------------------------------- AI Agent UI
	/** Called by the plugin while "生成 AI 课件" records the video's audio. */
	async startAgentAudioCapture(): Promise<AudioCaptureStatus | null> {
		return this.callBridge<AudioCaptureStatus>("startAudioCapture", [true], true);
	}

	async getAgentAudioCaptureStatus(): Promise<AudioCaptureStatus | null> {
		return this.callBridge<AudioCaptureStatus>("audioCaptureStatus");
	}

	async stopAgentAudioCapture(): Promise<AudioCaptureResult | null> {
		return this.callBridge<AudioCaptureResult>("stopAudioCapture", [], true);
	}

	setAgentBusy(task: AgentTask | null, recording: boolean): void {
		this.agentBusy = task;
		this.agentRecording = recording;
		this.updateAgentControls();
	}

	setAgentStatus(message: string, kind: AgentStatusKind = "idle"): void {
		this.agentStatusMessage = message;
		this.agentStatusKind = kind;
		if (!this.agentStatusEl || !this.agentStatusTextEl) return;
		this.agentStatusEl.hidden = !message;
		this.agentStatusEl.dataset.kind = kind;
		this.agentStatusTextEl.textContent = message;
	}

	private updateAgentControls(): void {
		if (!this.uiReady || !this.coursewareButtonEl) return;
		const busy = this.agentBusy !== null;
		const recording = this.agentBusy === "courseware" && this.agentRecording;
		const setLabel = (button: HTMLButtonElement, label: string): void => {
			const labelEl = button.querySelector<HTMLElement>(".vn-agent-btn-label");
			if (labelEl) labelEl.textContent = label;
		};
		setLabel(
			this.coursewareButtonEl,
			recording ? "停止并整理" : this.agentBusy === "courseware" ? "转写中…" : "生成 AI 课件",
		);
		setLabel(this.organizeButtonEl, this.agentBusy === "organize" ? "整理中…" : "整理我的笔记");
		setLabel(this.undoOrganizedButtonEl, "撤销整理");
		const canRecord = Boolean(this.webviewEl && this.domReady && this.video.found);
		this.coursewareButtonEl.disabled = recording ? false : busy || !canRecord;
		this.organizeButtonEl.disabled = busy;
		this.undoOrganizedButtonEl.disabled = busy;
		this.coursewareButtonEl.classList.toggle("is-recording", recording);
		this.coursewareButtonEl.toggleAttribute("aria-busy", busy);
		this.organizeButtonEl.toggleAttribute("aria-busy", this.agentBusy === "organize");
		this.undoOrganizedButtonEl.toggleAttribute("aria-busy", false);
	}

	/** Paid features stay clickable so the click can open the local unlock dialog. */
	private updateProControls(): void {
		if (!this.uiReady || !this.learningButtonEl) return;
		const unlocked = this.plugin.isProUnlocked();
		for (const badge of Array.from(this.rootEl.querySelectorAll<HTMLElement>(".vn-pro-badge"))) {
			badge.hidden = unlocked;
		}
		for (const button of [
			this.learningButtonEl,
			this.coursewareButtonEl,
			this.organizeButtonEl,
			this.chatButtonEl,
			this.undoOrganizedButtonEl,
		]) {
			button.classList.toggle("vn-pro-locked", !unlocked);
			button.setAttribute("aria-disabled", unlocked ? "false" : "true");
		}
	}

	private updateAudioOnlyButton(): void {
		if (!this.audioOnlyButtonEl) return;
		const active = this.audioOnly;
		this.audioOnlyButtonEl.classList.toggle("is-active", active);
		this.audioOnlyButtonEl.setAttr("aria-pressed", active ? "true" : "false");
		const label = active ? "恢复显示视频画面（关闭仅音频）" : "仅播放音频（隐藏视频画面）";
		setTooltip(this.audioOnlyButtonEl, label);
		this.audioOnlyButtonEl.setAttr("aria-label", label);
	}

	private async toggleAudioOnly(): Promise<void> {
		if (!this.webviewEl || !this.domReady || !this.video.found) {
			new Notice("请先打开包含可播放视频的网页");
			return;
		}
		const next = !this.audioOnly;
		const result = await this.callBridge<VideoInfo & { audioOnly?: boolean }>("applyAudioOnly", [next]);
		if (!result || result.audioOnly !== next) {
			new Notice("无法切换仅音频模式：当前页面不允许修改视频样式。");
			return;
		}
		this.audioOnly = next;
		this.rootEl.classList.toggle("vn-audio-only", next);
		this.updateVideoControls();
	}

	/**
	 * Captures the currently visible video rectangle as PNG bytes. The plugin
	 * writes the bytes to the vault and inserts a normal Markdown image embed.
	 */
	async captureFrame(): Promise<VideoFrameCapture | null> {
		const wv = this.webviewEl;
		if (!wv || !this.domReady || !this.video.found || this.capturing) return null;
		this.capturing = true;
		this.updateVideoControls();
		const originalZoom = this.plugin.settings.zoom;
		const resetZoom = Math.abs(originalZoom - 1) > 0.001;
		let previousScroll: { x: number; y: number } | null = null;
		try {
			try {
				const scroll = (await wv.executeJavaScript("({ x: window.scrollX, y: window.scrollY })")) as
					| { x?: number; y?: number }
					| null;
				if (scroll && Number.isFinite(scroll.x) && Number.isFinite(scroll.y)) {
					previousScroll = { x: scroll.x as number, y: scroll.y as number };
				}
			} catch {
				// Restoring scroll is best effort; it should not block a capture.
			}

			// Electron's capturePage rectangle misbehaves when the webview is zoomed
			// (observed at 80%: it returns a clipped, shifted slice). Capture at
			// 100%, then restore the user's zoom and scroll position below.
			if (resetZoom) {
				await Promise.resolve(wv.setZoomFactor(1));
				await new Promise((resolve) => window.setTimeout(resolve, 120));
			}

			const target = await this.callBridge<VideoCaptureTarget>("captureTarget");
			const rect = target?.captureRect;
			if (!target?.found || !rect) return null;
			if (this.webviewEl !== wv || !this.domReady) return null;
			const sides = [rect.x, rect.y, rect.width, rect.height];
			if (!sides.every((value) => Number.isFinite(value)) || rect.width < 2 || rect.height < 2) return null;

			// Build a plain object in this context rather than passing the object
			// returned through executeJavaScript straight to capturePage.
			const captureRect = {
				x: Number(rect.x),
				y: Number(rect.y),
				width: Number(rect.width),
				height: Number(rect.height),
			};
			const image = await wv.capturePage(captureRect);
			if (image.isEmpty?.()) return null;
			const png = image.toPNG();
			const copy = new Uint8Array(png.byteLength);
			copy.set(png);
			const size = image.getSize();
			const seconds = target.captureTime ?? target.currentTime ?? this.video.currentTime ?? 0;
			return {
				data: copy.buffer,
				seconds: Number.isFinite(seconds) ? Math.max(0, seconds) : 0,
				width: size.width,
				height: size.height,
			};
		} catch (error) {
			console.error("视频旁注：截图失败", error);
			return null;
		} finally {
			if (resetZoom) {
				try {
					await Promise.resolve(wv.setZoomFactor(originalZoom));
					await new Promise((resolve) => window.setTimeout(resolve, 80));
				} catch (error) {
					console.warn("视频旁注：恢复缩放失败", error);
				}
			}
			if (previousScroll) {
				try {
					await wv.executeJavaScript(
						`window.scrollTo(${Math.round(previousScroll.x)}, ${Math.round(previousScroll.y)}); true`,
					);
				} catch {
					// The page may have navigated during capture.
				}
			}
			this.capturing = false;
			this.updateVideoControls();
		}
	}

	private restoreInitialVideo(): void {
		if (!this.plugin.settings.resumeLastVideo) return;
		const last = this.plugin.data.lastVideo;
		const candidate = this.pendingStateUrl ?? last?.url;
		if (!candidate) return;
		const url = normalizeInputUrl(candidate);
		if (!url) return;
		const resumeAt =
			last && canonicalHistoryKey(last.url) === canonicalHistoryKey(url) ? last.lastTime : undefined;
		this.openVideo(url, { resumeAt });
	}

	private buildUI(): void {
		const root = this.contentEl;
		this.rootEl = root;

		// ---------------------------------------------------------------- URL bar
		const form = root.createEl("form", { cls: "vn-urlbar", attr: { autocomplete: "off" } });
		const field = form.createDiv({ cls: "vn-url-field" });
		const urlIcon = field.createSpan({ cls: "vn-url-icon" });
		setIcon(urlIcon, "link");
		this.urlInput = field.createEl("input", {
			cls: "vn-url-input",
			attr: {
				type: "text",
				placeholder: "粘贴视频链接…",
				"aria-label": "视频网页地址",
				spellcheck: "false",
				autocomplete: "off",
				inputmode: "url",
			},
		});
		this.urlInput.addEventListener("focus", () => this.urlInput.select());
		this.urlInput.addEventListener("keydown", (event) => {
			if (event.key === "Escape" && this.currentUrl) {
				this.urlInput.value = this.currentUrl;
				this.urlInput.blur();
			}
		});
		this.historyButtonEl = this.makeIconButton(form, "history", "观看记录");
		this.historyButtonEl.addEventListener("click", (event) => this.showHistoryMenu(event));
		this.favoritesButtonEl = this.makeIconButton(form, "bookmark", "页面收藏");
		this.favoritesButtonEl.addEventListener("click", (event) => this.showFavoritesMenu(event));
		form.createEl("button", { cls: "vn-open-btn", text: "打开", attr: { type: "submit" } });
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			this.submitUrl();
		});

		// -------------------------------------------------------------- page bar
		const pageBar = root.createDiv({ cls: "vn-pagebar" });
		this.backButtonEl = this.makeIconButton(pageBar, "arrow-left", "后退");
		this.backButtonEl.addEventListener("click", () => this.goBack());
		this.reloadButtonEl = this.makeIconButton(pageBar, "rotate-cw", "重新加载网页");
		this.reloadButtonEl.addEventListener("click", () => this.reloadPage());
		this.pageTitleEl = pageBar.createDiv({ cls: "vn-page-title", text: "尚未打开视频" });
		const zoomGroup = pageBar.createDiv({ cls: "vn-zoom-group" });
		this.zoomOutEl = this.makeIconButton(zoomGroup, "minus", "缩小网页");
		this.zoomOutEl.addEventListener("click", () => this.adjustZoom(-0.1));
		this.zoomLabelEl = zoomGroup.createSpan({ cls: "vn-zoom-label", text: "100%" });
		this.zoomInEl = this.makeIconButton(zoomGroup, "plus", "放大网页");
		this.zoomInEl.addEventListener("click", () => this.adjustZoom(0.1));
		this.externalButtonEl = this.makeIconButton(pageBar, "external-link", "在浏览器中打开");
		this.externalButtonEl.addEventListener("click", () => {
			if (this.currentUrl) window.open(this.currentUrl, "_blank");
		});
		this.favoriteButtonEl = this.makeIconButton(pageBar, "star", "收藏当前页面", "vn-fav-btn");
		this.favoriteButtonEl.addEventListener("click", () => {
			void this.plugin.toggleFavoriteForCurrentPage();
		});
		this.moveSideButtonEl = this.makeIconButton(pageBar, "panel-left", "把视频移到左侧", "vn-side-btn");
		this.moveSideButtonEl.addEventListener("click", () => {
			void this.plugin.toggleVideoSide();
		});

		// ------------------------------------------------------------------ stage
		this.stageEl = root.createDiv({ cls: "vn-stage" });
		const loadingBar = this.stageEl.createDiv({ cls: "vn-loading-bar", attr: { "aria-hidden": "true" } });
		loadingBar.createSpan();

		this.emptyStateEl = this.stageEl.createDiv({ cls: "vn-empty" });
		const art = this.emptyStateEl.createDiv({ cls: "vn-empty-art" });
		const artIcon = art.createSpan({ cls: "vn-empty-art-icon" });
		setIcon(artIcon, "monitor-play");
		const intro = this.emptyStateEl.createDiv({ cls: "vn-empty-content" });
		intro.createDiv({ cls: "vn-eyebrow", text: "VIDEO NOTES" });
		intro.createEl("h2", { cls: "vn-empty-title", text: "把视频放在笔记旁" });
		intro.createEl("p", {
			cls: "vn-empty-copy",
			text: "在这个侧栏打开视频网页。播放、暂停和定位都不用切出 Obsidian，想记的时候直接插入当前时间戳。",
		});
		const steps = intro.createEl("ol", { cls: "vn-empty-steps" });
		const stepLabels = ["粘贴视频链接并打开网页", "把视频放在笔记左边或右边", "播放时截图或点击「插入时间戳」"];
		stepLabels.forEach((label, index) => {
			const item = steps.createEl("li");
			item.createSpan({ cls: "vn-step-index", text: String(index + 1) });
			item.createSpan({ cls: "vn-step-text", text: label });
		});
		intro.createEl("p", {
			cls: "vn-empty-tip",
			text: "支持哔哩哔哩、YouTube，以及含 HTML5 视频播放器的网页。登录状态保存在本机。",
		});

		this.errorStateEl = this.stageEl.createDiv({ cls: "vn-error" });
		this.errorStateEl.hidden = true;
		const errorIcon = this.errorStateEl.createDiv({ cls: "vn-error-icon" });
		setIcon(errorIcon, "circle-alert");
		this.errorStateEl.createEl("h2", { cls: "vn-error-title", text: "这个页面没能打开" });
		this.errorStateEl.createEl("p", {
			cls: "vn-error-hint",
			text: "请检查网络连接，或确认该站点允许在 Obsidian 的内嵌浏览器中访问。",
		});
		this.errorDetailEl = this.errorStateEl.createEl("p", { cls: "vn-error-detail", text: "" });
		const retry = this.errorStateEl.createEl("button", {
			cls: "vn-retry-btn",
			text: "重新加载",
			attr: { type: "button" },
		});
		retry.addEventListener("click", () => this.reloadPage());

		// -------------------------------------------------------------- transport
		const transport = root.createDiv({ cls: "vn-transport" });
		this.statusEl = transport.createDiv({ cls: "vn-status" });
		this.statusEl.createSpan({ cls: "vn-status-dot" });
		this.statusTextEl = this.statusEl.createSpan({ text: "" });

		const progressRow = transport.createDiv({ cls: "vn-progress-row" });
		this.currentTimeEl = progressRow.createSpan({ cls: "vn-time vn-current-time", text: "00:00" });
		this.progressEl = progressRow.createEl("input", {
			cls: "vn-progress",
			attr: { type: "range", min: "0", max: "100", step: "0.1", value: "0", "aria-label": "播放进度" },
		});
		this.durationEl = progressRow.createSpan({ cls: "vn-time vn-duration", text: "00:00" });
		this.progressEl.addEventListener("input", () => this.handleScrubInput());
		this.progressEl.addEventListener("change", () => this.commitScrub());
		this.progressEl.addEventListener("blur", () => {
			if (this.scrubbing) {
				this.scrubbing = false;
				this.updateVideoControls();
			}
		});

		const buttonsRow = transport.createDiv({ cls: "vn-controls" });
		const cluster = buttonsRow.createDiv({ cls: "vn-transport-cluster" });
		this.skipBackEl = cluster.createEl("button", {
			cls: "vn-skip vn-skip-back",
			text: "−10s",
			attr: { type: "button", "aria-label": "后退 10 秒" },
		});
		this.skipBackEl.addEventListener("click", () => {
			void this.skipBy(this.plugin.settings.seekStep * -1);
		});
		this.playButtonEl = this.makeIconButton(cluster, "play", "播放", "vn-play-btn");
		this.playButtonEl.addEventListener("click", () => {
			void this.togglePlay();
		});
		this.skipForwardEl = cluster.createEl("button", {
			cls: "vn-skip vn-skip-forward",
			text: "+10s",
			attr: { type: "button", "aria-label": "前进 10 秒" },
		});
		this.skipForwardEl.addEventListener("click", () => {
			void this.skipBy(this.plugin.settings.seekStep);
		});
		this.speedSelectEl = cluster.createEl("select", {
			cls: "vn-speed",
			attr: { "aria-label": "播放速度" },
		});
		for (const rate of PLAYBACK_RATES) {
			this.speedSelectEl.createEl("option", { text: `${rate}×`, attr: { value: String(rate) } });
		}
		this.speedSelectEl.addEventListener("change", () => {
			const rate = Number(this.speedSelectEl.value);
			if (Number.isFinite(rate) && rate > 0) void this.setPlaybackRate(rate);
		});

		const actions = buttonsRow.createDiv({ cls: "vn-actions" });
		this.screenshotButtonEl = actions.createEl("button", {
			cls: "vn-insert-btn vn-screenshot-btn",
			attr: { type: "button", "aria-label": "截图并插入当前笔记" },
		});
		const screenshotIcon = this.screenshotButtonEl.createSpan({ cls: "vn-insert-icon" });
		setIcon(screenshotIcon, "camera");
		this.screenshotLabelEl = this.screenshotButtonEl.createSpan({ cls: "vn-insert-label", text: "截图" });
		setTooltip(this.screenshotButtonEl, "截取当前视频画面并插入正在编辑的笔记");
		this.screenshotButtonEl.addEventListener("click", () => {
			void this.plugin.insertScreenshot();
		});

		this.insertButtonEl = actions.createEl("button", {
			cls: "vn-insert-btn",
			attr: { type: "button" },
		});
		const insertIcon = this.insertButtonEl.createSpan({ cls: "vn-insert-icon" });
		setIcon(insertIcon, "clock-plus");
		this.insertButtonEl.createSpan({ cls: "vn-insert-label", text: "插入时间戳" });
		setTooltip(this.insertButtonEl, "插入当前播放时间到正在编辑的笔记（Shift + 点击复制）");
		this.insertButtonEl.addEventListener("click", (event) => {
			if (event.shiftKey) void this.plugin.copyTimestamp();
			else void this.plugin.insertTimestamp();
		});

		this.audioOnlyButtonEl = actions.createEl("button", {
			cls: "vn-icon-btn vn-audio-only-btn",
			attr: { type: "button", "aria-label": "仅播放音频（隐藏视频画面）", "aria-pressed": "false" },
		});
		setIcon(this.audioOnlyButtonEl, "headphones");
		setTooltip(this.audioOnlyButtonEl, "仅播放音频（隐藏视频画面，声音照常播放）");
		this.audioOnlyButtonEl.addEventListener("click", () => {
			void this.toggleAudioOnly();
		});

		// ---------------------------------------------------------- study records
		const learningButton = (this.learningButtonEl = root.createEl("button", {
			cls: "vn-learning-report-btn",
			attr: {
				type: "button",
				"aria-label": "打开学习报告：按实际播放时间生成学习日报、周报和月报",
			},
		}));
		const learningIcon = learningButton.createSpan({ cls: "vn-learning-report-icon" });
		setIcon(learningIcon, "calendar-range");
		const learningCopy = learningButton.createSpan({ cls: "vn-learning-report-copy" });
		learningCopy.createSpan({ cls: "vn-learning-report-title", text: "学习报告" });
		learningCopy.createSpan({ cls: "vn-learning-report-subtitle", text: "日报 · 周报 · 月报" });
		learningButton.createSpan({ cls: "vn-pro-badge", text: "PRO" });
		setTooltip(learningButton, "查看并保存学习日报、周报、月报：按真实播放时长和视频分P标题生成");
		learningButton.addEventListener("click", () => this.plugin.openLearningReportDialog("day"));

		// ------------------------------------------------------------ AI Agent
		const agentPanel = root.createEl("details", { cls: "vn-agent" });
		agentPanel.open = true;
		const agentHead = agentPanel.createEl("summary", { cls: "vn-agent-head" });
		const agentHeadIcon = agentHead.createSpan({ cls: "vn-agent-head-icon" });
		setIcon(agentHeadIcon, "sparkles");
		agentHead.createSpan({ cls: "vn-agent-heading", text: "AI 学习助手" });
		agentHead.createSpan({ cls: "vn-pro-badge", text: "PRO" });
		const agentChevron = agentHead.createSpan({ cls: "vn-agent-chevron" });
		setIcon(agentChevron, "chevron-down");
		const agentBody = agentPanel.createDiv({ cls: "vn-agent-body" });
		const agentActions = agentBody.createDiv({ cls: "vn-agent-actions" });
		const makeAgentButton = (
			task: AgentTask,
			icon: string,
			label: string,
			ariaLabel: string,
		): HTMLButtonElement => {
			const button = agentActions.createEl("button", {
				cls: "vn-agent-btn",
				attr: { type: "button", "aria-label": ariaLabel },
			});
			const iconEl = button.createSpan({ cls: "vn-agent-btn-icon" });
			setIcon(iconEl, icon);
			button.createSpan({ cls: "vn-agent-btn-label", text: label });
			setTooltip(button, ariaLabel);
			button.addEventListener("click", () => {
				void this.plugin.handleAgentButton(task);
			});
			return button;
		};
		this.coursewareButtonEl = makeAgentButton(
			"courseware",
			"audio-lines",
			"生成 AI 课件",
			"从视频开头播放并录音，转写语音后生成 AI 课件并插入当前笔记",
		);
		this.organizeButtonEl = makeAgentButton(
			"organize",
			"list-tree",
			"整理我的笔记",
			"把当前笔记中自己写的碎片记录整理成体系（选中文字时只整理选区）",
		);
		this.chatButtonEl = agentActions.createEl("button", {
			cls: "vn-agent-btn vn-agent-chat-btn",
			attr: {
				type: "button",
				"aria-label": "打开 AI 对话，和 AI 聊天并让它帮你操作笔记",
			},
		});
		const chatIcon = this.chatButtonEl.createSpan({ cls: "vn-agent-btn-icon" });
		setIcon(chatIcon, "messages-square");
		this.chatButtonEl.createSpan({ cls: "vn-agent-btn-label", text: "AI 对话" });
		setTooltip(
			this.chatButtonEl,
			"打开 AI 对话：聊天、保存长期记忆、保留多个对话记录，也可以让 AI 帮你读取和修改笔记",
		);
		this.chatButtonEl.addEventListener("click", () => {
			this.plugin.openChatDialog();
		});
		this.undoOrganizedButtonEl = agentActions.createEl("button", {
			cls: "vn-agent-btn",
			attr: {
				type: "button",
				"aria-label": "撤销上一次 AI 整理笔记，保留原笔记和自己的文字",
			},
		});
		const undoIcon = this.undoOrganizedButtonEl.createSpan({ cls: "vn-agent-btn-icon" });
		setIcon(undoIcon, "undo-2");
		this.undoOrganizedButtonEl.createSpan({ cls: "vn-agent-btn-label", text: "撤销整理" });
		setTooltip(
			this.undoOrganizedButtonEl,
			"撤销上一次 AI 整理笔记；再点一次可继续撤销更早的整理，自己的原文不会变",
		);
		this.undoOrganizedButtonEl.addEventListener("click", () => {
			void this.plugin.undoLastOrganizedNotes();
		});
		this.agentStatusEl = agentBody.createDiv({ cls: "vn-agent-status" });
		this.agentStatusEl.hidden = true;
		this.agentStatusEl.setAttr("aria-live", "polite");
		this.agentStatusEl.dataset.kind = this.agentStatusKind;
		this.agentStatusEl.createSpan({ cls: "vn-agent-status-dot" });
		this.agentStatusTextEl = this.agentStatusEl.createSpan({
			cls: "vn-agent-status-text",
			text: this.agentStatusMessage,
		});
		agentBody.createDiv({
			cls: "vn-agent-hint",
			text: "「AI 对话」支持持续聊天、长期记忆，并可让 AI 操作笔记。其余 AI 结果会追加到当前笔记末尾并标明来源；可点「撤销整理」移除最近一次整理，你自己的文字不会被改写。",
		});

		this.renderPageTitle();
		this.updateZoomLabel();
		this.updateSkipLabels();
		this.uiReady = true;
		this.updateSideButton();
		this.refreshFavoriteIndicator();
		this.updateAgentControls();
		this.updateProControls();
		this.updateAudioOnlyButton();
	}

	private makeIconButton(
		parent: HTMLElement,
		icon: string,
		label: string,
		extraClass?: string,
	): HTMLButtonElement {
		const button = parent.createEl("button", {
			cls: extraClass ? `vn-icon-btn ${extraClass}` : "vn-icon-btn",
			attr: { type: "button", "aria-label": label },
		});
		setIcon(button, icon);
		setTooltip(button, label);
		return button;
	}

	private updateSkipLabels(): void {
		if (!this.skipBackEl) return;
		this.skipBackEl.textContent = `−${this.plugin.settings.seekStep}s`;
		this.skipForwardEl.textContent = `+${this.plugin.settings.seekStep}s`;
		this.skipBackEl.setAttr("aria-label", `后退 ${this.plugin.settings.seekStep} 秒`);
		this.skipForwardEl.setAttr("aria-label", `前进 ${this.plugin.settings.seekStep} 秒`);
	}

	private updateZoomLabel(): void {
		if (this.zoomLabelEl) this.zoomLabelEl.textContent = `${Math.round(this.plugin.settings.zoom * 100)}%`;
	}

	private getCurrentSide(): VideoSide {
		return this.leaf.getRoot() === this.app.workspace.leftSplit ? "left" : "right";
	}

	private updateSideButton(): void {
		if (!this.moveSideButtonEl) return;
		const target: VideoSide = this.getCurrentSide() === "left" ? "right" : "left";
		const label = target === "left" ? "把视频移到左侧" : "把视频移到右侧";
		setIcon(this.moveSideButtonEl, target === "left" ? "panel-left" : "panel-right");
		setTooltip(this.moveSideButtonEl, label);
		this.moveSideButtonEl.setAttr("aria-label", label);
	}

	private renderPageTitle(): void {
		if (!this.pageTitleEl) return;
		const title = this.pageTitle || (this.currentUrl ? siteLabel(this.currentUrl) : "尚未打开视频");
		this.pageTitleEl.textContent = title;
		this.pageTitleEl.setAttr("title", title);
	}

	private submitUrl(): void {
		const normalized = normalizeInputUrl(this.urlInput.value);
		if (!normalized) {
			new Notice("请输入有效的 http(s) 视频网址");
			this.urlInput.focus();
			this.urlInput.select();
			return;
		}
		this.urlInput.value = normalized;
		this.openVideo(normalized);
	}

	private showHistoryMenu(event: MouseEvent): void {
		const menu = new Menu();
		const recent = this.plugin.data.recent;
		if (recent.length === 0) {
			menu.addItem((item) => item.setTitle("还没有观看记录").setDisabled(true));
		} else {
			for (const entry of recent) {
				const title = truncateText(entry.title || siteLabel(entry.url), 44);
				const label = entry.lastTime > 0 ? `${title} · ${formatTime(entry.lastTime)}` : title;
				menu.addItem((item) =>
					item
						.setTitle(label)
						.setIcon("history")
						.onClick(() => {
							this.openVideo(entry.url, { resumeAt: entry.lastTime });
						}),
				);
			}
			menu.addSeparator();
			menu.addItem((item) =>
				item
					.setTitle("清空观看记录")
					.setIcon("trash-2")
					.onClick(() => this.plugin.clearRecentVideos()),
			);
		}
		menu.showAtMouseEvent(event);
	}

	/** Open the page currently in the sidebar (or the current page if it is not yet bookmarked). */
	showFavoritesMenu(event?: MouseEvent): void {
		if (!this.uiReady) return;
		const menu = new Menu();
		const favorites = this.plugin.data.favorites;
		const currentKey = this.currentUrl ? canonicalHistoryKey(this.currentUrl) : "";
		if (favorites.length === 0) {
			menu.addItem((item) => item.setTitle("还没有收藏页面").setDisabled(true));
			menu.addItem((item) =>
				item.setTitle("打开网页后，点击页面栏的星标即可收藏").setDisabled(true),
			);
		} else {
			for (const entry of favorites) {
				const title = truncateText(entry.title || siteLabel(entry.url), 52);
				const isCurrent = entry.key === currentKey;
				menu.addItem((item) =>
					item
						.setTitle(isCurrent ? `${title}（当前）` : title)
						.setIcon(isCurrent ? "bookmark-check" : "bookmark")
						.onClick(() => {
							this.openVideo(entry.url);
						}),
				);
			}
			menu.addSeparator();
			menu.addItem((item) =>
				item
					.setTitle("清空页面收藏")
					.setIcon("trash-2")
					.onClick(() => this.plugin.clearFavorites()),
			);
		}
		if (event) {
			menu.showAtMouseEvent(event);
		} else if (this.favoritesButtonEl) {
			const rect = this.favoritesButtonEl.getBoundingClientRect();
			menu.showAtPosition({
				x: Math.max(8, Math.min(rect.left, window.innerWidth - 280)),
				y: rect.bottom + 4,
			});
		}
	}

	/** Refresh the star and bookmark indicator after favorites change. */
	refreshFavoriteIndicator(): void {
		if (!this.uiReady || !this.favoriteButtonEl || !this.favoritesButtonEl) return;
		const active = Boolean(this.currentUrl && this.plugin.isFavoritePage(this.currentUrl));
		this.favoriteButtonEl.classList.toggle("is-active", active);
		this.favoriteButtonEl.setAttr("aria-pressed", active ? "true" : "false");
		const label = active ? "取消收藏当前页面" : "收藏当前页面";
		setTooltip(this.favoriteButtonEl, label);
		this.favoriteButtonEl.setAttr("aria-label", label);
		this.favoriteButtonEl.disabled = !this.currentUrl;

		const total = this.plugin.data.favorites.length;
		this.favoritesButtonEl.classList.toggle("has-favorites", total > 0);
		this.favoritesButtonEl.setAttr("data-count", String(total));
		const menuLabel = total > 0 ? `页面收藏（${total} 个）` : "页面收藏";
		setTooltip(this.favoritesButtonEl, menuLabel);
		this.favoritesButtonEl.setAttr("aria-label", menuLabel);
	}

	private updateNavButtons(): void {
		if (!this.uiReady) return;
		const hasPage = Boolean(this.currentUrl && this.webviewEl);
		this.backButtonEl.disabled = !hasPage || !this.canGoBack;
		this.reloadButtonEl.disabled = !hasPage;
		this.externalButtonEl.disabled = !hasPage;
		this.zoomOutEl.disabled = !this.domReady || this.plugin.settings.zoom <= MIN_ZOOM + 0.001;
		this.zoomInEl.disabled = !this.domReady || this.plugin.settings.zoom >= MAX_ZOOM - 0.001;
		this.refreshFavoriteIndicator();
	}

	/**
	 * Electron 39's <webview>.canGoBack()/goBack() no longer reflect the guest's
	 * session history. The WebContents navigation history works across origins;
	 * the guest Navigation API and legacy webview methods are fallbacks.
	 */
	private async refreshCanGoBack(): Promise<void> {
		const wv = this.webviewEl;
		if (!wv || !this.domReady) return;
		const wc = getRemoteWebContents(wv);
		if (wc) {
			try {
				if (wc.navigationHistory) {
					// In Electron 39 canGoBack() can be false even when the active entry
					// has a predecessor; the active index is reliable.
					const activeIndex = wc.navigationHistory.getActiveIndex?.();
					this.canGoBack =
						typeof activeIndex === "number" ? activeIndex > 0 : wc.navigationHistory.canGoBack();
					this.backMode = "remote";
					this.updateNavButtons();
					return;
				}
				if (typeof wc.canGoBack === "function") {
					this.canGoBack = wc.canGoBack();
					this.backMode = "remote";
					this.updateNavButtons();
					return;
				}
			} catch {
				// Fall through to the in-page APIs below.
			}
		}
		let guestCanGoBack: boolean | null = null;
		try {
			const result = await wv.executeJavaScript(
				"(() => { const n = window.navigation; return n && typeof n.canGoBack === 'boolean' ? n.canGoBack : null; })()",
				false,
			);
			if (typeof result === "boolean") guestCanGoBack = result;
		} catch {
			// The guest may be between documents; the next dom-ready retries.
		}
		if (this.webviewEl !== wv || !this.domReady) return;
		if (guestCanGoBack !== null) {
			this.backMode = "guest";
			this.canGoBack = guestCanGoBack;
		} else {
			this.backMode = "native";
			try {
				this.canGoBack = wv.canGoBack();
			} catch {
				this.canGoBack = false;
			}
		}
		this.updateNavButtons();
	}

	private updateVideoControls(): void {
		if (!this.uiReady) return;
		const info = this.video;
		const found = Boolean(info.found);
		const duration = found && info.duration && Number.isFinite(info.duration) ? info.duration : 0;
		const current = found && info.currentTime && Number.isFinite(info.currentTime) ? info.currentTime : 0;

		if (!this.scrubbing) {
			this.progressEl.max = duration > 0 ? String(duration) : "100";
			this.progressEl.value = duration > 0 ? String(clampNumber(current, 0, duration)) : "0";
			const pct = duration > 0 ? clampNumber((current / duration) * 100, 0, 100) : 0;
			this.progressEl.style.setProperty("--vn-progress", `${pct}%`);
			this.currentTimeEl.textContent = found ? formatTime(current, duration >= 3600) : "00:00";
			this.durationEl.textContent = found ? (duration > 0 ? formatTime(duration, duration >= 3600) : "直播") : "00:00";
		}

		const isPlaying = found && !info.paused && !info.ended;
		const playLabel = isPlaying ? "暂停" : "播放";
		setIcon(this.playButtonEl, isPlaying ? "pause" : "play");
		this.playButtonEl.setAttr("aria-label", playLabel);
		setTooltip(this.playButtonEl, playLabel);

		this.progressEl.disabled = !found || duration <= 0;
		this.playButtonEl.disabled = !found;
		this.skipBackEl.disabled = !found;
		this.skipForwardEl.disabled = !found;
		this.speedSelectEl.disabled = !found;
		this.insertButtonEl.disabled = !found;
		// In audio-only mode the video is hidden on purpose, so a video-frame
		// screenshot would only capture a blank player. Restore the picture first.
		this.screenshotButtonEl.disabled = !found || this.capturing || this.audioOnly;
		this.screenshotLabelEl.textContent = this.capturing ? "截图中…" : "截图";
		this.screenshotButtonEl.toggleAttribute("aria-busy", this.capturing);

		// Keep the speed select in sync with the real playbackRate (sites may
		// change it themselves or the page may use a rate that is not preset).
		const actualRate =
			found && info.playbackRate && Number.isFinite(info.playbackRate)
				? Math.round(info.playbackRate * 100) / 100
				: this.plugin.settings.playbackRate;
		this.syncSpeedOption(actualRate);

		// Status line is only needed while loading or when no controllable video exists.
		this.statusEl.hidden = !this.currentUrl || found;
		if (!found && this.currentUrl) {
			this.statusTextEl.textContent = this.loading
				? "正在加载网页与视频…"
				: "未检测到可控制的视频，可直接使用网页里的播放器";
		}
		this.audioOnlyButtonEl.disabled = !found;
		this.updateAudioOnlyButton();
		this.updateAgentControls();
		this.rootEl?.classList.toggle("vn-video-ready", found);
	}

	private syncSpeedOption(rate: number): void {
		const exists = Array.from(this.speedSelectEl.options).some((option) => Number(option.value) === rate);
		if (exists) {
			if (this.extraRateOptionEl) {
				this.extraRateOptionEl.remove();
				this.extraRateOptionEl = null;
			}
		} else {
			if (this.extraRateOptionEl) this.extraRateOptionEl.remove();
			const option = this.speedSelectEl.createEl("option", {
				text: `${rate}×`,
				attr: { value: String(rate) },
			});
			this.extraRateOptionEl = option;
		}
		if (this.speedSelectEl.value !== String(rate)) this.speedSelectEl.value = String(rate);
	}

	private setLoading(loading: boolean): void {
		this.loading = loading;
		this.rootEl.classList.toggle("is-loading", loading);
		this.updateVideoControls();
	}

	private commitVideoInfo(info: VideoInfo): void {
		this.video = info.found
			? info
			: { ...EMPTY_VIDEO_INFO, url: this.currentUrl ?? "", title: this.pageTitle };
		if (info.found && info.title && info.title.trim()) {
			const nextTitle = info.title.trim();
			if (nextTitle !== this.pageTitle) {
				this.pageTitle = nextTitle;
				this.renderPageTitle();
			}
		}
		if (this.currentUrl) this.plugin.updateFavoriteTitle(this.currentUrl, this.pageTitle);
		this.updateVideoControls();
		if (info.found && this.currentUrl) {
			this.plugin.touchVideo({
				key: canonicalHistoryKey(this.currentUrl),
				url: this.currentUrl,
				title: this.pageTitle || siteLabel(this.currentUrl),
				lastTime: info.currentTime ?? 0,
				duration: info.duration ?? 0,
			});
		}
		this.sampleLearning(info);
	}

	/** Accumulates wall-clock time only while two adjacent polls both say "playing". */
	private sampleLearning(info: VideoInfo): void {
		const now = Date.now();
		const key = this.currentUrl ? canonicalHistoryKey(this.currentUrl) : "";
		const playing = Boolean(info.found && info.paused === false && info.ended !== true);
		const previous = this.learningTick;
		if (previous && previous.playing && playing && previous.key === key) {
			const elapsed = (now - previous.at) / 1000;
			if (elapsed > 0 && elapsed <= 10) {
				this.plugin.recordLearningTime(
					{
						url: this.currentUrl ?? info.url,
						courseTitle: info.courseTitle || this.pageTitle || info.title || siteLabel(this.currentUrl ?? ""),
						contentTitle: info.contentTitle || info.title || this.pageTitle,
						partIndex: info.partIndex,
						partTotal: info.partTotal,
						seconds: elapsed,
					},
					now,
				);
			}
		}
		this.learningTick = { key, at: now, playing };
	}

	private async callBridge<T = VideoInfo>(
		action: string,
		args: unknown[] = [],
		userGesture = false,
	): Promise<T | null> {
		const wv = this.webviewEl;
		if (!wv || !this.domReady) return null;
		const code = `(() => { const b = window.__videoNotesObsidianBridgeV1; return b ? b.dispatch(${JSON.stringify(
			action,
		)}, ${JSON.stringify(args)}) : null; })()`;
		try {
			const result = await wv.executeJavaScript(code, userGesture);
			if (result && typeof result === "object") return result as T;
			return null;
		} catch {
			return null;
		}
	}

	private async injectBridge(): Promise<void> {
		const wv = this.webviewEl;
		if (!wv) return;
		try {
			await wv.executeJavaScript(VIDEO_BRIDGE_SCRIPT, false);
		} catch (error) {
			console.debug("Video Notes: bridge injection failed", error);
		}
		if (this.webviewEl !== wv) return;
		try {
			await wv.executeJavaScript(LINK_HANDLER_SCRIPT, false);
		} catch {
			// Link rewriting is a convenience only.
		}
	}

	private async applyZoom(): Promise<void> {
		if (!this.webviewEl || !this.domReady) return;
		const zoom = this.plugin.settings.zoom;
		try {
			await Promise.resolve(this.webviewEl.setZoomFactor(zoom));
		} catch {
			// Ignore zoom failures on pages that do not support it.
		}
	}

	private ensureWebview(): WebviewTag {
		if (this.webviewEl) return this.webviewEl;
		const wv = createEl("webview" as keyof HTMLElementTagNameMap) as unknown as WebviewTag;
		wv.className = "vn-webview";
		wv.setAttribute("partition", this.plugin.getWebviewPartition());
		wv.setAttribute("webpreferences", "nodeIntegration=no,contextIsolation=yes");
		wv.setAttribute("allowpopups", "");

		// `did-start-loading` also fires for sub-frame activity (ads, chat widgets,
		// analytics, …), so it must not reset the main document's ready state.
		// Only a main-frame navigation starts a new document.
		wv.addEventListener("did-start-navigation", (event) => {
			const navigation = event as WebviewStartNavigationEvent;
			const sameDocument = navigation.isSameDocument === true || navigation.isInPlace === true;
			if (navigation.isMainFrame && !sameDocument) this.handleStartLoading();
		});
		wv.addEventListener("dom-ready", () => {
			void this.handleDomReady();
		});
		wv.addEventListener("did-stop-loading", () => this.handleStopLoading());
		wv.addEventListener("did-fail-load", (event) => this.handleFailLoad(event as WebviewNavigateEvent));
		wv.addEventListener("did-navigate", (event) => {
			this.handleNavigation((event as WebviewNavigateEvent).url);
			this.updateNavButtons();
			void this.refreshCanGoBack();
		});
		wv.addEventListener("did-navigate-in-page", (event) => {
			this.handleNavigation((event as WebviewNavigateEvent).url);
			this.updateNavButtons();
			void this.refreshCanGoBack();
		});
		wv.addEventListener("page-title-updated", (event) => {
			const title = (event as WebviewTitleEvent).title;
			if (typeof title === "string" && title.trim()) {
				this.pageTitle = title.trim();
				this.renderPageTitle();
				if (this.currentUrl) this.plugin.updateFavoriteTitle(this.currentUrl, this.pageTitle);
			}
		});

		this.stageEl.appendChild(wv);
		this.webviewEl = wv;
		return wv;
	}

	private handleStartLoading(): void {
		this.domReady = false;
		this.failed = false;
		this.scrubbing = false;
		this.rateAppliedKey = "";
		this.canGoBack = false;
		this.errorStateEl.hidden = true;
		this.video = { ...NO_VIDEO, url: this.currentUrl ?? "", title: this.pageTitle };
		this.setLoading(true);
		this.updateNavButtons();
	}

	private async handleDomReady(): Promise<void> {
		this.domReady = true;
		this.errorStateEl.hidden = true;
		await this.applyZoom();
		await this.injectBridge();
		if (this.audioOnly) await this.callBridge("applyAudioOnly", [true]);
		await this.syncVideoState();
		await this.refreshCanGoBack();
		this.updateNavButtons();
	}

	private handleStopLoading(): void {
		this.setLoading(false);
		if (this.domReady) void this.syncVideoState();
		this.updateNavButtons();
	}

	private handleFailLoad(event: WebviewNavigateEvent): void {
		if (event.isMainFrame === false) return;
		if (event.errorCode === -3) return; // ERR_ABORTED (a newer navigation was started)
		this.failed = true;
		this.domReady = false;
		this.setLoading(false);
		this.video = { ...NO_VIDEO, url: this.currentUrl ?? "", title: this.pageTitle };
		this.updateVideoControls();
		this.emptyStateEl.hidden = true;
		this.errorStateEl.hidden = false;
		const url = event.validatedURL || this.currentUrl || "";
		this.errorDetailEl.textContent = `${event.errorDescription || "加载失败"}（错误代码 ${event.errorCode ?? -1}）${
			url ? `\n${url}` : ""
		}`;
		this.rootEl.classList.add("vn-has-page");
		this.updateNavButtons();
	}

	private handleNavigation(url: string): void {
		if (!url || url === "about:blank" || !/^https?:/i.test(url)) return;
		const key = canonicalHistoryKey(url);
		const keyChanged = key !== this.lastNavigationKey;
		this.currentUrl = url;
		this.lastNavigationKey = key;
		this.learningTick = null;
		if (this.urlInput.value !== url && this.rootEl.ownerDocument.activeElement !== this.urlInput) {
			this.urlInput.value = url;
		}
		if (keyChanged) {
			this.pageTitle = "";
			this.rateAppliedKey = "";
			this.pendingSeek = null;
			this.pendingMoveResume = false;
			this.video = { ...NO_VIDEO, url, title: "" };
			this.updateVideoControls();
			this.renderPageTitle();
		}
	}

	private openVideo(input: string, options: { resumeAt?: number } = {}): void {
		const url = normalizeInputUrl(input);
		if (!url) return;

		if (this.currentUrl === url && this.webviewEl) {
			this.urlInput.value = url;
			this.reloadPage(options.resumeAt);
			return;
		}

		this.currentUrl = url;
		this.lastNavigationKey = canonicalHistoryKey(url);
		this.pageTitle = "";
		this.video = { ...NO_VIDEO, url, title: "" };
		this.domReady = false;
		this.failed = false;
		this.scrubbing = false;
		this.rateAppliedKey = "";
		this.pendingStateUrl = null;
		this.pendingSeek =
			options.resumeAt !== undefined && options.resumeAt > 0.5
				? { seconds: options.resumeAt, key: canonicalHistoryKey(url) }
				: null;
		this.urlInput.value = url;
		this.emptyStateEl.hidden = true;
		this.errorStateEl.hidden = true;
		this.rootEl.classList.add("vn-has-page");
		this.renderPageTitle();
		this.setLoading(true);

		const wv = this.ensureWebview();
		this.updateNavButtons();
		try {
			wv.src = url;
		} catch (error) {
			this.showLoadFailure(error instanceof Error ? error.message : String(error));
		}
	}

	private showLoadFailure(message: string): void {
		this.domReady = false;
		this.setLoading(false);
		this.emptyStateEl.hidden = true;
		this.errorStateEl.hidden = false;
		this.errorDetailEl.textContent = message;
		this.updateVideoControls();
	}

	private reloadPage(resumeAt?: number): void {
		if (!this.currentUrl || !this.webviewEl) return;
		// Normally a reload keeps the current position. A history entry for the
		// same URL supplies an explicit resume time and must win over the
		// position that is currently playing.
		const seconds =
			resumeAt !== undefined ? resumeAt : this.video.found ? (this.video.currentTime ?? 0) : 0;
		if (seconds > 0.5) {
			this.pendingSeek = { seconds, key: canonicalHistoryKey(this.currentUrl) };
		} else if (resumeAt !== undefined) {
			this.pendingSeek = null;
		}
		this.errorStateEl.hidden = true;
		this.failed = false;
		this.rateAppliedKey = "";
		this.domReady = false;
		this.setLoading(true);
		try {
			this.webviewEl.reload();
		} catch {
			try {
				void this.webviewEl.loadURL(this.currentUrl);
			} catch (error) {
				this.showLoadFailure(error instanceof Error ? error.message : String(error));
			}
		}
	}

	private goBack(): void {
		const wv = this.webviewEl;
		if (!wv || !this.currentUrl || !this.canGoBack) return;
		this.pendingSeek = null;
		this.errorStateEl.hidden = true;
		this.canGoBack = false;
		this.updateNavButtons();
		if (this.backMode === "remote") {
			const wc = getRemoteWebContents(wv);
			try {
				if (wc?.navigationHistory) {
					const history = wc.navigationHistory;
					const activeIndex = history.getActiveIndex?.();
					if (typeof activeIndex === "number") {
						if (activeIndex > 0 && history.goToIndex) {
							history.goToIndex(activeIndex - 1);
							return;
						}
					} else if (history.canGoBack()) {
						history.goBack();
						return;
					}
				}
				if (wc && typeof wc.goBack === "function") {
					wc.goBack();
					return;
				}
			} catch {
				// Fall through to the in-page history API.
			}
		}
		if (this.backMode !== "native") {
			// The guest's own history.back() works in Electron 39 where <webview>.goBack() is a no-op.
			void wv.executeJavaScript("history.back(); true", true).catch(() => undefined);
			return;
		}
		try {
			wv.goBack();
		} catch {
			this.canGoBack = false;
			this.updateNavButtons();
		}
	}

	private adjustZoom(delta: number): void {
		const next = clampNumber(Math.round((this.plugin.settings.zoom + delta) * 10) / 10, MIN_ZOOM, MAX_ZOOM);
		if (next === this.plugin.settings.zoom) return;
		this.plugin.settings.zoom = next;
		this.updateZoomLabel();
		this.updateNavButtons();
		void this.applyZoom();
		void this.plugin.saveSettings();
	}

	private async syncVideoState(): Promise<void> {
		if (!this.webviewEl || !this.domReady || this.syncing || this.scrubbing || !this.currentUrl) return;
		this.syncing = true;
		try {
			let info = await this.callBridge("info");
			if (!info || !this.webviewEl || !this.domReady) return;
			if (!info.found) {
				this.pendingMoveResume = false;
				this.commitVideoInfo(info);
				return;
			}

			const key = canonicalHistoryKey(this.currentUrl);
			if (this.pendingSeek && this.pendingSeek.key === key) {
				const target = this.pendingSeek.seconds;
				const duration = info.duration ?? 0;
				const clamped = duration > 0 ? Math.min(target, Math.max(0, duration - 0.1)) : target;
				this.pendingSeek = null;
				const afterSeek = await this.callBridge("seek", [clamped]);
				if (afterSeek && afterSeek.found) info = afterSeek;
			}

			if (this.rateAppliedKey !== key) {
				this.rateAppliedKey = key;
				const desired = this.plugin.settings.playbackRate;
				const actual = info.playbackRate ?? 1;
				if (Math.abs(actual - desired) > 0.01) {
					const afterRate = await this.callBridge("setRate", [desired]);
					if (afterRate && afterRate.found) info = afterRate;
				}
			}

			if (!this.webviewEl || !this.domReady) return;
			if (this.pendingMoveResume) {
				this.pendingMoveResume = false;
				if (info.found && info.paused === true) {
					const afterPlay = await this.callBridge("toggle", [], true);
					if (afterPlay && afterPlay.found) info = afterPlay;
				}
			}
			this.commitVideoInfo(info);
		} finally {
			this.syncing = false;
		}
	}

	private async togglePlay(): Promise<void> {
		if (!this.video.found) return;
		const info = await this.callBridge("toggle", [], true);
		if (info) this.commitVideoInfo(info);
	}

	private async skipBy(delta: number): Promise<void> {
		if (!this.video.found) return;
		const info = await this.callBridge("seekBy", [delta], true);
		if (info) this.commitVideoInfo(info);
	}

	private async seekTo(seconds: number): Promise<void> {
		const info = await this.callBridge("seek", [seconds], true);
		if (info) this.commitVideoInfo(info);
	}

	private async setPlaybackRate(rate: number): Promise<void> {
		this.plugin.settings.playbackRate = rate;
		this.rateAppliedKey = this.currentUrl ? canonicalHistoryKey(this.currentUrl) : "";
		const info = await this.callBridge("setRate", [rate], true);
		if (info) this.commitVideoInfo(info);
		await this.plugin.saveSettings();
	}

	private handleScrubInput(): void {
		this.scrubbing = true;
		const value = Number(this.progressEl.value);
		const duration = this.video.duration ?? 0;
		const pct = duration > 0 ? clampNumber((value / duration) * 100, 0, 100) : 0;
		this.progressEl.style.setProperty("--vn-progress", `${pct}%`);
		this.currentTimeEl.textContent = formatTime(value, duration >= 3600);
	}

	private commitScrub(): void {
		if (!this.scrubbing) return;
		this.scrubbing = false;
		const value = Number(this.progressEl.value);
		if (Number.isFinite(value)) void this.seekTo(value);
	}
}
