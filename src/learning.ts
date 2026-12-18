import { canonicalHistoryKey } from "./utils";

/**
 * Deterministic study records. This module is intentionally independent of
 * Obsidian's runtime so reports can be tested with plain Node.
 */

export const LEARNING_STORE_VERSION = 1;
export const LEARNING_RETENTION_DAYS = 730;
export const LEARNING_SESSION_GAP_MS = 5 * 60 * 1000;
export const DEFAULT_LEARNING_REPORT_FOLDER = "学习记录";

export type LearningPeriod = "day" | "week" | "month" | "custom";

export interface LearningInput {
	url: string;
	courseTitle?: string;
	contentTitle?: string;
	partIndex?: number;
	partTotal?: number;
	seconds: number;
}

export interface LearningSession {
	date: string;
	startAt: number;
	endAt: number;
	seconds: number;
	url: string;
	courseKey: string;
	courseTitle: string;
	contentKey: string;
	contentTitle: string;
	partIndex: number;
	partTotal: number;
}

export interface LearningStore {
	version: number;
	sessions: LearningSession[];
}

export interface LearningRange {
	from: string;
	to: string;
}

export interface LearningReportRequest extends Partial<LearningRange> {
	period: LearningPeriod;
	anchor?: string;
}

export interface LearningContentSummary {
	key: string;
	title: string;
	partIndex: number;
	partTotal: number;
	seconds: number;
	firstStartAt: number;
	lastEndAt: number;
}

export interface LearningCourseSummary {
	key: string;
	title: string;
	url: string;
	seconds: number;
	firstStartAt: number;
	lastEndAt: number;
	contents: LearningContentSummary[];
}

export interface LearningDaySummary {
	date: string;
	seconds: number;
	contents: string[];
}

export interface LearningSummary {
	totalSeconds: number;
	sessionCount: number;
	activeDays: number;
	courseCount: number;
	contentCount: number;
	firstStartAt: number | null;
	lastEndAt: number | null;
	courses: LearningCourseSummary[];
	days: LearningDaySummary[];
}

export interface LearningReport {
	period: LearningPeriod;
	from: string;
	to: string;
	title: string;
	folderName: string;
	fileName: string;
	fileId: string;
	markdown: string;
}

// --------------------------------------------------------------------- dates

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** Local (not UTC) calendar day, because a study session belongs to the user's day. */
export function dateKeyString(date: Date): string {
	return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function localDateKey(timestamp: number): string {
	return dateKeyString(new Date(timestamp));
}

export function parseDateKey(key: string): Date | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
	if (!match) return null;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const date = new Date(year, month - 1, day);
	if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
	return date;
}

export function isValidDateKey(key: string): boolean {
	return parseDateKey(key) !== null;
}

export function addDaysToKey(key: string, amount: number): string {
	const date = parseDateKey(key) ?? new Date();
	date.setDate(date.getDate() + amount);
	return dateKeyString(date);
}

/** Monday is the first day of a report week. */
export function startOfWeekKey(key: string): string {
	const date = parseDateKey(key) ?? new Date();
	const weekday = date.getDay();
	date.setDate(date.getDate() - (weekday === 0 ? 6 : weekday - 1));
	return dateKeyString(date);
}

export function endOfMonthKey(key: string): string {
	const date = parseDateKey(key) ?? new Date();
	return dateKeyString(new Date(date.getFullYear(), date.getMonth() + 1, 0));
}

function weekdayName(date: Date): string {
	return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][date.getDay()] ?? "";
}

function dayInMonth(date: Date): string {
	return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

function shortDayInMonth(date: Date): string {
	return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function longDate(key: string): string {
	const date = parseDateKey(key);
	return date ? dayInMonth(date) : key;
}

/** Human-friendly report range. Invalid keys are shown verbatim instead of throwing. */
export function rangeDisplayLabel(period: LearningPeriod, from: string, to: string): string {
	if (period === "day") return longDate(from);
	if (period === "month" && from.slice(0, 7) === to.slice(0, 7)) return longDate(from).replace(/\d+日$/, "");
	const start = parseDateKey(from);
	const end = parseDateKey(to);
	if (start && end && start.getFullYear() === end.getFullYear()) {
		return `${dayInMonth(start)}–${shortDayInMonth(end)}`;
	}
	return `${longDate(from)}–${longDate(to)}`;
}

export function reportTitle(period: LearningPeriod, from: string, to: string): string {
	const prefix = period === "day" ? "学习日报" : period === "week" ? "学习周报" : period === "month" ? "学习月报" : "学习记录";
	return `${prefix} · ${rangeDisplayLabel(period, from, to)}`;
}

export function reportFolderName(period: LearningPeriod): string {
	return period === "day" ? "日报" : period === "week" ? "周报" : period === "month" ? "月报" : "自选";
}

export function reportFileId(period: LearningPeriod, from: string, to: string): string {
	if (period === "day") return `day:${from}`;
	if (period === "month") return `month:${from.slice(0, 7)}`;
	if (period === "week") return `week:${from}`;
	return `custom:${from}:${to}`;
}

export function reportFileName(period: LearningPeriod, from: string, to: string): string {
	if (period === "day") return `${from}.md`;
	if (period === "month") return `${from.slice(0, 7)}.md`;
	if (period === "week") return `${from}_至_${to}.md`;
	return `${from}_至_${to}.md`;
}

/** Report folder names are relative to the vault; empty falls back to the default. */
export function normaliseLearningReportFolder(value: unknown): string {
	if (typeof value !== "string") return DEFAULT_LEARNING_REPORT_FOLDER;
	const parts = value
		.replace(/\\/g, "/")
		.split("/")
		.map((part) => part.trim().replace(/[\\:*?"<>|]/g, "-"))
		.filter((part) => part && part !== "." && part !== "..");
	return parts.join("/").replace(/^\/+|\/+$/g, "") || DEFAULT_LEARNING_REPORT_FOLDER;
}

export function resolveLearningRange(request: LearningReportRequest): LearningRange {
	const anchor = request.anchor && parseDateKey(request.anchor) ? request.anchor : localDateKey(Date.now());
	if (request.period === "day") return { from: anchor, to: anchor };
	if (request.period === "week") {
		const from = startOfWeekKey(anchor);
		return { from, to: addDaysToKey(from, 6) };
	}
	if (request.period === "month") {
		const from = `${anchor.slice(0, 7)}-01`;
		return { from, to: endOfMonthKey(from) };
	}
	const from = request.from ?? "";
	const to = request.to ?? "";
	if (!isValidDateKey(from) || !isValidDateKey(to)) throw new Error("请选择有效的开始和结束日期（YYYY-MM-DD）。");
	if (from > to) throw new Error("开始日期不能晚于结束日期。");
	return { from, to };
}

// --------------------------------------------------------------- store & keys

export function emptyLearningStore(): LearningStore {
	return { version: LEARNING_STORE_VERSION, sessions: [] };
}

/**
 * Same video across different parts shares one course key. Bilibili's existing
 * history key is `bilibili:<id>:<page>`; removing the trailing page makes P1–Pn
 * siblings while all other sites keep their normal canonical key.
 */
export function learningCourseKey(url: string): string {
	const key = canonicalHistoryKey(url);
	if (key.startsWith("bilibili:")) return key.replace(/:\d+$/, "");
	return key;
}

export function learningContentKey(url: string): string {
	return canonicalHistoryKey(url);
}

function cleanTitle(value: unknown, fallback: string): string {
	if (typeof value !== "string") return fallback;
	const title = value.replace(/\s+/g, " ").trim().slice(0, 300);
	return title || fallback;
}

function positiveInteger(value: unknown): number {
	const number = Math.floor(Number(value));
	return Number.isFinite(number) && number > 0 ? number : 0;
}

export function normaliseLearningStore(value: unknown): LearningStore {
	const out = emptyLearningStore();
	if (!value || typeof value !== "object") return out;
	const raw = value as { sessions?: unknown };
	if (!Array.isArray(raw.sessions)) return out;

	for (const item of raw.sessions) {
		if (!item || typeof item !== "object") continue;
		const row = item as Record<string, unknown>;
		const date = typeof row.date === "string" ? row.date : "";
		const startAt = Number(row.startAt);
		const endAt = Number(row.endAt);
		const seconds = Number(row.seconds);
		if (!isValidDateKey(date) || !Number.isFinite(startAt) || !Number.isFinite(endAt) || !Number.isFinite(seconds)) continue;
		if (startAt <= 0 || seconds <= 0) continue;
		const url = typeof row.url === "string" ? row.url.trim().slice(0, 4000) : "";
		const courseKey =
			(typeof row.courseKey === "string" && row.courseKey.trim()) || learningCourseKey(url) || url;
		const contentKey =
			(typeof row.contentKey === "string" && row.contentKey.trim()) || learningContentKey(url) || courseKey;
		if (!courseKey || !contentKey) continue;
		const courseTitle = cleanTitle(row.courseTitle, "未命名课程");
		const partIndex = positiveInteger(row.partIndex);
		const partTotal = Math.max(partIndex, positiveInteger(row.partTotal));
		out.sessions.push({
			date,
			startAt: Math.min(startAt, endAt),
			endAt: Math.max(startAt, endAt),
			seconds: Math.min(seconds, 366 * 24 * 60 * 60),
			url,
			courseKey,
			courseTitle,
			contentKey,
			contentTitle: cleanTitle(row.contentTitle, courseTitle),
			partIndex,
			partTotal,
		});
	}
	out.sessions.sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt);
	return out;
}

/**
 * Adds a playback interval. Returns true when the store changed. The caller
 * should only pass wall time during which the video was actually playing.
 */
export function recordLearningSession(
	store: LearningStore,
	input: LearningInput,
	now = Date.now(),
): boolean {
	const url = typeof input.url === "string" ? input.url.trim() : "";
	const delta = Number(input.seconds);
	if (!url || !Number.isFinite(delta) || delta <= 0) return false;
	const safeDelta = Math.min(delta, 24 * 60 * 60);
	const courseKey = learningCourseKey(url) || url;
	const contentKey = learningContentKey(url) || courseKey;
	const courseTitle = cleanTitle(input.courseTitle, "未命名课程");
	const contentTitle = cleanTitle(input.contentTitle, courseTitle);
	const partIndex = positiveInteger(input.partIndex);
	const partTotal = Math.max(partIndex, positiveInteger(input.partTotal));
	const date = localDateKey(now);

	for (const session of store.sessions) {
		if (courseKey && session.courseKey === courseKey && input.courseTitle) session.courseTitle = courseTitle;
		if (contentKey && session.contentKey === contentKey && input.contentTitle) session.contentTitle = contentTitle;
		if (contentKey && session.contentKey === contentKey && partIndex > 0) {
			session.partIndex = partIndex;
			session.partTotal = Math.max(partTotal, session.partTotal);
		}
	}

	const last = [...store.sessions].reverse().find((session) => session.date === date && session.contentKey === contentKey);
	if (last && now >= last.endAt - 1000 && now - last.endAt <= LEARNING_SESSION_GAP_MS) {
		last.endAt = Math.max(last.endAt, now);
		last.seconds += safeDelta;
		last.courseTitle = input.courseTitle ? courseTitle : last.courseTitle;
		last.contentTitle = input.contentTitle ? contentTitle : last.contentTitle;
		last.partIndex = partIndex > 0 ? partIndex : last.partIndex;
		last.partTotal = Math.max(last.partTotal, partTotal);
		return true;
	}

	store.sessions.push({
		date,
		startAt: Math.max(0, now - safeDelta * 1000),
		endAt: now,
		seconds: safeDelta,
		url,
		courseKey,
		courseTitle,
		contentKey,
		contentTitle,
		partIndex,
		partTotal,
	});
	store.sessions.sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt);
	store.version = LEARNING_STORE_VERSION;
	return true;
}

export function pruneLearningStore(
	store: LearningStore,
	now = Date.now(),
	retentionDays = LEARNING_RETENTION_DAYS,
): LearningStore {
	const days = Math.max(1, Math.floor(retentionDays));
	const cutoff = addDaysToKey(localDateKey(now), -days);
	const kept = store.sessions.filter((session) => session.date >= cutoff);
	return { version: LEARNING_STORE_VERSION, sessions: kept };
}

// ------------------------------------------------------------------ summaries

function emptySummary(): LearningSummary {
	return {
		totalSeconds: 0,
		sessionCount: 0,
		activeDays: 0,
		courseCount: 0,
		contentCount: 0,
		firstStartAt: null,
		lastEndAt: null,
		courses: [],
		days: [],
	};
}

/** Aggregates sessions by course, part/content and day inside [from, to]. */
export function summariseLearning(store: LearningStore, from: string, to: string): LearningSummary {
	const summary = emptySummary();
	const courses = new Map<
		string,
		{
			key: string;
			title: string;
			url: string;
			seconds: number;
			firstStartAt: number;
			lastEndAt: number;
			contents: Map<string, LearningContentSummary>;
		}
	>();
	const days = new Map<string, { seconds: number; contents: Map<string, string> }>();

	for (const session of store.sessions) {
		if (session.date < from || session.date > to) continue;
		summary.sessionCount += 1;
		summary.totalSeconds += session.seconds;
		summary.firstStartAt = summary.firstStartAt === null ? session.startAt : Math.min(summary.firstStartAt, session.startAt);
		summary.lastEndAt = summary.lastEndAt === null ? session.endAt : Math.max(summary.lastEndAt, session.endAt);

		let course = courses.get(session.courseKey);
		if (!course) {
			course = {
				key: session.courseKey,
				title: session.courseTitle,
				url: session.url,
				seconds: 0,
				firstStartAt: session.startAt,
				lastEndAt: session.endAt,
				contents: new Map(),
			};
			courses.set(session.courseKey, course);
		}
		course.title = session.courseTitle;
		if (session.url) course.url = session.url;
		course.seconds += session.seconds;
		course.firstStartAt = Math.min(course.firstStartAt, session.startAt);
		course.lastEndAt = Math.max(course.lastEndAt, session.endAt);

		let content = course.contents.get(session.contentKey);
		if (!content) {
			content = {
				key: session.contentKey,
				title: session.contentTitle,
				partIndex: session.partIndex,
				partTotal: session.partTotal,
				seconds: 0,
				firstStartAt: session.startAt,
				lastEndAt: session.endAt,
			};
			course.contents.set(session.contentKey, content);
		}
		content.title = session.contentTitle;
		content.partIndex = session.partIndex || content.partIndex;
		content.partTotal = Math.max(content.partTotal, session.partTotal);
		content.seconds += session.seconds;
		content.firstStartAt = Math.min(content.firstStartAt, session.startAt);
		content.lastEndAt = Math.max(content.lastEndAt, session.endAt);

		let day = days.get(session.date);
		if (!day) {
			day = { seconds: 0, contents: new Map() };
			days.set(session.date, day);
		}
		day.seconds += session.seconds;
		day.contents.set(session.contentKey, contentLabel({ title: session.contentTitle, partIndex: session.partIndex, partTotal: session.partTotal }));
	}

	summary.courseCount = courses.size;
	summary.activeDays = days.size;
	for (const course of courses.values()) {
		summary.contentCount += course.contents.size;
		summary.courses.push({
			key: course.key,
			title: course.title,
			url: course.url,
			seconds: course.seconds,
			firstStartAt: course.firstStartAt,
			lastEndAt: course.lastEndAt,
			contents: [...course.contents.values()].sort((a, b) => a.partIndex - b.partIndex || b.seconds - a.seconds),
		});
	}
	summary.courses.sort((a, b) => b.seconds - a.seconds || a.title.localeCompare(b.title));
	summary.days = [...days.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([date, value]) => ({
			date,
			seconds: value.seconds,
			contents: [...value.contents.values()],
		}));
	return summary;
}

export function contentLabel(value: { title: string; partIndex?: number; partTotal?: number }): string {
	return value.partIndex && value.partIndex > 0 ? `P${value.partIndex} · ${value.title}` : value.title;
}

// ---------------------------------------------------------------- formatting

export function formatLearningDuration(seconds: number): string {
	const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
	if (safe <= 0) return "0 分钟";
	if (safe < 60) return `${Math.max(1, Math.round(safe))} 秒`;
	const totalMinutes = Math.round(safe / 60);
	if (totalMinutes < 60) return `${totalMinutes} 分钟`;
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`;
}

function clockTime(timestamp: number): string {
	const date = new Date(timestamp);
	return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function fullDateTime(timestamp: number): string {
	const date = new Date(timestamp);
	return `${dateKeyString(date)} ${clockTime(timestamp)}`;
}

function escapeInline(value: string): string {
	return value.replace(/([\\`*_[\]<>])/g, "\\$1");
}

function tableCell(value: string): string {
	return escapeInline(value).replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
}

function safeLinkUrl(value: string): string | null {
	try {
		const parsed = new URL(value);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
		return parsed.href.replace(/[<>]/g, (character) => encodeURIComponent(character));
	} catch {
		return null;
	}
}

function courseTitleMarkdown(course: LearningCourseSummary): string {
	const title = escapeInline(course.title);
	const url = safeLinkUrl(course.url);
	return url ? `[${title}](<${url}>)` : title;
}

function dayTableCell(key: string): string {
	const date = parseDateKey(key);
	if (!date) return key;
	return `${date.getMonth() + 1}月${date.getDate()}日（${weekdayName(date)}）`;
}

function periodLine(period: LearningPeriod, from: string, to: string): string {
	const start = parseDateKey(from);
	const end = parseDateKey(to);
	if (period === "day") return `统计日期：${from}（${start ? weekdayName(start) : ""}）`;
	if (period === "month" && from.slice(0, 7) === to.slice(0, 7)) {
		return `统计周期：${from.slice(0, 7)}（共 ${countDays(from, to)} 天）`;
	}
	return `统计周期：${from}（${start ? weekdayName(start) : ""}）至 ${to}（${end ? weekdayName(end) : ""}）`;
}

function countDays(from: string, to: string): number {
	const start = parseDateKey(from);
	const end = parseDateKey(to);
	if (!start || !end) return 1;
	return Math.max(1, Math.round((Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86400000) + 1);
}

function overviewMarkdown(
	period: LearningPeriod,
	from: string,
	to: string,
	summary: LearningSummary,
): string[] {
	const lines: string[] = ["## 学习概览", ""];
	lines.push(`- **学习时长**：${formatLearningDuration(summary.totalSeconds)}`);
	if (summary.firstStartAt !== null && summary.lastEndAt !== null) {
		if (period === "day") lines.push(`- **学习时段**：${clockTime(summary.firstStartAt)}–${clockTime(summary.lastEndAt)}`);
		else lines.push(`- **有记录的学习日**：${summary.activeDays} / ${countDays(from, to)} 天`);
	}
	lines.push(`- **学习课程**：${summary.courseCount} 门`);
	lines.push(`- **学习内容**：${summary.contentCount} 项`);
	if (period !== "day" && summary.activeDays > 0) {
		lines.push(`- **日均学习**：${formatLearningDuration(summary.totalSeconds / summary.activeDays)}（按有记录的学习日）`);
	}
	return lines;
}

function courseDetailsMarkdown(summary: LearningSummary): string[] {
	const lines: string[] = ["## 学了什么", ""];
	summary.courses.forEach((course, index) => {
		lines.push(`### ${index + 1}. ${courseTitleMarkdown(course)}`, "");
		lines.push(`- **学习时长**：${formatLearningDuration(course.seconds)}`);
		lines.push(`- **有记录时段**：${clockTime(course.firstStartAt)}–${clockTime(course.lastEndAt)}`);
		lines.push("");

		const only = course.contents.length === 1 ? course.contents[0] : null;
		if (only && !only.partIndex && only.title === course.title) {
			lines.push("");
			return;
		}
		if (only && !only.partIndex) {
			lines.push(`- **学习内容**：${escapeInline(only.title)}（${formatLearningDuration(only.seconds)}）`, "");
			return;
		}

		lines.push("| 学习内容 | 时长 | 有记录时段 |");
		lines.push("| --- | ---: | --- |");
		for (const content of course.contents) {
			lines.push(
				`| ${tableCell(contentLabel(content))} | ${formatLearningDuration(content.seconds)} | ${clockTime(content.firstStartAt)}–${clockTime(content.lastEndAt)} |`,
			);
		}
		lines.push("");
	});
	return lines;
}

function dayTimelineMarkdown(store: LearningStore, from: string, to: string): string[] {
	const sessions = store.sessions
		.filter((session) => session.date >= from && session.date <= to)
		.sort((a, b) => a.startAt - b.startAt);
	if (sessions.length === 0) return [];
	const lines: string[] = ["## 学习时间线", "", "| 开始 | 结束 | 课程 | 学习内容 | 时长 |", "| --- | --- | --- | --- | ---: |"];
	for (const session of sessions) {
		const content = session.partIndex > 0 ? `P${session.partIndex} · ${session.contentTitle}` : session.contentTitle;
		lines.push(
			`| ${clockTime(session.startAt)} | ${clockTime(session.endAt)} | ${tableCell(session.courseTitle)} | ${tableCell(content)} | ${formatLearningDuration(session.seconds)} |`,
		);
	}
	lines.push("");
	return lines;
}

function dailyBreakdownMarkdown(summary: LearningSummary): string[] {
	if (summary.days.length === 0) return [];
	const lines: string[] = ["## 每日学习", "", "| 日期 | 学习时长 | 学习内容 |", "| --- | ---: | --- |"];
	for (const day of summary.days) {
		lines.push(`| ${dayTableCell(day.date)} | ${formatLearningDuration(day.seconds)} | ${tableCell(day.contents.join("；"))} |`);
	}
	lines.push("");
	return lines;
}

/**
 * Builds a deterministic Markdown report. No model call is involved: every
 * number and title comes from recorded playback sessions.
 */
export function generateLearningReport(
	store: LearningStore,
	request: LearningReportRequest,
	now = Date.now(),
): LearningReport {
	const range = resolveLearningRange({ ...request, anchor: request.anchor ?? localDateKey(now) });
	const { from, to } = range;
	const summary = summariseLearning(store, from, to);
	const title = reportTitle(request.period, from, to);
	const lines: string[] = [
		`# ${title}`,
		"",
		`> ${periodLine(request.period, from, to)} · 视频旁注 · 生成于 ${fullDateTime(now)}`,
		"",
		...overviewMarkdown(request.period, from, to, summary),
		"",
	];

	if (summary.totalSeconds <= 0 || summary.sessionCount === 0) {
		lines.push("这个统计周期还没有学习记录。打开网页视频并播放后，视频旁注会自动把学习时间记入日报、周报和月报。", "");
	} else {
		if (request.period === "day") lines.push(...dayTimelineMarkdown(store, from, to));
		else lines.push(...dailyBreakdownMarkdown(summary));
		lines.push(...courseDetailsMarkdown(summary));
	}

	return {
		period: request.period,
		from,
		to,
		title,
		folderName: reportFolderName(request.period),
		fileName: reportFileName(request.period, from, to),
		fileId: reportFileId(request.period, from, to),
		markdown: lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n",
	};
}

/** Wraps a report in stable markers so a regenerated report can update in place. */
export function learningReportBlock(report: LearningReport): string {
	return `<!-- video-notes-learning:${report.fileId}:start -->\n${report.markdown.trimEnd()}\n<!-- video-notes-learning:${report.fileId}:end -->`;
}

/** Replaces the last generated block with the same ID, otherwise appends it. */
export function upsertManagedLearningBlock(note: string, id: string, block: string): string {
	const start = `<!-- video-notes-learning:${id}:start -->`;
	const end = `<!-- video-notes-learning:${id}:end -->`;
	const startAt = note.lastIndexOf(start);
	const endAt = note.indexOf(end, startAt >= 0 ? startAt + start.length : 0);
	if (startAt >= 0 && endAt >= 0) {
		return `${note.slice(0, startAt)}${block}${note.slice(endAt + end.length)}`;
	}
	const trimmed = note.trimEnd();
	return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}
