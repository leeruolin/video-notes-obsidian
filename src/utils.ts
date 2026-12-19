export type CitationMode = "link" | "plain" | "custom";
export type VideoSide = "left" | "right";

export const DEFAULT_SCREENSHOT_FOLDER = "视频截图";

export interface CitationSettings {
	citationMode: CitationMode;
	customTemplate: string;
}

export interface CitationContext {
	url: string;
	seconds: number;
	title?: string;
	duration?: number;
}

const SCHEME_URL = /https?:\/\/[^\s<>"'\u3000，。！？；、）】》]+/i;
const BARE_URL = /^(?:www\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s]*)?$/i;
const LOCAL_URL = /^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:[/?#][^\s]*)?$/i;

function countCharacter(value: string, character: string): number {
	let count = 0;
	for (const current of value) {
		if (current === character) count += 1;
	}
	return count;
}

/**
 * Accepts a normal URL, a scheme-less URL, or the share text copied from a
 * video app ("【标题】 https://b23.tv/xxxx"). Only http(s) URLs are allowed.
 */
export function normalizeInputUrl(input: string): string | null {
	const text = input.trim();
	if (!text) return null;

	const match = text.match(SCHEME_URL);
	let candidate = match?.[0] ?? null;
	if (!candidate) {
		if (!BARE_URL.test(text) && !LOCAL_URL.test(text)) return null;
		candidate = `https://${text}`;
	}

	// Remove punctuation which commonly surrounds a URL in copied share text.
	candidate = candidate.replace(/[，。！？；、）】》]+$/u, "");
	while (/[.,;!?]$/.test(candidate)) candidate = candidate.slice(0, -1);
	while (candidate.endsWith(")") && countCharacter(candidate, ")") > countCharacter(candidate, "(")) {
		candidate = candidate.slice(0, -1);
	}

	try {
		const parsed = new URL(candidate);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
		if (!parsed.hostname) return null;
		return parsed.href;
	} catch {
		return null;
	}
}

export function formatTime(seconds: number, showHours = false): string {
	let total = Number.isFinite(seconds) ? Math.floor(Math.max(0, seconds)) : 0;
	const hasHours = showHours || total >= 3600;
	const hours = Math.floor(total / 3600);
	total -= hours * 3600;
	const minutes = Math.floor(total / 60);
	const secs = total % 60;
	const secsText = String(secs).padStart(2, "0");
	if (hasHours) {
		return `${hours}:${String(minutes).padStart(2, "0")}:${secsText}`;
	}
	return `${String(minutes).padStart(2, "0")}:${secsText}`;
}

export function getYouTubeId(url: URL): string | null {
	const host = url.hostname.replace(/^www\./, "").toLowerCase();
	if (host === "youtu.be") {
		const id = url.pathname.split("/").filter(Boolean)[0];
		return id || null;
	}
	if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
		if (url.pathname === "/watch") return url.searchParams.get("v") || null;
		const match = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
		return match?.[1] ?? null;
	}
	return null;
}

function getBilibiliKey(url: URL): string | null {
	const host = url.hostname.replace(/^www\.|^m\./, "").toLowerCase();
	if (host !== "bilibili.com") return null;

	const video = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
	if (video) {
		const page = url.searchParams.get("p") ?? "1";
		return `bilibili:${video[1].toLowerCase()}:${page}`;
	}
	const bangumi = url.pathname.match(/^\/bangumi\/play\/(ep\d+|ss\d+)/i);
	if (bangumi) return `bilibili:${bangumi[1].toLowerCase()}`;
	return null;
}

const TRACKING_PARAMS = new Set([
	"t",
	"start",
	"time_continue",
	"si",
	"feature",
	"fbclid",
	"gclid",
	"spm_id_from",
	"vd_source",
	"from",
	"seid",
	"share_source",
	"share_medium",
	"share_plat",
	"share_session_id",
	"share_tag",
	"timestamp",
	"unique_k",
	"bbid",
	"ts",
]);

/** A stable key used to group timestamped links and history entries. */
export function canonicalHistoryKey(input: string): string {
	let url: URL;
	try {
		url = new URL(input);
	} catch {
		return input.trim();
	}

	const youtubeId = getYouTubeId(url);
	if (youtubeId) return `youtube:${youtubeId}`;

	const bilibiliKey = getBilibiliKey(url);
	if (bilibiliKey) return bilibiliKey;

	url.hash = "";
	for (const key of [...url.searchParams.keys()]) {
		if (TRACKING_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
	}
	url.searchParams.sort();
	const path = url.pathname.replace(/\/+$/, "") || "/";
	const host = url.hostname.replace(/^www\./, "").toLowerCase();
	return `${host}${path}${url.search}`;
}

/**
 * Adds a provider-native "play from here" parameter when the site supports it.
 * Unknown sites keep their URL unchanged so we never break their routing.
 */
export function buildTimestampUrl(input: string, seconds: number): string {
	const safeSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
	let url: URL;
	try {
		url = new URL(input);
	} catch {
		return input;
	}

	const youtubeId = getYouTubeId(url);
	if (youtubeId) {
		const host = url.hostname.toLowerCase();
		if (host === "youtu.be") {
			url.searchParams.set("t", `${safeSeconds}s`);
		} else if (url.pathname.startsWith("/embed/") || url.pathname.startsWith("/v/")) {
			url.searchParams.set("start", String(safeSeconds));
		} else if (url.pathname === "/watch" || url.pathname.startsWith("/shorts/") || url.pathname.startsWith("/live/")) {
			url.searchParams.set("t", `${safeSeconds}s`);
		}
		return url.href;
	}

	if (getBilibiliKey(url)) {
		url.searchParams.set("t", String(safeSeconds));
		return url.href;
	}

	// Vimeo's public player understands the media-fragment style time.
	const host = url.hostname.replace(/^www\./, "").toLowerCase();
	if (host === "vimeo.com" || host.endsWith(".vimeo.com")) {
		url.hash = `t=${safeSeconds}s`;
		return url.href;
	}

	// For any other site, update an existing time parameter but do not invent
	// parameters that the site may not understand.
	if (url.searchParams.has("t")) url.searchParams.set("t", String(safeSeconds));
	return url.href;
}

function parseTimestampToken(raw: string | null): number | null {
	if (!raw) return null;
	const match = raw.match(/^(\d+(?:\.\d+)?)s?$/i);
	if (!match) return null;
	const seconds = Number(match[1]);
	return Number.isFinite(seconds) ? seconds : null;
}

/**
 * Reads the playback time carried by a timestamp link. Returns null when the
 * URL has no explicit, numeric time so ordinary links keep their normal
 * Obsidian/browser handling.
 */
export function getTimestampFromUrl(input: string): number | null {
	let url: URL;
	try {
		url = new URL(input);
	} catch {
		return null;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return null;

	const direct = parseTimestampToken(url.searchParams.get("t"));
	if (direct !== null) return direct;

	if (getYouTubeId(url)) {
		const start = parseTimestampToken(url.searchParams.get("start"));
		if (start !== null) return start;
	}

	if (url.hash) {
		for (const part of url.hash.slice(1).split("&")) {
			if (part.toLowerCase().startsWith("t=")) {
				const fragmentTime = parseTimestampToken(decodeURIComponent(part.slice(2)));
				if (fragmentTime !== null) return fragmentTime;
			}
		}
	}
	return null;
}

export function formatCitation(
	context: CitationContext,
	settings: CitationSettings,
): string {
	const seconds = Math.max(0, Math.floor(Number.isFinite(context.seconds) ? context.seconds : 0));
	const showHours = (context.duration ?? 0) >= 3600;
	const time = formatTime(seconds, showHours);
	const timeUrl = buildTimestampUrl(context.url, seconds);
	const mode = settings.citationMode;

	if (mode === "plain") return time;

	if (mode === "custom") {
		const template = settings.customTemplate.trim() || "[{time}]({url})";
		const values: Record<string, string> = {
			time,
			seconds: String(seconds),
			url: timeUrl,
			title: context.title?.trim() || "",
		};
		return template.replace(/\{(time|seconds|url|title)\}/g, (_, token: string) => values[token]);
	}

	return `[${time}](${timeUrl})`;
}

export function wrapSelectionAsTimestampLink(
	selection: string,
	url: string,
	seconds: number,
): string {
	const label = selection
		.trim()
		.replace(/\r?\n/g, " ")
		.replace(/([\\[\]])/g, "\\$1");
	if (!label) return "";
	return `[${label}](${buildTimestampUrl(url, seconds)})`;
}

export function siteLabel(input: string): string {
	try {
		const url = new URL(input);
		const host = url.hostname.replace(/^www\./, "").toLowerCase();
		if (host === "bilibili.com" || host.endsWith(".bilibili.com")) return "哔哩哔哩";
		if (host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com")) return "YouTube";
		if (host === "vimeo.com" || host.endsWith(".vimeo.com")) return "Vimeo";
		return host;
	} catch {
		return "网页视频";
	}
}

export function truncateText(value: string, maxLength = 64): string {
	const compact = value.replace(/\s+/g, " ").trim();
	if (compact.length <= maxLength) return compact;
	return `${compact.slice(0, Math.max(0, maxLength - 1))}…`;
}

export function clampNumber(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.min(max, Math.max(min, value));
}

/**
 * Sanitise the user-facing screenshot folder into a safe vault-relative path.
 * Backslashes are accepted for convenience, and traversal segments are
 * rejected entirely instead of being quietly written to a surprising place.
 */
export function normaliseScreenshotFolder(input: unknown): string {
	if (typeof input !== "string") return DEFAULT_SCREENSHOT_FOLDER;
	const pieces = input
		.replace(/\\/g, "/")
		.split("/")
		.map((piece) => piece.trim())
		.filter(Boolean);
	if (pieces.length === 0 || pieces.some((piece) => piece === "." || piece === "..")) {
		return DEFAULT_SCREENSHOT_FOLDER;
	}
	const cleaned = pieces
		.map((piece) =>
			Array.from(piece, (character) => {
				const code = character.charCodeAt(0);
				return code <= 0x1f || '<>:"|?*'.includes(character) ? "-" : character;
			})
				.join("")
				.replace(/[. ]+$/g, "")
				.trim(),
		)
		.filter(Boolean);
	return cleaned.length > 0 ? cleaned.join("/") : DEFAULT_SCREENSHOT_FOLDER;
}

/** A collision-resistant, cross-platform PNG filename for a captured frame. */
export function screenshotFileName(date: Date, seconds: number): string {
	const safeDate = Number.isFinite(date.getTime()) ? date : new Date(0);
	const stamp = safeDate.toISOString().replace(/[:.]/g, "-").replace("T", "-").replace("Z", "");
	const safeSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
	const minutes = Math.floor(safeSeconds / 60);
	const remainder = safeSeconds % 60;
	return `video-screenshot-${stamp}-${String(minutes).padStart(2, "0")}m${String(remainder).padStart(2, "0")}s.png`;
}
