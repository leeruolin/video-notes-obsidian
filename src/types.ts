import { normaliseScreenshotFolder, type CitationMode, type VideoSide } from "./utils";
import type { ChatStore } from "./chat";
import { normaliseLearningReportFolder, type LearningStore } from "./learning";

export type AgentProvider = "openai" | "deepseek";

export interface VideoNotesSettings {
	citationMode: CitationMode;
	customTemplate: string;
	seekStep: number;
	zoom: number;
	playbackRate: number;
	resumeLastVideo: boolean;
	videoSide: VideoSide;
	screenshotFolder: string;
	screenshotTimestamp: boolean;
	agentProvider: AgentProvider;
	agentApiBaseUrl: string;
	agentApiKey: string;
	agentChatModel: string;
	agentTranscriptionBaseUrl: string;
	agentTranscriptionApiKey: string;
	agentTranscriptionModel: string;
	agentLanguage: string;
	agentResearchEnabled: boolean;
	agentCoursewareExtraPrompt: string;
	agentOrganizeExtraPrompt: string;
	agentStudyPlanExtraPrompt: string;
	learningTrackingEnabled: boolean;
	learningReportFolder: string;
	proLicenseKey: string;
}

export interface RecentVideo {
	key: string;
	url: string;
	title: string;
	lastTime: number;
	duration: number;
	visitedAt: number;
}

export interface FavoritePage {
	key: string;
	url: string;
	title: string;
	addedAt: number;
}

export interface VideoNotesData {
	settings: VideoNotesSettings;
	recent: RecentVideo[];
	lastVideo: RecentVideo | null;
	favorites: FavoritePage[];
	chat: ChatStore;
	learning: LearningStore;
}

export const DEFAULT_SETTINGS: VideoNotesSettings = {
	citationMode: "link",
	customTemplate: "[{time}]({url})",
	seekStep: 10,
	zoom: 1,
	playbackRate: 1,
	resumeLastVideo: true,
	videoSide: "right",
	screenshotFolder: "视频截图",
	screenshotTimestamp: true,
	agentProvider: "openai",
	agentApiBaseUrl: "",
	agentApiKey: "",
	agentChatModel: "gpt-4o-mini",
	agentTranscriptionBaseUrl: "",
	agentTranscriptionApiKey: "",
	agentTranscriptionModel: "whisper-1",
	agentLanguage: "zh",
	agentResearchEnabled: true,
	agentCoursewareExtraPrompt: "",
	agentOrganizeExtraPrompt: "",
	agentStudyPlanExtraPrompt: "",
	learningTrackingEnabled: true,
	learningReportFolder: "学习记录",
	proLicenseKey: "",
};

export const SEEK_STEPS = [5, 10, 15, 30, 60];
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2;

export interface VideoInfo {
	found: boolean;
	url: string;
	title: string;
	paused?: boolean;
	ended?: boolean;
	currentTime?: number;
	duration?: number;
	playbackRate?: number;
	readyState?: number;
	visible?: boolean;
	error?: string;
	/** The video/series heading, independent of a particular playlist part. */
	courseTitle?: string;
	/** The current part/chapter title. Equals the course title for a single-part video. */
	contentTitle?: string;
	partIndex?: number;
	partTotal?: number;
}

export const EMPTY_VIDEO_INFO: VideoInfo = {
	found: false,
	url: "",
	title: "",
};

export const NO_VIDEO: VideoInfo = {
	...EMPTY_VIDEO_INFO,
};

export function normaliseSettings(value: Partial<VideoNotesSettings> | undefined): VideoNotesSettings {
	const input = value ?? {};
	const mode = input.citationMode;
	const citationMode: CitationMode =
		mode === "plain" || mode === "custom" || mode === "link" ? mode : DEFAULT_SETTINGS.citationMode;
	const seekStep = Number(input.seekStep);
	const zoom = Number(input.zoom);
	const rate = Number(input.playbackRate);
	return {
		citationMode,
		customTemplate:
			typeof input.customTemplate === "string" && input.customTemplate.trim()
				? input.customTemplate
				: DEFAULT_SETTINGS.customTemplate,
		seekStep: SEEK_STEPS.includes(seekStep) ? seekStep : DEFAULT_SETTINGS.seekStep,
		zoom: Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) : DEFAULT_SETTINGS.zoom,
		playbackRate: Number.isFinite(rate) && rate >= 0.25 && rate <= 4 ? rate : DEFAULT_SETTINGS.playbackRate,
		resumeLastVideo: input.resumeLastVideo !== false,
		videoSide: input.videoSide === "left" || input.videoSide === "right" ? input.videoSide : DEFAULT_SETTINGS.videoSide,
		screenshotFolder: normaliseScreenshotFolder(input.screenshotFolder),
		screenshotTimestamp: input.screenshotTimestamp !== false,
		agentProvider: input.agentProvider === "deepseek" ? "deepseek" : "openai",
		agentApiBaseUrl: typeof input.agentApiBaseUrl === "string" ? input.agentApiBaseUrl.trim() : "",
		agentApiKey: typeof input.agentApiKey === "string" ? input.agentApiKey.trim() : "",
		agentChatModel:
			typeof input.agentChatModel === "string" && input.agentChatModel.trim()
				? input.agentChatModel.trim()
				: DEFAULT_SETTINGS.agentChatModel,
		agentTranscriptionBaseUrl:
			typeof input.agentTranscriptionBaseUrl === "string" ? input.agentTranscriptionBaseUrl.trim() : "",
		agentTranscriptionApiKey:
			typeof input.agentTranscriptionApiKey === "string" ? input.agentTranscriptionApiKey.trim() : "",
		agentTranscriptionModel:
			typeof input.agentTranscriptionModel === "string" && input.agentTranscriptionModel.trim()
				? input.agentTranscriptionModel.trim()
				: DEFAULT_SETTINGS.agentTranscriptionModel,
		agentLanguage: typeof input.agentLanguage === "string" ? input.agentLanguage.trim() : "zh",
		agentResearchEnabled: input.agentResearchEnabled !== false,
		agentCoursewareExtraPrompt:
			typeof input.agentCoursewareExtraPrompt === "string"
				? input.agentCoursewareExtraPrompt.trim().slice(0, 2000)
				: "",
		agentOrganizeExtraPrompt:
			typeof input.agentOrganizeExtraPrompt === "string"
				? input.agentOrganizeExtraPrompt.trim().slice(0, 2000)
				: "",
		agentStudyPlanExtraPrompt:
			typeof input.agentStudyPlanExtraPrompt === "string"
				? input.agentStudyPlanExtraPrompt.trim().slice(0, 2000)
				: "",
		learningTrackingEnabled: input.learningTrackingEnabled !== false,
		learningReportFolder: normaliseLearningReportFolder(input.learningReportFolder),
		proLicenseKey: typeof input.proLicenseKey === "string" ? input.proLicenseKey.trim() : "",
	};
}

export interface NativeImageLike {
	getSize(): { width: number; height: number };
	isEmpty?(): boolean;
	toPNG(): Uint8Array;
}

export interface VideoCaptureRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface VideoFrameCapture {
	data: ArrayBuffer;
	seconds: number;
	width: number;
	height: number;
}

export interface AudioCaptureStatus {
	active: boolean;
	seconds: number;
	duration: number;
	ended: boolean;
	paused: boolean;
	bytes: number;
	state: string;
	error: string;
}

export interface AudioCaptureResult {
	ok: boolean;
	error?: string;
	base64?: string;
	bytes: number;
	mime?: string;
	startTime?: number;
	endTime?: number;
	duration?: number;
}

/** The subset of Electron's <webview> API used by the plugin (typed locally). */
export interface WebviewTag extends HTMLElement {
	src: string;
	partition: string;
	getWebContentsId(): number;
	executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
	reload(): void;
	stop(): void;
	canGoBack(): boolean;
	goBack(): void;
	loadURL(url: string): Promise<void>;
	setZoomFactor(factor: number): void | Promise<void>;
	capturePage(rect?: VideoCaptureRect): Promise<NativeImageLike>;
}
