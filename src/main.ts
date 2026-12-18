import {
	App,
	MarkdownView,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	normalizePath,
	requestUrl,
	type Editor,
	type WorkspaceLeaf,
} from "obsidian";
import { VIEW_TYPE_VIDEO_NOTES, VideoNotesView } from "./view";
import {
	DEEPSEEK_ASR_SAMPLE_RATE,
	encodePcm16MonoWav,
	resolveDeepSeekAsrEndpoint,
	splitPcm16Chunks,
} from "./audio";
import {
	favoriteBookmarkUri,
	favoriteUrlFromBookmarkUri,
	normaliseFavorites,
	VIDEO_NOTES_FAVORITE_ACTION,
	type CoreBookmarkItem,
	type CoreBookmarksPlugin,
} from "./favorites";
import {
	DEFAULT_SETTINGS,
	MAX_ZOOM,
	MIN_ZOOM,
	PLAYBACK_RATES,
	SEEK_STEPS,
	normaliseSettings,
	type RecentVideo,
	type AudioCaptureResult,
	type AudioCaptureStatus,
	type VideoNotesData,
	type VideoNotesSettings,
} from "./types";
import {
	buildCoursewareBlock,
	buildCoursewarePrompt,
	buildOrganizedBlock,
	buildOrganizePrompt,
	buildStudyPlanBlock,
	buildStudyPlanPrompt,
	cleanAgentMarkdown,
	extractAgentMaterial,
	removeLastAgentBlock,
	type AgentTask,
} from "./agent";
import {
	applyResearchQuotes,
	buildResearchQuery,
	searchReliableResearch,
	type ResearchSource,
} from "./research";
import {
	buildChatSystemPrompt,
	normaliseChatStore,
	parseChatCompletion,
	rememberFact,
	type ApiChatMessage,
	type ChatCompletionResult,
	type ChatStore,
} from "./chat";
import {
	getChatToolDefinitions,
	normaliseNotePathInput,
	parseToolArguments,
	appendNoteText,
	replaceNoteText,
	type ChatToolDefinition,
	type ChatToolExecution,
} from "./note-tools";
import { VideoNotesChatModal } from "./chat-modal";
import {
	emptyLearningStore,
	generateLearningReport,
	learningReportBlock,
	normaliseLearningReportFolder,
	pruneLearningStore,
	recordLearningSession,
	upsertManagedLearningBlock,
	type LearningInput,
	type LearningPeriod,
	type LearningReport,
	type LearningReportRequest,
	normaliseLearningStore,
} from "./learning";
import { VideoNotesLearningReportModal } from "./learning-report-modal";
import { VideoNotesProModal } from "./pro-modal";
import { PRO_PRICE_CNY, PRO_PURCHASE_URL, verifyProLicense } from "./pro";
import {
	canonicalHistoryKey,
	clampNumber,
	DEFAULT_SCREENSHOT_FOLDER,
	formatCitation,
	formatTime,
	getTimestampFromUrl,
	normaliseScreenshotFolder,
	normalizeInputUrl,
	screenshotFileName,
	siteLabel,
	truncateText,
	wrapSelectionAsTimestampLink,
	type CitationContext,
	type CitationMode,
	type VideoSide,
} from "./utils";

const MAX_RECENT_VIDEOS = 12;
const AGENT_MAX_RECORDING_SECONDS = 4 * 60 * 60;
const DEEPSEEK_DEFAULT_API_BASE = "https://api.deepseek.com";
const DEEPSEEK_DEFAULT_CHAT_MODEL = "deepseek-flash";

interface RecentVideoInput {
	key: string;
	url: string;
	title: string;
	lastTime: number;
	duration: number;
}

interface WorkspaceTabGroup {
	children?: WorkspaceLeaf[];
	insertChild?: (index: number, child: WorkspaceLeaf) => void;
	removeChild?: (child: WorkspaceLeaf) => void;
	selectTabIndex?: (index: number) => void;
}

export default class VideoNotesPlugin extends Plugin {
	settings: VideoNotesSettings = { ...DEFAULT_SETTINGS };
	data!: VideoNotesData;

	private lastMarkdownLeaf: WorkspaceLeaf | null = null;
	private saveTimer: number | null = null;
	private saveDirty = false;
	private agentTask: AgentTask | null = null;
	private agentRecording = false;
	private agentStopRequested = false;
	private chatModal: VideoNotesChatModal | null = null;
	private learningReportModal: VideoNotesLearningReportModal | null = null;

	isProUnlocked(): boolean {
		return verifyProLicense(this.settings.proLicenseKey).valid;
	}

	/** Shows the local unlock dialog instead of running a Pro-only action. */
	private requirePro(feature: string): boolean {
		if (this.isProUnlocked()) return true;
		new VideoNotesProModal(this.app, this, feature).open();
		return false;
	}

	async onload(): Promise<void> {
		await this.loadSettings();

		this.registerView(VIEW_TYPE_VIDEO_NOTES, (leaf) => new VideoNotesView(leaf, this));

		this.addRibbonIcon("monitor-play", "打开视频旁注", () => {
			void this.activateView();
		});

		this.addCommand({
			id: "open-video-notes",
			name: "打开视频旁注侧栏",
			callback: () => void this.activateView(),
		});
		this.addCommand({
			id: "insert-video-timestamp",
			name: "插入当前视频时间戳",
			callback: () => void this.insertTimestamp(),
		});
		this.addCommand({
			id: "copy-video-timestamp",
			name: "复制当前视频时间戳",
			callback: () => void this.copyTimestamp(),
		});
		this.addCommand({
			id: "wrap-selection-as-timestamp-link",
			name: "把选中的文字包成时间戳链接",
			callback: () => void this.wrapSelectionWithTimestamp(),
		});
		this.addCommand({
			id: "screenshot-video-to-note",
			name: "截图视频并插入当前笔记",
			callback: () => void this.insertScreenshot(),
		});
		this.addCommand({
			id: "toggle-video-side",
			name: "把视频切换到另一侧栏",
			callback: () => void this.toggleVideoSide(),
		});
		this.addCommand({
			id: "toggle-page-favorite",
			name: "收藏或取消收藏当前页面",
			callback: () => void this.toggleFavoriteForCurrentPage(),
		});
		this.addCommand({
			id: "open-page-favorites",
			name: "打开页面收藏夹",
			callback: () => void this.openFavorites(),
		});
		this.addCommand({
			id: "ai-generate-courseware",
			name: "AI：提取语音并生成课件",
			callback: () => void this.handleAgentButton("courseware"),
		});
		this.addCommand({
			id: "ai-organize-my-notes",
			name: "AI：整理我的碎片笔记",
			callback: () => void this.handleAgentButton("organize"),
		});
		this.addCommand({
			id: "ai-study-plan",
			name: "AI：生成阶段总结与学习计划",
			callback: () => void this.handleAgentButton("study-plan"),
		});
		this.addCommand({
			id: "ai-open-chat",
			name: "AI：打开学习对话",
			callback: () => this.openChatDialog(),
		});
		this.addCommand({
			id: "ai-undo-organized-notes",
			name: "AI：撤销上一次整理笔记",
			callback: () => void this.undoLastOrganizedNotes(),
		});
		this.addCommand({
			id: "learning-open-report",
			name: "学习记录：打开学习日报与周报",
			callback: () => this.openLearningReportDialog("day"),
		});

		this.addSettingTab(new VideoNotesSettingTab(this.app, this));

		this.registerObsidianProtocolHandler(VIDEO_NOTES_FAVORITE_ACTION, (params) => {
			void this.openFavoriteFromBookmark(typeof params.url === "string" ? params.url : "");
		});

		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf?.view instanceof MarkdownView) this.lastMarkdownLeaf = leaf;
				// The built-in Bookmarks view can be created lazily from a
				// deferred view when the user first opens its tab. In that case
				// its initial render may happen before this plugin's latest
				// sync. Nudge it after the tab is actually visible.
				if (leaf?.view.getViewType() === "bookmarks") {
					window.setTimeout(() => this.refreshCoreBookmarkViews(), 150);
				}
			}),
		);

		this.registerMarkdownPostProcessor((element) => this.markTimestampLinks(element));
		this.registerDomEvent(document, "click", (event) => this.handleTimestampLinkClick(event), true);

		this.app.workspace.onLayoutReady(() => {
			const view = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (view) this.lastMarkdownLeaf = view.leaf;
			const videoLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_VIDEO_NOTES)[0];
			const actualSide = videoLeaf ? this.getLeafSide(videoLeaf) : null;
			if (actualSide && actualSide !== this.settings.videoSide) {
				this.settings.videoSide = actualSide;
				void this.saveSettings();
			}
			// Favourites made before the Bookmark integration (or while Obsidian
			// was closed) need to appear in the core Bookmarks pane as well.
			this.syncFavoriteBookmarks();
		});
	}

	onunload(): void {
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		if (this.saveDirty) {
			this.saveDirty = false;
			void this.saveData(this.data);
		}
		this.app.workspace.detachLeavesOfType(VIEW_TYPE_VIDEO_NOTES);
	}

	// -------------------------------------------------------------- persistence
	private async loadSettings(): Promise<void> {
		const raw = (await this.loadData()) as Partial<VideoNotesData> | null;
		this.settings = normaliseSettings(raw?.settings);

		const rawRecent: unknown[] = Array.isArray(raw?.recent) ? (raw?.recent as unknown[]) : [];
		const seen = new Set<string>();
		const recent: RecentVideo[] = [];
		for (const item of rawRecent) {
			const entry = this.sanitiseRecentVideo(item);
			if (!entry || seen.has(entry.key)) continue;
			seen.add(entry.key);
			recent.push(entry);
			if (recent.length >= MAX_RECENT_VIDEOS) break;
		}

		let lastVideo = this.sanitiseRecentVideo(raw?.lastVideo);
		if (lastVideo) {
			const existing = recent.find((entry) => entry.key === lastVideo?.key);
			if (existing) lastVideo = existing;
			else recent.unshift(lastVideo);
		} else {
			lastVideo = recent[0] ?? null;
		}
		const favorites = normaliseFavorites(raw?.favorites);

		this.data = {
			settings: this.settings,
			recent: recent.slice(0, MAX_RECENT_VIDEOS),
			lastVideo,
			favorites,
			chat: normaliseChatStore(raw?.chat),
			learning: pruneLearningStore(normaliseLearningStore(raw?.learning), Date.now()),
		};
	}

	private sanitiseRecentVideo(value: unknown): RecentVideo | null {
		if (!value || typeof value !== "object") return null;
		const raw = value as Record<string, unknown>;
		if (typeof raw.url !== "string") return null;
		const url = normalizeInputUrl(raw.url);
		if (!url) return null;
		const finite = (input: unknown, fallback = 0): number => {
			const number = Number(input);
			return Number.isFinite(number) && number >= 0 ? number : fallback;
		};
		const title =
			typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 300) : siteLabel(url);
		return {
			key: canonicalHistoryKey(url),
			url,
			title,
			lastTime: finite(raw.lastTime),
			duration: finite(raw.duration),
			visitedAt: finite(raw.visitedAt, Date.now()),
		};
	}

	/** Write settings and history immediately. */
	async saveSettings(): Promise<void> {
		this.data.settings = this.settings;
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		this.saveDirty = false;
		await this.saveData(this.data);
	}

	/** Coalesce frequent progress updates into one write. */
	private saveSoon(delay = 1500): void {
		this.data.settings = this.settings;
		this.saveDirty = true;
		// Throttle rather than debounce: while a video plays, progress changes
		// roughly once a second. Resetting the timer on every change would mean
		// the new position is never written until playback stops.
		if (this.saveTimer === null) {
			this.saveTimer = window.setTimeout(() => {
				this.saveTimer = null;
				void this.flushPendingSave();
			}, delay);
		}
	}

	private async flushPendingSave(): Promise<void> {
		if (!this.saveDirty) return;
		this.saveDirty = false;
		try {
			await this.saveData(this.data);
		} catch (error) {
			console.error("视频旁注：保存观看进度失败", error);
		}
	}

	// ------------------------------------------------------------- webview data
	getWebviewPartition(): string {
		const adapter = this.app.vault.adapter as { getBasePath?: () => string };
		let base: string;
		try {
			base = adapter.getBasePath?.() ?? this.app.vault.getName();
		} catch {
			base = this.app.vault.getName();
		}
		// FNV-1a, only to keep the partition name short; it is not a security boundary.
		let hash = 0x811c9dc5;
		for (let index = 0; index < base.length; index += 1) {
			hash ^= base.charCodeAt(index);
			hash = Math.imul(hash, 0x01000193);
		}
		return `persist:video-notes-${(hash >>> 0).toString(36)}`;
	}

	touchVideo(input: RecentVideoInput): void {
		const now = Date.now();
		const lastTime = Math.max(0, Number.isFinite(input.lastTime) ? input.lastTime : 0);
		const duration = Math.max(0, Number.isFinite(input.duration) ? input.duration : 0);
		const title = input.title.trim() || siteLabel(input.url);
		let entry = this.data.recent.find((candidate) => candidate.key === input.key);
		let changed = false;

		if (!entry) {
			entry = {
				key: input.key,
				url: input.url,
				title,
				lastTime,
				duration,
				visitedAt: now,
			};
			this.data.recent.unshift(entry);
			changed = true;
		} else {
			if (entry.url !== input.url) {
				entry.url = input.url;
				changed = true;
			}
			if (entry.title !== title) {
				entry.title = title;
				changed = true;
			}
			if (Math.abs(entry.lastTime - lastTime) >= 1) {
				entry.lastTime = lastTime;
				changed = true;
			}
			if (Math.abs(entry.duration - duration) >= 1) {
				entry.duration = duration;
				changed = true;
			}
		}

		const previousLast = this.data.lastVideo;
		if (!previousLast || previousLast.key !== input.key) {
			entry.visitedAt = now;
			this.data.recent = [entry, ...this.data.recent.filter((candidate) => candidate !== entry)].slice(
				0,
				MAX_RECENT_VIDEOS,
			);
			changed = true;
		}
		if (previousLast !== entry) {
			this.data.lastVideo = entry;
			changed = true;
		}

		if (changed) this.saveSoon();
	}

	clearRecentVideos(): void {
		this.data.recent = [];
		// Keep the currently playing item out of "last video" only if it is not
		// currently being polled; the active sidebar will re-add itself on the
		// next update, which is the expected "current video is still recent" behaviour.
		this.data.lastVideo = null;
		void this.saveSettings();
		new Notice("已清空视频观看记录");
	}

	// -------------------------------------------------------- page favorites
	isFavoritePage(url: string): boolean {
		const key = canonicalHistoryKey(url);
		return this.data.favorites.some((entry) => entry.key === key);
	}

	private getCoreBookmarksPlugin(): CoreBookmarksPlugin | null {
		const host = this.app as unknown as {
			internalPlugins?: { getEnabledPluginById?: (id: string) => unknown };
		};
		try {
			const candidate = host.internalPlugins?.getEnabledPluginById?.("bookmarks");
			if (!candidate || typeof candidate !== "object") return null;
			const bookmarks = candidate as Partial<CoreBookmarksPlugin>;
			if (
				typeof bookmarks.getBookmarks !== "function" ||
				typeof bookmarks.addItem !== "function" ||
				typeof bookmarks.removeItem !== "function"
			) {
				return null;
			}
			return bookmarks as CoreBookmarksPlugin;
		} catch (error) {
			console.warn("视频旁注：无法读取 Obsidian 书签", error);
			return null;
		}
	}

	/**
	 * Mirror the favourites list into Obsidian's built-in Bookmarks pane.
	 * Each bookmark points back to this plugin with an obsidian:// URL so a
	 * click opens the page in our sidebar instead of the system browser.
	 *
	 * This is deliberately best-effort: the built-in Bookmarks plugin may be
	 * disabled, and favourites must keep working inside our own menu either way.
	 */
	syncFavoriteBookmarks(): void {
		const bookmarks = this.getCoreBookmarksPlugin();
		if (!bookmarks) return;

		try {
			const favoritesByKey = new Map(this.data.favorites.map((entry) => [entry.key, entry]));
			const found = new Set<string>();
			for (const item of [...bookmarks.getBookmarks()]) {
				const key = this.getManagedBookmarkKey(item);
				if (!key) continue;
				const favorite = favoritesByKey.get(key);
				if (!favorite || found.has(key)) {
					bookmarks.removeItem(item);
					continue;
				}
				found.add(key);
				const nextUri = favoriteBookmarkUri(favorite.url);
				if (item.url !== nextUri || item.title !== favorite.title) {
					item.url = nextUri;
					item.title = favorite.title;
					bookmarks.editItem?.(item);
				}
			}
			for (const favorite of this.data.favorites) {
				if (found.has(favorite.key)) continue;
				bookmarks.addItem({
					type: "url",
					title: favorite.title,
					url: favoriteBookmarkUri(favorite.url),
					ctime: favorite.addedAt,
				});
			}
			// An already-loaded Bookmarks view listens for the core plugin's
			// change event. Trigger its update explicitly as well so a view
			// that was created just before this sync still shows the result.
			this.refreshCoreBookmarkViews();
		} catch (error) {
			console.warn("视频旁注：同步 Obsidian 书签失败", error);
		}
	}

	private refreshCoreBookmarkViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType("bookmarks")) {
			const view = leaf.view as unknown as { requestUpdate?: () => void };
			if (typeof view.requestUpdate === "function") view.requestUpdate();
		}
	}

	private getManagedBookmarkKey(item: CoreBookmarkItem): string | null {
		if (item.type !== "url") return null;
		const url = favoriteUrlFromBookmarkUri(item.url);
		return url ? canonicalHistoryKey(url) : null;
	}

	/**
	 * Add or remove a page from favorites. The canonical URL key keeps the
	 * favorite state consistent when the embedded site adds share/tracking
	 * parameters to the address bar.
	 */
	async toggleFavoritePage(input: { url: string; title?: string }): Promise<boolean> {
		const url = normalizeInputUrl(input.url);
		if (!url) return false;
		const key = canonicalHistoryKey(url);
		const index = this.data.favorites.findIndex((entry) => entry.key === key);
		if (index >= 0) {
			const [removed] = this.data.favorites.splice(index, 1);
			await this.saveSettings();
			this.syncFavoriteBookmarks();
			this.refreshFavoriteIndicators();
			new Notice(`已取消收藏：${truncateText(removed.title || siteLabel(url), 48)}`);
			return false;
		}
		const title = (input.title?.trim() || siteLabel(url)).slice(0, 300);
		this.data.favorites.unshift({ key, url, title, addedAt: Date.now() });
		await this.saveSettings();
		this.syncFavoriteBookmarks();
		this.refreshFavoriteIndicators();
		new Notice(`已收藏页面：${truncateText(title, 48)}`);
		return true;
	}

	async toggleFavoriteForCurrentPage(): Promise<void> {
		const page = this.getVideoView()?.getCurrentPageInfo() ?? null;
		if (!page) {
			new Notice("请先在视频旁注侧栏中打开一个网页，再收藏。");
			return;
		}
		await this.toggleFavoritePage(page);
	}

	/** Keep a saved title in sync after the page or its video title finishes loading. */
	updateFavoriteTitle(url: string, title: string): void {
		const normalized = normalizeInputUrl(url);
		const candidate = title.trim().slice(0, 300);
		if (!normalized || !candidate) return;
		const key = canonicalHistoryKey(normalized);
		const entry = this.data.favorites.find((item) => item.key === key);
		if (!entry) return;
		let changed = false;
		if (entry.title !== candidate) {
			entry.title = candidate;
			changed = true;
		}
		if (entry.url !== normalized) {
			entry.url = normalized;
			changed = true;
		}
		if (changed) {
			this.saveSoon();
			this.syncFavoriteBookmarks();
		}
	}

	clearFavorites(): void {
		if (this.data.favorites.length === 0) return;
		this.data.favorites = [];
		this.syncFavoriteBookmarks();
		void this.saveSettings();
		this.refreshFavoriteIndicators();
		new Notice("已清空页面收藏");
	}

	refreshFavoriteIndicators(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_VIDEO_NOTES)) {
			if (leaf.view instanceof VideoNotesView) leaf.view.refreshFavoriteIndicator();
		}
	}

	async openFavorites(): Promise<void> {
		await this.activateView();
		this.getVideoView()?.showFavoritesMenu();
	}

	private async openFavoriteFromBookmark(input: string): Promise<void> {
		const url = normalizeInputUrl(input);
		if (!url) {
			new Notice("这个页面收藏链接无效，无法打开。");
			return;
		}
		await this.activateView();
		this.getVideoView()?.openFavoriteBookmark(url);
	}

	// ------------------------------------------------------------ study records
	openLearningReportDialog(period: LearningPeriod = "day"): void {
		if (!this.requirePro("学习日报、周报和月报")) return;
		if (this.learningReportModal) {
			this.learningReportModal.setPeriod(period);
			this.learningReportModal.focus();
			return;
		}
		this.learningReportModal = new VideoNotesLearningReportModal(this.app, this, period);
		this.learningReportModal.open();
	}

	learningReportModalClosed(modal: VideoNotesLearningReportModal): void {
		if (this.learningReportModal === modal) this.learningReportModal = null;
	}

	/**
	 * Called by the video view only after two consecutive polls both reported
	 * real playback. Pausing, seeking and page navigation never count as study.
	 */
	recordLearningTime(input: LearningInput, now = Date.now()): void {
		if (!this.settings.learningTrackingEnabled) return;
		if (recordLearningSession(this.data.learning, input, now)) {
			this.saveSoon();
		}
	}

	clearLearningRecords(): void {
		this.data.learning = emptyLearningStore();
		void this.saveSettings();
		new Notice("已清空学习记录。");
	}

	private async ensureLearningFolder(folderPath: string): Promise<void> {
		const parts = normalizePath(folderPath).split("/").filter(Boolean);
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (this.app.vault.getAbstractFileByPath(current)) continue;
			try {
				await this.app.vault.createFolder(current);
			} catch (error) {
				// A concurrent save may have created the same folder.
				if (!this.app.vault.getAbstractFileByPath(current)) throw error;
			}
		}
	}

	/** Write a report into the configured folder, updating a previously generated block in place. */
	async saveLearningReport(report: LearningReport): Promise<string> {
		const baseFolder = normaliseLearningReportFolder(this.settings.learningReportFolder);
		const folder = normalizePath(`${baseFolder}/${report.folderName}`);
		await this.ensureLearningFolder(folder);
		const path = normalizePath(`${folder}/${report.fileName}`);
		const block = learningReportBlock(report);
		const existing = this.app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) {
			const previous = await this.app.vault.read(existing);
			await this.app.vault.modify(existing, upsertManagedLearningBlock(previous, report.fileId, block));
		} else if (existing) {
			throw new Error(`无法保存学习报告：${path} 已存在但不是文件。`);
		} else {
			await this.app.vault.create(path, `${block}\n`);
		}
		return path;
	}

	// ------------------------------------------------------------------ AI Agent
	/** Open the persistent, multi-conversation AI chat dialog. */
	openChatDialog(): void {
		if (!this.requirePro("AI 对话")) return;
		if (this.chatModal) {
			this.chatModal.focusInput();
			return;
		}
		this.chatModal = new VideoNotesChatModal(this.app, this);
		this.chatModal.open();
	}

	chatModalClosed(modal: VideoNotesChatModal): void {
		if (this.chatModal === modal) this.chatModal = null;
	}

	/** Chat needs the same chat-completions endpoint and model as the Agent. */
	chatConfigError(): string | null {
		return this.agentConfigError("organize");
	}

	/** Label for the note the chat tools will use when no path is supplied. */
	chatActiveNoteLabel(): string {
		return this.getActiveMarkdownView()?.file?.basename ?? "";
	}

	/** One native-tool-calling chat-completions round. */
	async requestChatCompletion(
		messages: ApiChatMessage[],
		tools: ChatToolDefinition[],
	): Promise<ChatCompletionResult> {
		if (!this.isProUnlocked()) throw new Error("AI 对话需要「视频旁注 Pro」授权。");
		const settings = this.settings;
		const url = this.agentApiEndpoint(settings.agentApiBaseUrl, "chat/completions");
		if (!url || !settings.agentChatModel.trim()) {
			throw new Error("AI 对话的 API 地址或文本模型尚未设置。");
		}
		const body: Record<string, unknown> = {
			model: settings.agentChatModel.trim(),
			messages,
		};
		if (tools.length > 0) body.tools = tools;
		const data = await this.postAgentJson(url, settings.agentApiKey, body);
		return parseChatCompletion(data);
	}

	/** Resolve an explicit note path, or the note the user was last editing. */
	private async resolveChatNoteTarget(
		pathArg: unknown,
	): Promise<{ error: string } | { file: TFile; view: MarkdownView | null; content: string; selection: string }> {
		const pathText = typeof pathArg === "string" ? pathArg.trim() : "";
		if (!pathText) {
			const view = this.getActiveMarkdownView();
			if (!view?.file) {
				return { error: "当前没有打开的 Markdown 笔记。请先打开一篇笔记，或在工具里提供 path。" };
			}
			return {
				file: view.file,
				view,
				content: view.editor.getValue(),
				selection: view.editor.getSelection(),
			};
		}
		const path = normaliseNotePathInput(pathText);
		if (!path) {
			return { error: "笔记路径无效。请使用相对库的 .md 路径，例如 课程/极限.md（不能是绝对路径或包含 ..）。" };
		}
		const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
		if (!(file instanceof TFile)) return { error: `找不到 Markdown 笔记：${path}` };
		if (file.extension.toLowerCase() !== "md") return { error: `只能操作 Markdown 笔记：${path}` };
		const active = this.getActiveMarkdownView();
		if (active?.file?.path === file.path) {
			return {
				file,
				view: active,
				content: active.editor.getValue(),
				selection: active.editor.getSelection(),
			};
		}
		return { file, view: null, content: await this.app.vault.read(file), selection: "" };
	}

	private chatToolFailure(tool: string, message: string): ChatToolExecution {
		return {
			result: JSON.stringify({ ok: false, error: message }),
			action: { tool, summary: `${tool} 失败：${truncateText(message, 90)}`, ok: false },
		};
	}

	/**
	 * Execute one model-requested tool. Every outcome is returned to the model
	 * as JSON; actual note changes only happen here, after the model calls us.
	 */
	async executeChatTool(tool: string, args: Record<string, unknown>): Promise<ChatToolExecution> {
		try {
			if (tool === "read_note") {
				const target = await this.resolveChatNoteTarget(args.path);
				if ("error" in target) return this.chatToolFailure(tool, target.error);
				const limit = 24000;
				const truncated = target.content.length > limit;
				const result = {
					ok: true,
					path: target.file.path,
					title: target.file.basename,
					content: target.content.slice(0, limit),
					truncated,
					totalCharacters: target.content.length,
					selectedText: target.selection.slice(0, 8000),
				};
				return {
					result: JSON.stringify(result),
					action: {
						tool,
						summary: `读取《${target.file.basename}》${truncated ? "（内容较长，已截取开头）" : ""}`,
						ok: true,
					},
				};
			}

			if (tool === "search_notes") {
				const query = typeof args.query === "string" ? args.query.trim() : "";
				if (!query) return this.chatToolFailure(tool, "search_notes 需要非空的 query。");
				const rawLimit = Number(args.limit);
				const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(1, Math.floor(rawLimit))) : 8;
				const lowered = query.toLowerCase();
				const tokens = lowered.split(/\s+/).filter(Boolean);
				const matches: Array<{ path: string; title: string; snippet: string; score: number; mtime: number }> = [];
				await Promise.all(
					this.app.vault.getMarkdownFiles().map(async (file) => {
						let content = "";
						try {
							content = await this.app.vault.cachedRead(file);
						} catch {
							return;
						}
						const lowerPath = file.path.toLowerCase();
						const lowerTitle = file.basename.toLowerCase();
						const lowerContent = content.toLowerCase();
						let score = 0;
						if (lowerPath.includes(lowered)) score += 12;
						if (lowerTitle.includes(lowered)) score += 8;
						for (const token of tokens) {
							if (lowerPath.includes(token)) score += 3;
							if (lowerContent.includes(token)) score += Math.min(6, 1 + (lowerContent.split(token).length - 1) * 0.1);
						}
						if (lowerContent.includes(lowered)) score += 6;
						if (score <= 0) return;
						let index = lowerContent.indexOf(lowered);
						if (index < 0) {
							for (const token of tokens) {
								const found = lowerContent.indexOf(token);
								if (found >= 0 && (index < 0 || found < index)) index = found;
							}
						}
						let snippet = "";
						if (index >= 0) {
							const start = Math.max(0, index - 60);
							const end = Math.min(content.length, index + query.length + 100);
							snippet = `${start > 0 ? "…" : ""}${content.slice(start, end).replace(/\s+/g, " ").trim()}${end < content.length ? "…" : ""}`;
						}
						matches.push({ path: file.path, title: file.basename, snippet, score, mtime: file.stat.mtime });
					}),
				);
				matches.sort((a, b) => b.score - a.score || b.mtime - a.mtime);
				const hits = matches.slice(0, limit).map(({ path, title, snippet }) => ({ path, title, snippet }));
				return {
					result: JSON.stringify({ ok: true, query, total: matches.length, matches: hits }),
					action: {
						tool,
						summary: hits.length ? `搜索笔记「${truncateText(query, 32)}」：找到 ${matches.length} 篇` : `搜索笔记「${truncateText(query, 32)}」：没有找到`,
						ok: true,
					},
				};
			}

			if (tool === "append_to_note") {
				if (typeof args.content !== "string" || !args.content.trim()) {
					return this.chatToolFailure(tool, "append_to_note 需要非空的 content。");
				}
				if (args.content.length > 50000) return this.chatToolFailure(tool, "要追加的内容太长了（上限 50000 字符）。");
				const target = await this.resolveChatNoteTarget(args.path);
				if ("error" in target) return this.chatToolFailure(tool, target.error);
				const nextText = appendNoteText(target.content, args.content);
				if (target.view) {
					const editor = target.view.editor;
					editor.setValue(nextText);
					const lastLine = Math.max(0, editor.lineCount() - 1);
					editor.setCursor({ line: lastLine, ch: editor.getLine(lastLine).length });
				} else {
					await this.app.vault.modify(target.file, nextText);
				}
				return {
					result: JSON.stringify({ ok: true, path: target.file.path, appendedCharacters: args.content.length }),
					action: {
						tool,
						summary: `已向《${target.file.basename}》末尾追加 ${args.content.length} 个字符`,
						ok: true,
					},
				};
			}

			if (tool === "replace_in_note") {
				if (typeof args.find !== "string" || !args.find) {
					return this.chatToolFailure(tool, "replace_in_note 需要非空的 find。");
				}
				if (args.replace !== undefined && typeof args.replace !== "string") {
					return this.chatToolFailure(tool, "replace_in_note 的 replace 必须是字符串。");
				}
				if (args.find.length > 30000 || (typeof args.replace === "string" && args.replace.length > 50000)) {
					return this.chatToolFailure(tool, "替换文本过长。");
				}
				const target = await this.resolveChatNoteTarget(args.path);
				if ("error" in target) return this.chatToolFailure(tool, target.error);
				const replaced = replaceNoteText(target.content, args.find, typeof args.replace === "string" ? args.replace : "", args.all === true);
				if (!replaced.ok) return this.chatToolFailure(tool, replaced.error ?? "替换没有成功。");
				if (target.view) {
					const editor = target.view.editor;
					editor.setValue(replaced.text);
				} else {
					await this.app.vault.modify(target.file, replaced.text);
				}
				return {
					result: JSON.stringify({ ok: true, path: target.file.path, replaced: replaced.replaced }),
					action: {
						tool,
						summary: `已替换《${target.file.basename}》中的 ${replaced.replaced} 处文字`,
						ok: true,
					},
				};
			}

			if (tool === "create_note") {
				const path = normaliseNotePathInput(args.path);
				if (!path) return this.chatToolFailure(tool, "create_note 需要一个位于库内的 .md 路径（不能是绝对路径或包含 ..）。");
				if (typeof args.content !== "string") return this.chatToolFailure(tool, "create_note 的 content 必须是字符串。");
				if (args.content.length > 100000) return this.chatToolFailure(tool, "新笔记内容太长（上限 100000 字符）。");
				const targetPath = normalizePath(path);
				if (this.app.vault.getAbstractFileByPath(targetPath)) {
					return this.chatToolFailure(tool, `不能新建：笔记或文件夹已经存在：${targetPath}`);
				}
				const folder = targetPath.includes("/") ? targetPath.slice(0, targetPath.lastIndexOf("/")) : "";
				if (folder) {
					let current = "";
					for (const part of folder.split("/")) {
						current = current ? `${current}/${part}` : part;
						if (!this.app.vault.getAbstractFileByPath(current)) await this.app.vault.createFolder(current);
					}
				}
				const file = await this.app.vault.create(targetPath, args.content);
				return {
					result: JSON.stringify({ ok: true, path: file.path, title: file.basename }),
					action: { tool, summary: `新建笔记《${file.path}》`, ok: true },
				};
			}

			if (tool === "remember") {
				if (typeof args.fact !== "string" || !args.fact.trim()) {
					return this.chatToolFailure(tool, "remember 需要一条非空的长期记忆。");
				}
				const outcome = rememberFact(this.data.chat, args.fact);
				if (!outcome.ok) {
					return this.chatToolFailure(tool, "长期记忆已满（最多 60 条）。请用户在对话框的长期记忆里删减后再试。");
				}
				await this.saveSettings();
				return {
					result: JSON.stringify({ ok: true, added: outcome.added, fact: outcome.value }),
					action: {
						tool,
						summary: outcome.added ? `已记住：${truncateText(outcome.value, 50)}` : `长期记忆里已有：${truncateText(outcome.value, 50)}`,
						ok: true,
					},
				};
			}

			return this.chatToolFailure(tool, `未实现的工具：${tool}`);
		} catch (error) {
			return this.chatToolFailure(tool, this.agentErrorText(error));
		}
	}

	/** The view calls this from its AI buttons; a second click stops recording. */
	async handleAgentButton(task: AgentTask): Promise<void> {
		if (task === "courseware" && this.agentTask === "courseware" && this.agentRecording) {
			this.agentStopRequested = true;
			this.getVideoView()?.setAgentStatus("正在结束录音并准备转写…", "busy");
			return;
		}
		if (this.agentTask) {
			new Notice("AI 正在处理，请稍候…");
			return;
		}
		await this.runAgentTask(task);
	}

	/**
	 * Undo the latest "organize notes" block only. The original note text and
	 * any earlier AI blocks are left untouched, and repeated presses keep
	 * walking backwards through previous organized blocks.
	 */
	async undoLastOrganizedNotes(): Promise<void> {
		if (this.agentTask) {
			new Notice("AI 正在处理，请稍候…");
			return;
		}
		if (!this.requirePro("撤销 AI 整理")) return;
		const markdownView = this.getActiveMarkdownView();
		if (!markdownView) {
			new Notice("请先打开要撤销整理的笔记。");
			return;
		}
		const editor = markdownView.editor;
		const result = removeLastAgentBlock(editor.getValue(), "organized");
		if (!result.removed) {
			new Notice("当前笔记里没有可撤销的 AI 整理内容。");
			return;
		}
		editor.setValue(result.text);
		const lastLine = Math.max(0, editor.lineCount() - 1);
		editor.setCursor({ line: lastLine, ch: editor.getLine(lastLine).length });
		editor.focus();
		this.getVideoView()?.setAgentStatus("已撤销上一次 AI 整理，原文保持原样。", "success");
		new Notice("已撤销上一次 AI 整理。再点一次可继续撤销更早的整理。");
	}

	private async searchAgentResearch(ownNotes: string, title: string): Promise<ResearchSource[]> {
		const query = buildResearchQuery(title, ownNotes);
		if (!query) return [];
		return searchReliableResearch(query, async (url) => {
			const response = await requestUrl({
				url,
				method: "GET",
				headers: {
					Accept: "text/html,application/xhtml+xml",
					"Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
				},
				throw: false,
			});
			return { status: response.status, text: response.text };
		});
	}

	async setExtraPrompt(
		key: "agentCoursewareExtraPrompt" | "agentOrganizeExtraPrompt" | "agentStudyPlanExtraPrompt",
		value: string,
	): Promise<void> {
		this.settings[key] = value.slice(0, 2000);
		await this.saveSettings();
	}

	private agentConfigError(task: AgentTask): string | null {
		const settings = this.settings;
		if (!settings.agentApiBaseUrl.trim()) {
			return "请先在 设置 → 视频旁注 → AI Agent 中填写 Agent API 地址。";
		}
		if (!settings.agentChatModel.trim()) return "请先在 AI Agent 设置中填写文本模型。";
		if (task === "courseware" && settings.agentProvider !== "deepseek") {
			if (!(settings.agentTranscriptionBaseUrl.trim() || settings.agentApiBaseUrl.trim())) {
				return "请先在 AI Agent 设置中填写语音转写 API 地址（也可以沿用 Agent API 地址）。";
			}
			if (!settings.agentTranscriptionModel.trim()) return "请先在 AI Agent 设置中填写语音转写模型。";
		}
		return null;
	}

	private agentApiRoot(base: string): string {
		return base
			.trim()
			.replace(/\/+$/, "")
			.replace(/\/(?:chat\/completions|audio\/transcriptions)$/i, "");
	}

	private agentApiEndpoint(base: string, path: string): string {
		const root = this.agentApiRoot(base);
		return root ? `${root}/${path}` : "";
	}

	private agentErrorText(error: unknown): string {
		if (error instanceof Error) return error.message;
		return String(error);
	}

	private agentResponseError(data: unknown, status: number, fallbackText: string): string {
		let message = "";
		if (data && typeof data === "object") {
			const record = data as Record<string, unknown>;
			const error = record.error;
			if (typeof error === "string") {
				message = error;
			} else if (error && typeof error === "object") {
				const nested = error as Record<string, unknown>;
				if (typeof nested.message === "string") message = nested.message;
				else if (typeof nested.detail === "string") message = nested.detail;
			}
			if (!message && typeof record.message === "string") message = record.message;
			if (!message && typeof record.detail === "string") message = record.detail;
		}
		if (!message) message = fallbackText.trim().slice(0, 300);
		return message
			? `Agent API 错误（${status}）：${message}`
			: `Agent API 请求失败（HTTP ${status}）。`;
	}

	private async postAgentJson(
		url: string,
		apiKey: string,
		body: Record<string, unknown>,
	): Promise<Record<string, unknown>> {
		const headers: Record<string, string> = { "Content-Type": "application/json" };
		const key = apiKey.trim();
		if (key) headers.Authorization = `Bearer ${key}`;
		let response;
		try {
			response = await requestUrl({
				url,
				method: "POST",
				headers,
				body: JSON.stringify(body),
				throw: false,
			});
		} catch (error) {
			throw new Error(`无法连接 Agent API：${this.agentErrorText(error)}。请检查 API 地址与网络。`);
		}
		let data: unknown = null;
		try {
			data = response.text ? JSON.parse(response.text) : null;
		} catch {
			// Some proxies return an HTML error page instead of JSON.
		}
		if (response.status < 200 || response.status >= 300) {
			throw new Error(this.agentResponseError(data, response.status, response.text));
		}
		if (!data || typeof data !== "object") throw new Error("Agent API 返回了空响应。");
		return data as Record<string, unknown>;
	}

	private extractAgentContent(payload: Record<string, unknown>): string {
		const choices = payload.choices;
		if (Array.isArray(choices) && choices.length > 0) {
			const choice = choices[0] as Record<string, unknown>;
			const message = (choice.message ?? {}) as Record<string, unknown>;
			const content = message.content;
			if (typeof content === "string") return content;
			if (Array.isArray(content)) {
				return content
					.map((part) => {
						if (typeof part === "string") return part;
						if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
							return (part as { text: string }).text;
						}
						return "";
					})
					.join("\n");
			}
			if (typeof choice.text === "string") return choice.text;
		}
		if (typeof payload.output_text === "string") return payload.output_text;
		return "";
	}

	private async requestAgentChat(prompt: { system: string; user: string }): Promise<string> {
		if (!this.isProUnlocked()) throw new Error("AI 学习助手需要「视频旁注 Pro」授权。");
		const settings = this.settings;
		const url = this.agentApiEndpoint(settings.agentApiBaseUrl, "chat/completions");
		if (!url || !settings.agentChatModel.trim()) {
			throw new Error("AI Agent 的 API 地址或文本模型尚未设置。");
		}
		const data = await this.postAgentJson(url, settings.agentApiKey, {
			model: settings.agentChatModel.trim(),
			messages: [
				{ role: "system", content: prompt.system },
				{ role: "user", content: prompt.user },
			],
		});
		const text = this.extractAgentContent(data).trim();
		if (!text) throw new Error("Agent 返回了空内容，请检查文本模型是否支持对话补全。");
		return text;
	}

	private decodeBase64(base64: string): Uint8Array {
		const binary = atob(base64);
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
		return bytes;
	}

	private buildAgentAudioMultipart(
		audio: Uint8Array,
		mime: string,
		extension: string,
		fields: Array<[string, string]>,
	): { body: ArrayBuffer; contentType: string } {
		const boundary = `----VideoNotesAgent${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
		const preamble =
			fields
				.map(
					([name, value]) =>
						`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
				)
				.join("") +
			`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.${extension}"\r\nContent-Type: ${mime}\r\n\r\n`;
		const closing = `\r\n--${boundary}--\r\n`;
		const encoder = new TextEncoder();
		const before = encoder.encode(preamble);
		const after = encoder.encode(closing);
		const body = new ArrayBuffer(before.byteLength + audio.byteLength + after.byteLength);
		const bytes = new Uint8Array(body);
		bytes.set(before, 0);
		bytes.set(audio, before.byteLength);
		bytes.set(after, before.byteLength + audio.byteLength);
		return { body, contentType: `multipart/form-data; boundary=${boundary}` };
	}

	private async postAgentAudio(
		url: string,
		apiKeyInput: string,
		body: ArrayBuffer,
		contentType: string,
	): Promise<Record<string, unknown>> {
		const headers: Record<string, string> = { "Content-Type": contentType };
		const apiKey = apiKeyInput.trim();
		if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
		let response;
		try {
			response = await requestUrl({ url, method: "POST", headers, body, throw: false });
		} catch (error) {
			throw new Error(`无法连接语音转写 API：${this.agentErrorText(error)}。请检查地址与网络。`);
		}
		let data: unknown = null;
		try {
			data = response.text ? JSON.parse(response.text) : null;
		} catch {
			// An HTML error page is handled below as non-JSON.
		}
		if (response.status < 200 || response.status >= 300) {
			throw new Error(this.agentResponseError(data, response.status, response.text));
		}
		if (!data || typeof data !== "object") throw new Error("语音转写 API 返回了空响应。");
		return data as Record<string, unknown>;
	}

	private async requestAgentTranscription(
		base64: string,
		mimeInput?: string,
		onProgress?: (index: number, total: number) => void,
	): Promise<string> {
		const settings = this.settings;
		if (settings.agentProvider === "deepseek") {
			return this.requestDeepSeekTranscription(base64, onProgress);
		}
		const base = settings.agentTranscriptionBaseUrl.trim() || settings.agentApiBaseUrl.trim();
		const url = this.agentApiEndpoint(base, "audio/transcriptions");
		if (!url || !settings.agentTranscriptionModel.trim()) {
			throw new Error("AI Agent 的语音转写 API 地址或模型尚未设置。");
		}
		const mime = (mimeInput || "audio/webm").split(";")[0].trim().toLowerCase() || "audio/webm";
		const extension = mime.includes("mp4")
			? "m4a"
			: mime.includes("ogg")
				? "ogg"
				: mime.includes("wav")
					? "wav"
					: "webm";
		let audio: Uint8Array;
		try {
			audio = this.decodeBase64(base64);
		} catch {
			throw new Error("录音数据损坏，无法发送转写。");
		}
		const fields: Array<[string, string]> = [["model", settings.agentTranscriptionModel.trim()]];
		const language = settings.agentLanguage.trim();
		if (language && language.toLowerCase() !== "auto") fields.push(["language", language]);
		const multipart = this.buildAgentAudioMultipart(audio, mime, extension, fields);
		const apiKey = settings.agentTranscriptionApiKey.trim() || settings.agentApiKey.trim();
		const data = await this.postAgentAudio(url, apiKey, multipart.body, multipart.contentType);
		const text = typeof data.text === "string" ? data.text : "";
		if (!text.trim()) throw new Error("语音转写 API 返回了空转写稿，请检查转写模型与接口格式。");
		return text.trim();
	}

	/**
	 * DeepSeek's ASR accepts only WAV / Ogg Opus, one file field, no model or
	 * language field, and at most 120 seconds / 8 MiB. Chromium records WebM,
	 * so decode that in an audio-only context at 16 kHz and send safe WAV chunks.
	 */
	private async requestDeepSeekTranscription(
		base64: string,
		onProgress?: (index: number, total: number) => void,
	): Promise<string> {
		let audio: Uint8Array;
		try {
			audio = this.decodeBase64(base64);
		} catch {
			throw new Error("录音数据损坏，无法发送转写。");
		}
		let decoded: AudioBuffer;
		try {
			const context = new OfflineAudioContext(1, 1, DEEPSEEK_ASR_SAMPLE_RATE);
			const source = audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength) as ArrayBuffer;
			decoded = await context.decodeAudioData(source);
		} catch (error) {
			throw new Error(
				`无法把录音转成 DeepSeek 支持的 WAV：${this.agentErrorText(error)}。请确认视频声音正常后重试。`,
			);
		}
		if (!decoded.length || decoded.numberOfChannels < 1) {
			throw new Error("录音中没有可以转写的音频。");
		}
		const chunks = splitPcm16Chunks(decoded.getChannelData(0), decoded.sampleRate);
		if (!chunks.length) throw new Error("录音中没有可以转写的音频。");
		const url = resolveDeepSeekAsrEndpoint(this.settings.agentTranscriptionBaseUrl);
		const apiKey = this.settings.agentTranscriptionApiKey.trim() || this.settings.agentApiKey.trim();
		const texts: string[] = [];
		for (let index = 0; index < chunks.length; index += 1) {
			onProgress?.(index + 1, chunks.length);
			const wav = encodePcm16MonoWav(chunks[index], decoded.sampleRate);
			const multipart = this.buildAgentAudioMultipart(wav, "audio/wav", "wav", []);
			const data = await this.postAgentAudio(url, apiKey, multipart.body, multipart.contentType);
			const text = typeof data.text === "string" ? data.text.trim() : "";
			if (!text) {
				throw new Error(`DeepSeek 语音转写第 ${index + 1}/${chunks.length} 段返回了空转写稿。`);
			}
			texts.push(text);
		}
		return texts.join("\n");
	}

	private appendAgentBlock(editor: Editor, block: string): void {
		const current = editor.getValue();
		const lastLine = Math.max(0, editor.lineCount() - 1);
		const lastCh = editor.getLine(lastLine).length;
		const prefix = !current.trim()
			? ""
			: current.endsWith("\n\n")
				? ""
				: current.endsWith("\n")
					? "\n"
					: "\n\n";
		editor.replaceRange(`${prefix}${block}\n`, { line: lastLine, ch: lastCh });
		const endLine = editor.lineCount() - 1;
		editor.setCursor({ line: endLine, ch: editor.getLine(endLine).length });
		editor.focus();
	}

	private async runAgentTask(task: AgentTask): Promise<void> {
		if (!this.requirePro("AI 学习助手")) return;
		const view = this.getVideoView();
		if (!view) {
			new Notice("请先打开视频旁注侧栏，并打开一篇要写入的笔记。");
			return;
		}
		const markdownView = this.getActiveMarkdownView();
		if (!markdownView) {
			new Notice("请先打开一篇要写入的笔记，再运行 AI 功能。");
			return;
		}
		const editor = markdownView.editor;
		const page = view.getCurrentPageInfo();
		const context = {
			title: page?.title?.trim() || markdownView.file?.basename || "当前笔记",
			url: page?.url ?? "",
		};
		const material = extractAgentMaterial(editor.getValue());
		let organizeSource = "";
		let selectionOnly = false;
		let prompt: { system: string; user: string } | null = null;

		if (task === "courseware") {
			if (!view.getCitationContext()) {
				new Notice("请先在视频旁注侧栏中打开包含可播放视频的网页。");
				return;
			}
		} else if (task === "organize") {
			const selection = editor.getSelection();
			selectionOnly = selection.trim().length > 0;
			organizeSource = selectionOnly ? selection : material.ownNotes;
			if (!organizeSource.trim()) {
				new Notice("当前笔记里还没有属于你自己的文字可整理。请先记下几句课堂笔记。");
				return;
			}
		} else {
			if (!material.courseware.trim()) {
				new Notice("还没有 AI 课件。请先点击「生成 AI 课件」，再生成阶段计划。");
				return;
			}
			if (!material.ownNotes.trim()) {
				new Notice("当前笔记里没有属于你自己写的原始记录，无法对照生成带来源标记的复习计划。");
				return;
			}
			prompt = buildStudyPlanPrompt(context, material.ownNotes, material.courseware, {
				extraPrompt: this.settings.agentStudyPlanExtraPrompt,
			});
		}

		const configError = this.agentConfigError(task);
		if (configError) {
			new Notice(configError, 7000);
			return;
		}

		this.agentTask = task;
		this.agentRecording = false;
		this.agentStopRequested = false;
		view.setAgentBusy(task, false);
		try {
			if (task === "courseware") {
				view.setAgentBusy(task, false);
				view.setAgentStatus("正在启动录音，并从视频开头开始播放…", "busy");
				const started: AudioCaptureStatus | null = await view.startAgentAudioCapture();
				if (!started || !started.active || started.error) {
					throw new Error(started?.error || "无法开始录音。请确认视频页面已加载完成。");
				}
				this.agentRecording = true;
				view.setAgentBusy(task, true);
				while (true) {
					if (this.agentStopRequested) break;
					await new Promise<void>((resolve) => window.setTimeout(resolve, 700));
					const status = await view.getAgentAudioCaptureStatus();
					if (!status) throw new Error("录音已中断：请保持视频页面打开。");
					if (status.error) throw new Error(status.error);
					if (status.active) {
						view.setAgentStatus(
							`正在录音 ${formatTime(status.seconds, status.seconds >= 3600)}。再次点击「停止并整理」可提前结束。`,
							"busy",
						);
					}
					if (status.ended || status.state === "inactive") break;
					if (status.seconds >= AGENT_MAX_RECORDING_SECONDS) break;
				}
				const capture: AudioCaptureResult | null = await view.stopAgentAudioCapture();
				this.agentRecording = false;
				view.setAgentBusy(task, false);
				if (!capture || !capture.ok || !capture.base64) {
					throw new Error(capture?.error || "没有录到可供转写的音频。");
				}
				const duration = Number.isFinite(capture.duration)
					? Number(capture.duration)
					: (capture.endTime ?? 0) - (capture.startTime ?? 0);
				if (capture.bytes < 2000 || duration < 0.5) {
					throw new Error("录音太短，请至少播放几秒视频后再停止。");
				}
				view.setAgentStatus("正在将语音转写为文字…", "busy");
				const transcript = cleanAgentMarkdown(
					await this.requestAgentTranscription(capture.base64, capture.mime, (index, total) => {
						if (total > 1) {
							view.setAgentStatus(`正在转写语音：第 ${index}/${total} 段…`, "busy");
						}
					}),
				);
				if (!transcript) throw new Error("语音转写结果为空。");
				view.setAgentStatus("转写完成，正在生成 AI 课件…", "busy");
				const summary = cleanAgentMarkdown(
					await this.requestAgentChat(
						buildCoursewarePrompt(context, transcript, {
							extraPrompt: this.settings.agentCoursewareExtraPrompt,
						}),
					),
				);
				if (!summary) throw new Error("AI 课件内容为空。");
				this.appendAgentBlock(editor, buildCoursewareBlock(context.title, summary, transcript));
				view.setAgentStatus("已生成 AI 课件，并追加到当前笔记末尾。", "success");
				new Notice("AI 课件已生成并追加到当前笔记。");
				return;
			}

			if (task === "organize") {
				let sources: ResearchSource[] = [];
				if (this.settings.agentResearchEnabled) {
					view.setAgentStatus("正在检索可靠参考资料…", "busy");
					sources = await this.searchAgentResearch(organizeSource, context.title);
				}
				const organizePrompt = buildOrganizePrompt(context, organizeSource, selectionOnly, {
					extraPrompt: this.settings.agentOrganizeExtraPrompt,
					sources,
				});
				view.setAgentStatus(
					sources.length > 0
						? `已找到 ${sources.length} 条候选参考，正在整理并核对可引用的内容…`
						: "正在把碎片化的记录整理成体系笔记…",
					"busy",
				);
				const rawAnswer = cleanAgentMarkdown(await this.requestAgentChat(organizePrompt));
				if (!rawAnswer) throw new Error("Agent 返回了空内容。");
				const checked = applyResearchQuotes(rawAnswer, sources);
				const answer = checked.text.trim();
				if (!answer) throw new Error("AI 整理内容为空，或者引用未通过核验、没有可写入的内容。");
				this.appendAgentBlock(editor, buildOrganizedBlock(answer));
				let status = "已生成 AI 整理笔记，并追加到当前笔记末尾。";
				if (sources.length > 0) {
					status =
						checked.applied > 0
							? `已生成 AI 整理笔记，并内联标注了 ${checked.applied} 条可靠来源。`
							: "已生成 AI 整理笔记（本次没有可核验的引用）。";
				}
				if (checked.rejected > 0) status += ` 已移除 ${checked.rejected} 条无法核验的引用。`;
				view.setAgentStatus(status, "success");
				new Notice(
					checked.rejected > 0
						? `AI 整理笔记已追加；${checked.rejected} 条无法核验的引用已移除。`
						: "AI 整理笔记已追加到当前笔记。",
				);
				return;
			}

			if (!prompt) throw new Error("没有可用的 AI 提示词。");
			view.setAgentStatus("正在对照两份材料制定学习计划…", "busy");
			const answer = cleanAgentMarkdown(await this.requestAgentChat(prompt));
			if (!answer) throw new Error("Agent 返回了空内容。");
			this.appendAgentBlock(editor, buildStudyPlanBlock(context, answer));
			view.setAgentStatus("已生成阶段总结与学习计划，并追加到当前笔记末尾。", "success");
			new Notice("AI 学习计划已追加到当前笔记。");
		} catch (error) {
			const message = this.agentErrorText(error);
			console.error("视频旁注：AI 处理失败", error);
			view.setAgentStatus(`失败：${message}`, "error");
			new Notice(`AI 处理失败：${message}`, 8000);
		} finally {
			if (this.agentRecording) {
				this.agentRecording = false;
				try {
					await view.stopAgentAudioCapture();
				} catch {
					// Best effort: the guest may already have navigated away.
				}
			}
			this.agentTask = null;
			this.agentStopRequested = false;
			view.setAgentBusy(null, false);
		}
	}

	// -------------------------------------------------------------------- views
	async activateView(): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_VIDEO_NOTES)[0] ?? null;
		if (!leaf) {
			leaf =
				this.settings.videoSide === "left" ? workspace.getLeftLeaf(false) : workspace.getRightLeaf(false);
			if (!leaf) {
				new Notice("无法创建视频旁注侧栏，请先展开对应一侧的边栏。");
				return;
			}
			await leaf.setViewState({ type: VIEW_TYPE_VIDEO_NOTES, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	private getLeafSide(leaf: WorkspaceLeaf): VideoSide | null {
		const root = leaf.getRoot();
		if (root === this.app.workspace.leftSplit) return "left";
		if (root === this.app.workspace.rightSplit) return "right";
		return null;
	}

	private getSideLeaf(side: VideoSide): WorkspaceLeaf | null {
		const { workspace } = this.app;
		return side === "left" ? workspace.getLeftLeaf(false) : workspace.getRightLeaf(false);
	}

	/**
	 * Move the existing leaf without rebuilding its view. The view object
	 * survives, although Chromium reloads the embedded guest page; the view is
	 * prepared before moving so it can restore the playback position and state.
	 * Obsidian's desktop tab-group methods are not in the public typings, so
	 * every step is feature-detected and callers can fall back to recreating
	 * the view.
	 */
	private tryRelocateVideoLeaf(leaf: WorkspaceLeaf, side: VideoSide): boolean {
		const targetLeaf = this.getSideLeaf(side);
		if (!targetLeaf || targetLeaf === leaf) return false;
		const sourceGroup = leaf.parent as unknown as WorkspaceTabGroup;
		const targetGroup = targetLeaf.parent as unknown as WorkspaceTabGroup;
		if (
			typeof sourceGroup.removeChild !== "function" ||
			typeof targetGroup.insertChild !== "function" ||
			!Array.isArray(targetGroup.children)
		) {
			return false;
		}
		const targetIndex = Math.max(0, targetGroup.children.indexOf(targetLeaf));
		try {
			sourceGroup.removeChild(leaf);
			(leaf as unknown as { setDimension?: (dimension: number | null) => void }).setDimension?.(null);
			targetGroup.insertChild(targetIndex, leaf);
			const index = targetGroup.children.indexOf(leaf);
			if (index >= 0) targetGroup.selectTabIndex?.(index);
			return this.getLeafSide(leaf) === side;
		} catch (error) {
			console.warn("视频旁注：直接移动侧栏失败", error);
			return false;
		}
	}

	private async recreateVideoLeafOnSide(leaf: WorkspaceLeaf, side: VideoSide): Promise<boolean> {
		const state = leaf.getViewState();
		try {
			leaf.detach();
		} catch (error) {
			console.warn("视频旁注：关闭原视频视图时出错", error);
		}
		const targetLeaf = this.getSideLeaf(side);
		if (!targetLeaf) return false;
		await targetLeaf.setViewState({ ...state, type: VIEW_TYPE_VIDEO_NOTES, active: true });
		await this.app.workspace.revealLeaf(targetLeaf);
		return true;
	}

	/** Move the video sidebar to the given side and remember the choice. */
	async moveVideoToSide(side: VideoSide): Promise<void> {
		const target: VideoSide = side === "left" ? "left" : "right";
		if (this.settings.videoSide !== target) {
			this.settings.videoSide = target;
			await this.saveSettings();
		}
		const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_VIDEO_NOTES)[0];
		if (!leaf) {
			this.refreshVideoViews();
			return;
		}
		if (this.getLeafSide(leaf) === target) {
			await this.app.workspace.revealLeaf(leaf);
			this.refreshVideoViews();
			return;
		}

		let moved = false;
		try {
			if (leaf.view instanceof VideoNotesView) leaf.view.prepareForMove();
			moved = this.tryRelocateVideoLeaf(leaf, target);
			if (!moved) moved = await this.recreateVideoLeafOnSide(leaf, target);
		} catch (error) {
			console.error("视频旁注：切换视频侧栏失败", error);
			new Notice("无法移动视频侧栏，请拖动「视频旁注」标签页到另一侧。");
			return;
		}
		if (!moved) {
			new Notice("无法移动视频侧栏，请拖动「视频旁注」标签页到另一侧。");
			return;
		}
		await this.app.workspace.revealLeaf(this.app.workspace.getLeavesOfType(VIEW_TYPE_VIDEO_NOTES)[0] ?? leaf);
		try {
			(this.app.workspace as unknown as { requestResize?: () => void }).requestResize?.();
		} catch {
			// Layout resize is a convenience; the view is already in the target dock.
		}
		this.refreshVideoViews();
		new Notice(`视频已移到${target === "left" ? "左" : "右"}侧栏`);
	}

	async toggleVideoSide(): Promise<void> {
		const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_VIDEO_NOTES)[0];
		const current = (leaf ? this.getLeafSide(leaf) : null) ?? this.settings.videoSide;
		const target: VideoSide = current === "left" ? "right" : "left";
		await this.moveVideoToSide(target);
		if (!leaf) await this.activateView();
	}

	private getVideoView(): VideoNotesView | null {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_VIDEO_NOTES)) {
			if (leaf.view instanceof VideoNotesView) return leaf.view;
		}
		return null;
	}

	refreshVideoViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_VIDEO_NOTES)) {
			if (leaf.view instanceof VideoNotesView) leaf.view.refreshFromSettings();
		}
	}

	// ------------------------------------------------------------ note insertion
	private getActiveMarkdownView(): MarkdownView | null {
		const active = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (active) return active;
		if (this.lastMarkdownLeaf?.view instanceof MarkdownView) return this.lastMarkdownLeaf.view;
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			if (leaf.view instanceof MarkdownView) return leaf.view;
		}
		return null;
	}

	private getActiveEditor(): Editor | null {
		return this.getActiveMarkdownView()?.editor ?? null;
	}

	private getCitationContext(notify = true): CitationContext | null {
		const view = this.getVideoView();
		const context = view?.getCitationContext() ?? null;
		if (!context && notify) {
			new Notice("还没有可用的视频时间戳：请在视频旁注侧栏中打开视频并开始播放。");
		}
		return context;
	}

	private markTimestampLinks(element: HTMLElement): void {
		for (const link of Array.from(element.querySelectorAll<HTMLAnchorElement>("a.external-link"))) {
			const href = link.getAttribute("href") ?? "";
			const seconds = getTimestampFromUrl(href);
			if (seconds === null) continue;
			link.classList.add("vn-timestamp-link");
			link.setAttribute("data-vn-timestamp", formatTime(seconds));
			if (!link.getAttribute("title")) {
				link.setAttribute("title", `在视频旁注中跳转到 ${formatTime(seconds)}`);
			}
		}
	}

	private handleTimestampLinkClick(event: MouseEvent): void {
		if (
			event.defaultPrevented ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		) {
			return;
		}
		const target = event.target;
		if (!(target instanceof Element)) return;
		const link = target.closest<HTMLAnchorElement>("a.vn-timestamp-link");
		if (!link) return;
		const href = link.getAttribute("href") ?? "";
		const seconds = getTimestampFromUrl(href);
		if (seconds === null) return;

		// Plain click jumps inside the sidebar. Modified clicks keep Obsidian's
		// normal external-link behaviour (open in a browser).
		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
		void this.jumpToNoteTimestamp(href, seconds);
	}

	private async jumpToNoteTimestamp(url: string, seconds: number): Promise<void> {
		const previousLeaf = this.app.workspace.activeLeaf;
		try {
			await this.activateView();
			const view = this.getVideoView();
			if (view) await view.jumpToTimestamp(url, seconds);
		} finally {
			const videoView = this.getVideoView();
			if (previousLeaf && previousLeaf.view && previousLeaf !== videoView?.leaf) {
				this.app.workspace.setActiveLeaf(previousLeaf, { focus: true });
			}
		}
	}

	private async copyText(text: string): Promise<boolean> {
		try {
			if (!navigator.clipboard) throw new Error("Clipboard API unavailable");
			await navigator.clipboard.writeText(text);
			return true;
		} catch (error) {
			console.error("视频旁注：复制失败", error);
			new Notice("复制失败，请检查系统剪贴板权限。");
			return false;
		}
	}

	/** Insert the current timestamp citation into the most recent Markdown note. */
	async insertTimestamp(): Promise<boolean> {
		const context = this.getCitationContext();
		if (!context) return false;
		const markdown = formatCitation(context, this.settings);
		const editor = this.getActiveEditor();
		if (!editor) {
			if (await this.copyText(markdown)) {
				new Notice("没有打开的笔记，已把时间戳复制到剪贴板。");
			}
			return false;
		}
		editor.replaceSelection(markdown);
		editor.focus();
		return true;
	}

	private async ensureVaultFolder(folder: string): Promise<void> {
		let current = "";
		for (const part of folder.split("/")) {
			current = current ? `${current}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(current)) await this.app.vault.createFolder(current);
		}
	}

	private nextAvailableScreenshotPath(folder: string, filename: string): string {
		const stem = filename.replace(/\.png$/i, "");
		let candidate = normalizePath(`${folder}/${filename}`);
		let suffix = 2;
		while (this.app.vault.getAbstractFileByPath(candidate)) {
			candidate = normalizePath(`${folder}/${stem}-${suffix}.png`);
			suffix += 1;
		}
		return candidate;
	}

	/** Capture the current video frame, save it in the vault and embed it in the active note. */
	async insertScreenshot(): Promise<boolean> {
		const view = this.getVideoView();
		if (!view || !view.getCitationContext()) {
			new Notice("还没有可用的视频画面：请先在视频旁注侧栏中打开一个视频。");
			return false;
		}
		const markdownView = this.getActiveMarkdownView();
		if (!markdownView) {
			new Notice("请先在 Obsidian 中打开一篇笔记，再截图插入。");
			return false;
		}
		const contextBefore = view.getCitationContext();
		const capture = await view.captureFrame();
		if (!capture) {
			new Notice("截图失败：请确认视频画面在侧栏中可见后再试。");
			return false;
		}

		try {
			const folder = normalizePath(normaliseScreenshotFolder(this.settings.screenshotFolder));
			await this.ensureVaultFolder(folder);
			const filename = screenshotFileName(new Date(), capture.seconds);
			const path = this.nextAvailableScreenshotPath(folder, filename);
			const file = await this.app.vault.createBinary(path, capture.data);
			const context = view.getCitationContext() ?? contextBefore;
			const seconds = capture.seconds;
			const time = formatTime(seconds, (context?.duration ?? 0) >= 3600);
			const alt = `视频截图 ${time}`;
			const notePath = markdownView.file?.path ?? this.app.workspace.getActiveFile()?.path ?? "";
			const embed = this.app.fileManager.generateMarkdownLink(file, notePath, undefined, alt);
			const image = embed.startsWith("!") ? embed : `!${embed}`;
			const citation =
				context && this.settings.screenshotTimestamp
					? ` ${formatCitation({ ...context, seconds }, this.settings)}`
					: "";
			markdownView.editor.replaceSelection(`${image}${citation}`);
			markdownView.editor.focus();
			new Notice(`已截图并插入笔记：${time}`);
			return true;
		} catch (error) {
			console.error("视频旁注：截图插入失败", error);
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`截图失败：${message}`);
			return false;
		}
	}

	async copyTimestamp(): Promise<boolean> {
		const context = this.getCitationContext();
		if (!context) return false;
		const markdown = formatCitation(context, this.settings);
		if (await this.copyText(markdown)) {
			new Notice(`已复制时间戳：${truncateText(markdown, 64)}`);
			return true;
		}
		return false;
	}

	async wrapSelectionWithTimestamp(): Promise<boolean> {
		const context = this.getCitationContext();
		if (!context) return false;
		const editor = this.getActiveEditor();
		if (!editor) {
			new Notice("请先打开一篇笔记，并选中要加上时间戳的文字。");
			return false;
		}
		const selection = editor.getSelection();
		if (!selection.trim()) {
			new Notice("请先选中要加上时间戳的笔记文字。");
			return false;
		}
		const replacement = wrapSelectionAsTimestampLink(selection, context.url, context.seconds);
		if (!replacement) return false;
		editor.replaceSelection(replacement);
		editor.focus();
		return true;
	}
}

// ------------------------------------------------------------------ settings UI
class VideoNotesSettingTab extends PluginSettingTab {
	plugin: VideoNotesPlugin;
	private templateSetting: Setting | null = null;
	private previewEl: HTMLElement | null = null;

	constructor(app: App, plugin: VideoNotesPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass("vn-settings");
		containerEl.createEl("h2", { text: "视频旁注设置" });
		containerEl.createEl("p", {
			cls: "vn-settings-lede",
			text: "一边看网页视频，一边在 Obsidian 里记笔记。所有设置只保存在当前仓库的插件数据中。",
		});

		const proState = verifyProLicense(this.plugin.settings.proLicenseKey);
		const proBuyer = proState.license?.buyer ? ` · ${proState.license.buyer}` : "";
		const proSetting = new Setting(containerEl)
			.setName(proState.valid ? "视频旁注 Pro · 已解锁" : `视频旁注 Pro · ¥${PRO_PRICE_CNY} 买断`)
			.setDesc(
				proState.valid
					? `授权码已在本机通过验证${proBuyer}。学习报告与 AI 学习助手已解锁，不绑定设备。`
					: "播放、时间戳、截图和页面收藏永久免费。Pro 解锁学习日报/周报/月报与 AI 学习助手。购买后输入授权码即可，一次性付费。",
			)
			.addButton((button) => {
				button
					.setButtonText(proState.valid ? "管理 Pro 授权" : "输入 Pro 授权码")
					.setCta()
					.onClick(() => new VideoNotesProModal(this.app, this.plugin, "Pro 功能").open());
			});
		if (PRO_PURCHASE_URL) {
			proSetting.addButton((button) => {
				button.setButtonText("查看 Pro 购买方式").onClick(() => {
					window.open(PRO_PURCHASE_URL, "_blank", "noopener,noreferrer");
				});
			});
		}

		new Setting(containerEl)
			.setName("视频侧栏位置")
			.setDesc("视频可以放在笔记右侧（默认）或左侧；侧栏顶部的切换按钮和命令也能随时移动。")
			.addDropdown((dropdown) => {
				dropdown
					.addOption("right", "右侧（默认）")
					.addOption("left", "左侧")
					.setValue(this.plugin.settings.videoSide)
					.onChange(async (value) => {
						await this.plugin.moveVideoToSide(value === "left" ? "left" : "right");
					});
			});

		new Setting(containerEl)
			.setName("时间戳格式")
			.setDesc("决定「插入当前视频时间戳」时的输出样式。")
			.addDropdown((dropdown) => {
				dropdown
					.addOption("link", "时间戳链接（点击跳到对应时间）")
					.addOption("plain", "纯文本时间（如 02:05）")
					.addOption("custom", "自定义模板")
					.setValue(this.plugin.settings.citationMode)
					.onChange(async (value) => {
						this.plugin.settings.citationMode = value as CitationMode;
						await this.plugin.saveSettings();
						this.updateTemplateVisibility();
						this.updatePreview();
					});
			});

		this.templateSetting = new Setting(containerEl)
			.setName("自定义模板")
			.setDesc("可用变量：{time} 时间、{seconds} 秒数、{url} 带时间参数的链接、{title} 视频标题。")
			.addText((text) => {
				text
					.setPlaceholder("[{time}]({url})")
					.setValue(this.plugin.settings.customTemplate)
					.onChange(async (value) => {
						this.plugin.settings.customTemplate = value.trim() || DEFAULT_SETTINGS.customTemplate;
						await this.plugin.saveSettings();
						this.updatePreview();
					});
			});

		this.previewEl = containerEl.createEl("div", { cls: "vn-settings-preview" });
		this.updatePreview();

		new Setting(containerEl)
			.setName("快退 / 快进步长")
			.setDesc("侧栏播放控制中每次快退或快进的秒数。")
			.addDropdown((dropdown) => {
				for (const step of SEEK_STEPS) dropdown.addOption(String(step), `${step} 秒`);
				dropdown.setValue(String(this.plugin.settings.seekStep)).onChange(async (value) => {
					const step = Number(value);
					if (SEEK_STEPS.includes(step)) this.plugin.settings.seekStep = step;
					await this.plugin.saveSettings();
					this.plugin.refreshVideoViews();
				});
			});

		new Setting(containerEl)
			.setName("默认播放速度")
			.setDesc("打开或切换视频时自动应用。在侧栏手动调整速度时，这里也会跟着更新。")
			.addDropdown((dropdown) => {
				for (const rate of PLAYBACK_RATES) dropdown.addOption(String(rate), `${rate}×`);
				dropdown.setValue(String(this.plugin.settings.playbackRate)).onChange(async (value) => {
					this.plugin.settings.playbackRate = Number(value);
					await this.plugin.saveSettings();
					this.plugin.refreshVideoViews();
				});
			});

		new Setting(containerEl)
			.setName("网页缩放")
			.setDesc("只影响视频旁注中的内嵌网页，也可在侧栏标题栏用 − / + 调整。")
			.addSlider((slider) => {
				slider
					.setLimits(MIN_ZOOM, MAX_ZOOM, 0.05)
					.setValue(this.plugin.settings.zoom)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.zoom = clampNumber(Math.round(value * 100) / 100, MIN_ZOOM, MAX_ZOOM);
						await this.plugin.saveSettings();
						this.plugin.refreshVideoViews();
					});
			});

		new Setting(containerEl)
			.setName("恢复上次的视频和进度")
			.setDesc("重新打开侧栏或重启 Obsidian 后，自动回到上次的视频进度。")
			.addToggle((toggle) => {
				toggle.setValue(this.plugin.settings.resumeLastVideo).onChange(async (value) => {
					this.plugin.settings.resumeLastVideo = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName("截图保存文件夹")
			.setDesc(`相对于当前仓库的文件夹；不存在时会自动创建。留空会使用「${DEFAULT_SCREENSHOT_FOLDER}」。`)
			.addText((text) => {
				text
					.setPlaceholder(DEFAULT_SCREENSHOT_FOLDER)
					.setValue(this.plugin.settings.screenshotFolder)
					.onChange(async (value) => {
						this.plugin.settings.screenshotFolder = normaliseScreenshotFolder(value);
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("截图后附带时间戳")
			.setDesc("在插入的截图后面追加当前播放时间，方便以后点击回到这一秒。")
			.addToggle((toggle) => {
				toggle.setValue(this.plugin.settings.screenshotTimestamp).onChange(async (value) => {
					this.plugin.settings.screenshotTimestamp = value;
					await this.plugin.saveSettings();
				});
			});

		containerEl.createEl("h3", { text: "学习记录" });
		containerEl.createEl("p", {
			cls: "vn-settings-section-note",
			text: "只统计视频实际播放的时间（暂停时不计入），按本地日期汇总。课程标题取自网页视频标题；多 P 视频按每一 P 的标题分别记录。",
		});

		new Setting(containerEl)
			.setName("自动记录学习时间")
			.setDesc("开启后，播放网页视频时会累计学习时长，用于生成学习日报、周报和月报。关闭后停止记录，已有记录仍然保留。")
			.addToggle((toggle) => {
				toggle.setValue(this.plugin.settings.learningTrackingEnabled).onChange(async (value) => {
					this.plugin.settings.learningTrackingEnabled = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName("学习报告保存文件夹")
			.setDesc("相对于当前仓库的文件夹；会在其中按「日报 / 周报 / 月报 / 自选」保存 Markdown 报告，不存在时会自动创建。")
			.addText((text) => {
				text
					.setPlaceholder("学习记录")
					.setValue(this.plugin.settings.learningReportFolder)
					.onChange(async (value) => {
						this.plugin.settings.learningReportFolder = normaliseLearningReportFolder(value);
						await this.plugin.saveSettings();
					});
			});

		let clearLearningArmed = false;
		new Setting(containerEl)
			.setName("清空学习记录")
			.setDesc("只删除插件内的播放时长记录，不删除已经保存的学习报告笔记，也不会影响网页收藏或笔记。")
			.addButton((button) => {
				button.setButtonText("清空学习记录");
				button.buttonEl.addClass("mod-warning");
				button.onClick(() => {
					if (!clearLearningArmed) {
						clearLearningArmed = true;
						button.setButtonText("再次点击确认清空");
						window.setTimeout(() => {
							clearLearningArmed = false;
							button.setButtonText("清空学习记录");
						}, 5000);
						return;
					}
					clearLearningArmed = false;
					this.plugin.clearLearningRecords();
					button.setButtonText("已清空");
					window.setTimeout(() => button.setButtonText("清空学习记录"), 1800);
				});
			});

		containerEl.createEl("h3", { text: "AI Agent（OpenAI 兼容 / DeepSeek）" });
		containerEl.createEl("p", {
			cls: "vn-settings-section-note",
			text: "只有点击 AI 按钮时才会把语音或笔记发送到你配置的服务。密钥仅保存在本机插件数据中。",
		});

		const isDeepSeek = this.plugin.settings.agentProvider === "deepseek";
		new Setting(containerEl)
			.setName("AI 服务商")
			.setDesc(
				"DeepSeek 官方 API 的对话接口与 OpenAI Chat Completions 兼容；语音转写会自动改用 DeepSeek 的 /v1/tools/asr 接口。选择 DeepSeek 后会填入官方地址与 deepseek-flash 模型，可再手动修改。",
			)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("openai", "OpenAI 兼容 / 其他服务")
					.addOption("deepseek", "DeepSeek 官方 API")
					.setValue(this.plugin.settings.agentProvider)
					.onChange(async (value) => {
						const provider = value === "deepseek" ? "deepseek" : "openai";
						this.plugin.settings.agentProvider = provider;
						if (provider === "deepseek") {
							this.plugin.settings.agentApiBaseUrl = DEEPSEEK_DEFAULT_API_BASE;
							this.plugin.settings.agentChatModel = DEEPSEEK_DEFAULT_CHAT_MODEL;
							this.plugin.settings.agentTranscriptionBaseUrl = "";
							this.plugin.settings.agentTranscriptionApiKey = "";
							this.plugin.settings.agentTranscriptionModel = DEFAULT_SETTINGS.agentTranscriptionModel;
							new Notice("已填入 DeepSeek 官方接口与 deepseek-flash 模型；请填写 DeepSeek API Key。");
						} else {
							if (this.plugin.settings.agentApiBaseUrl === DEEPSEEK_DEFAULT_API_BASE) {
								this.plugin.settings.agentApiBaseUrl = "";
							}
							if (this.plugin.settings.agentChatModel === DEEPSEEK_DEFAULT_CHAT_MODEL) {
								this.plugin.settings.agentChatModel = DEFAULT_SETTINGS.agentChatModel;
							}
						}
						await this.plugin.saveSettings();
						this.display();
					});
			});

		new Setting(containerEl)
			.setName("Agent API 地址")
			.setDesc(
				isDeepSeek
					? "DeepSeek 官方 Chat API 地址：https://api.deepseek.com 或 .../v1；也可以粘贴完整的 /chat/completions 地址。"
					: "兼容 OpenAI Chat Completions 的基础地址，例如 https://api.openai.com/v1；也可以粘贴完整的 /chat/completions 地址。",
			)
			.addText((text) => {
				text
					.setPlaceholder(isDeepSeek ? "https://api.deepseek.com" : "https://api.openai.com/v1")
					.setValue(this.plugin.settings.agentApiBaseUrl)
					.onChange(async (value) => {
						this.plugin.settings.agentApiBaseUrl = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("Agent API Key")
			.setDesc("以 Bearer Token 发送；走无需鉴权的本地服务时可留空。")
			.addText((text) => {
				text.inputEl.type = "password";
				text
					.setPlaceholder("sk-…")
					.setValue(this.plugin.settings.agentApiKey)
					.onChange(async (value) => {
						this.plugin.settings.agentApiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("文本模型")
			.setDesc(
				isDeepSeek
					? "用于生成 AI 课件、整理笔记和制定学习计划，例如 deepseek-flash 或 deepseek-v4-pro。"
					: "用于生成 AI 课件、整理笔记和制定学习计划。",
			)
			.addText((text) => {
				text
					.setPlaceholder(isDeepSeek ? DEEPSEEK_DEFAULT_CHAT_MODEL : "gpt-4o-mini")
					.setValue(this.plugin.settings.agentChatModel)
					.onChange(async (value) => {
						this.plugin.settings.agentChatModel =
							value.trim() || (isDeepSeek ? DEEPSEEK_DEFAULT_CHAT_MODEL : DEFAULT_SETTINGS.agentChatModel);
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("语音转写 API 地址（可选）")
			.setDesc(
				isDeepSeek
					? "留空时使用 DeepSeek 官方地址 https://api.deepseek.com/v1/tools/asr；也可以粘贴完整的 /tools/asr 地址。"
					: "留空时沿用上面的 Agent API 地址，并在其后请求 /audio/transcriptions。",
			)
			.addText((text) => {
				text
					.setPlaceholder(isDeepSeek ? "默认使用 DeepSeek 官方 ASR 地址" : "默认沿用 Agent API 地址")
					.setValue(this.plugin.settings.agentTranscriptionBaseUrl)
					.onChange(async (value) => {
						this.plugin.settings.agentTranscriptionBaseUrl = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("语音转写 API Key（可选）")
			.setDesc("留空时沿用上面的 Agent API Key。")
			.addText((text) => {
				text.inputEl.type = "password";
				text
					.setPlaceholder("默认沿用 Agent API Key")
					.setValue(this.plugin.settings.agentTranscriptionApiKey)
					.onChange(async (value) => {
						this.plugin.settings.agentTranscriptionApiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("语音转写模型")
			.setDesc(
				isDeepSeek
					? "DeepSeek ASR 不需要模型名；此设置仅在 OpenAI 兼容模式下使用。"
					: "调用 /audio/transcriptions 时使用的模型，例如 whisper-1、gpt-4o-mini-transcribe，或本地兼容服务的模型名。",
			)
			.addText((text) => {
				text.inputEl.disabled = isDeepSeek;
				text
					.setPlaceholder("whisper-1")
					.setValue(this.plugin.settings.agentTranscriptionModel)
					.onChange(async (value) => {
						this.plugin.settings.agentTranscriptionModel =
							value.trim() || DEFAULT_SETTINGS.agentTranscriptionModel;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("语音转写语言")
			.setDesc(
				isDeepSeek
					? "DeepSeek ASR 会自动检测语言；此设置仅在 OpenAI 兼容模式下使用。"
					: "传给语音转写接口的语言代码；不确定时可以选择自动检测。",
			)
			.addDropdown((dropdown) => {
				dropdown.selectEl.disabled = isDeepSeek;
				dropdown
					.addOption("auto", "自动检测")
					.addOption("zh", "中文（zh）")
					.addOption("en", "英语（en）")
					.addOption("ja", "日语（ja）")
					.addOption("ko", "韩语（ko）")
					.setValue(this.plugin.settings.agentLanguage || "zh")
					.onChange(async (value) => {
						this.plugin.settings.agentLanguage = value;
						await this.plugin.saveSettings();
					});
			});

		containerEl.createEl("h4", { text: "整理提示词与联网补充" });
		new Setting(containerEl)
			.setName("整理时联网查证（Bing 可信站点）")
			.setDesc(
				"只在点击「整理我的笔记」时，用由标题和正文提炼的短搜索词查询 Bing；只采用百科、高校/政府、标准和官方文档等白名单内的摘要。搜索词会发送给 Bing，失败时自动跳过。AI 引用必须与检索摘要逐字匹配，插件再用行内小字显示来源；不会把网址或摘要全文塞进笔记。",
			)
			.addToggle((toggle) => {
				toggle.setValue(this.plugin.settings.agentResearchEnabled).onChange(async (value) => {
					this.plugin.settings.agentResearchEnabled = value;
					await this.plugin.saveSettings();
				});
			});

		const addPromptSetting = (
			name: string,
			desc: string,
			placeholder: string,
			value: string,
			onChange: (value: string) => void,
		): void => {
			new Setting(containerEl).setName(name).setDesc(desc).addTextArea((text) => {
				text.inputEl.rows = 3;
				text.inputEl.addClass("vn-agent-prompt-input");
				text.setPlaceholder(placeholder).setValue(value).onChange(onChange);
			});
		};

		addPromptSetting(
			"AI 课件补充提示词",
			"可选。会追加到内置提示词之后；只能调整风格/侧重，不能覆盖防臆造和来源规则，最多 2000 字。",
			"例如：尽量用对照表梳理概念；保留老师反复强调的例句…",
			this.plugin.settings.agentCoursewareExtraPrompt,
			(value) => void this.plugin.setExtraPrompt("agentCoursewareExtraPrompt", value),
		);
		addPromptSetting(
			"整理笔记补充提示词",
			"可选。与「整理我的笔记」一起发送。内置规则仍优先：不能编造、不能扩写，保留你原来的表达风格。",
			"例如：按课堂板书顺序整理；保留中英文混写，不要改写成段落…",
			this.plugin.settings.agentOrganizeExtraPrompt,
			(value) => void this.plugin.setExtraPrompt("agentOrganizeExtraPrompt", value),
		);
		addPromptSetting(
			"学习计划补充提示词",
			"可选。与「阶段学习计划」一起发送，用于调整复习节奏或任务形式，不会改变来源标记规则。",
			"例如：复习任务按 20 分钟一块拆分；多安排口述自测…",
			this.plugin.settings.agentStudyPlanExtraPrompt,
			(value) => void this.plugin.setExtraPrompt("agentStudyPlanExtraPrompt", value),
		);

		const favoriteCount = this.plugin.data.favorites.length;
		new Setting(containerEl)
			.setName("页面收藏")
			.setDesc(
				favoriteCount > 0
					? `已保存 ${favoriteCount} 个收藏页面；在侧栏点击书签图标可查看和打开。`
					: "还没有收藏页面。打开网页后，点击侧栏的星标按钮即可收藏。",
			)
			.addButton((button) => {
				button
					.setButtonText("清空收藏")
					.setDisabled(favoriteCount === 0)
					.onClick(() => {
						this.plugin.clearFavorites();
						this.display();
					});
			});

		new Setting(containerEl)
			.setName("观看记录")
			.setDesc(
				this.plugin.data.recent.length > 0
					? `已保存 ${this.plugin.data.recent.length} 条记录，仅在本机保存。`
					: "还没有观看记录。",
			)
			.addButton((button) => {
				button.setButtonText("清空记录").onClick(async () => {
					this.plugin.clearRecentVideos();
					this.display();
				});
			});

		containerEl.createEl("p", {
			cls: "vn-settings-note",
			text: "登录提示：需要在侧栏的内嵌网页里自行登录视频网站。登录状态保存在 Obsidian 本机的独立浏览器分区中，不会上传到第三方服务。",
		});
		this.updateTemplateVisibility();
	}

	private updateTemplateVisibility(): void {
		if (!this.templateSetting) return;
		this.templateSetting.settingEl.style.display =
			this.plugin.settings.citationMode === "custom" ? "" : "none";
	}

	private updatePreview(): void {
		if (!this.previewEl) return;
		const sample = formatCitation(
			{
				url: "https://www.bilibili.com/video/BV1xx411c7mD",
				seconds: 125,
				duration: 3721,
				title: "示例视频",
			},
			this.plugin.settings,
		);
		this.previewEl.textContent = `预览：${sample}`;
	}
}
