import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let learning;

before(async () => {
	learning = await importTs("src/learning.ts");
});

function localTime(year, month, day, hour = 10, minute = 0) {
	return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function bili(part = 1) {
	return `https://www.bilibili.com/video/BV1xx411c7mD?p=${part}`;
}

describe("learning records", () => {
	test("actual playback intervals merge on the same video and split after a long gap", () => {
		const store = learning.emptyLearningStore();
		const base = localTime(2026, 12, 20, 10);
		assert.equal(
			learning.recordLearningSession(
				store,
				{ url: bili(1), courseTitle: "线性代数", contentTitle: "行列式", partIndex: 1, partTotal: 3, seconds: 30 },
				base,
			),
			true,
		);
		learning.recordLearningSession(
			store,
			{ url: bili(1), courseTitle: "线性代数", contentTitle: "行列式", partIndex: 1, partTotal: 3, seconds: 25 },
			base + 31_000,
		);
		assert.equal(store.sessions.length, 1);
		assert.equal(store.sessions[0].seconds, 55);
		assert.equal(store.sessions[0].startAt, base - 30_000);

		learning.recordLearningSession(
			store,
			{ url: bili(1), courseTitle: "线性代数", contentTitle: "行列式", partIndex: 1, partTotal: 3, seconds: 10 },
			base + 31_000 + 6 * 60_000,
		);
		assert.equal(store.sessions.length, 2);
		assert.equal(store.sessions[1].seconds, 10);
		assert.equal(learning.recordLearningSession(store, { url: bili(1), seconds: 0 }, base), false);
	});

	test("different parts are grouped under one course and keep their own titles", () => {
		const store = learning.emptyLearningStore();
		const base = localTime(2026, 12, 20, 14);
		learning.recordLearningSession(
			store,
			{ url: bili(1), courseTitle: "线性代数", contentTitle: "行列式的定义", partIndex: 1, partTotal: 2, seconds: 60 },
			base,
		);
		learning.recordLearningSession(
			store,
			{ url: bili(2), courseTitle: "线性代数", contentTitle: "排列与逆序数", partIndex: 2, partTotal: 2, seconds: 120 },
			base + 10 * 60_000,
		);
		// A rename in the page title should propagate to earlier records of the same course.
		learning.recordLearningSession(
			store,
			{ url: bili(2), courseTitle: "线性代数（完整版）", contentTitle: "排列与逆序数", partIndex: 2, partTotal: 2, seconds: 20 },
			base + 10 * 60_000 + 20_000,
		);
		const summary = learning.summariseLearning(store, "2026-12-20", "2026-12-20");
		assert.equal(summary.totalSeconds, 200);
		assert.equal(summary.courseCount, 1);
		assert.equal(summary.contentCount, 2);
		assert.equal(summary.courses[0].title, "线性代数（完整版）");
		assert.deepEqual(
			summary.courses[0].contents.map(learning.contentLabel),
			["P1 · 行列式的定义", "P2 · 排列与逆序数"],
		);
		assert.equal(learning.learningCourseKey(bili(1)), learning.learningCourseKey(bili(2)));
		assert.notEqual(learning.learningContentKey(bili(1)), learning.learningContentKey(bili(2)));
		assert.notEqual(learning.learningCourseKey("https://www.youtube.com/watch?v=a"), learning.learningCourseKey("https://www.youtube.com/watch?v=b"));
	});

	test("date helpers use local calendar dates and Monday-based weeks", () => {
		assert.equal(learning.localDateKey(localTime(2026, 12, 20, 23, 59)), "2026-12-20");
		assert.equal(learning.startOfWeekKey("2026-12-20"), "2026-12-14");
		assert.equal(learning.addDaysToKey("2026-12-14", 6), "2026-12-20");
		assert.equal(learning.endOfMonthKey("2026-12-10"), "2026-12-31");
		assert.equal(learning.endOfMonthKey("2024-02-01"), "2024-02-29");
		assert.equal(learning.isValidDateKey("2026-02-30"), false);
		assert.deepEqual(learning.resolveLearningRange({ period: "day", anchor: "2026-12-20" }), {
			from: "2026-12-20",
			to: "2026-12-20",
		});
		assert.deepEqual(learning.resolveLearningRange({ period: "week", anchor: "2026-12-20" }), {
			from: "2026-12-14",
			to: "2026-12-20",
		});
		assert.deepEqual(learning.resolveLearningRange({ period: "month", anchor: "2026-12-20" }), {
			from: "2026-12-01",
			to: "2026-12-31",
		});
		assert.throws(() => learning.resolveLearningRange({ period: "custom", from: "2026-12-20", to: "2026-12-01" }));
	});

	test("report ranges, titles and filenames use deterministic calendar labels", () => {
		const report = learning.generateLearningReport(learning.emptyLearningStore(), { period: "week", anchor: "2026-12-20" }, localTime(2026, 12, 20, 21));
		assert.equal(report.fileName, "2026-12-14_至_2026-12-20.md");
		assert.equal(report.folderName, "周报");
		assert.equal(report.title, "学习周报 · 2026年12月14日–12月20日");
		assert.match(report.markdown, /没有学习记录/);
		assert.equal(learning.generateLearningReport(learning.emptyLearningStore(), { period: "day", anchor: "2026-12-20" }).folderName, "日报");
		assert.equal(learning.generateLearningReport(learning.emptyLearningStore(), { period: "month", anchor: "2026-12-20" }).fileName, "2026-12.md");
		assert.equal(learning.generateLearningReport(learning.emptyLearningStore(), { period: "custom", from: "2026-12-01", to: "2026-12-09" }).fileName, "2026-12-01_至_2026-12-09.md");
		assert.equal(learning.normaliseLearningReportFolder(" /我的 记录// 日报/ "), "我的 记录/日报");
		assert.equal(learning.normaliseLearningReportFolder(""), "学习记录");
	});

	test("weekly report lists course titles, every part title, durations and daily breakdown", () => {
		const store = learning.emptyLearningStore();
		const monday = localTime(2026, 12, 14, 20, 0);
		learning.recordLearningSession(
			store,
			{ url: bili(1), courseTitle: "高等数学", contentTitle: "极限的定义", partIndex: 1, partTotal: 2, seconds: 300 },
			monday,
		);
		learning.recordLearningSession(
			store,
			{ url: bili(2), courseTitle: "高等数学", contentTitle: "极限的运算法则", partIndex: 2, partTotal: 2, seconds: 600 },
			monday + 30 * 60_000,
		);
		learning.recordLearningSession(
			store,
			{ url: "https://www.youtube.com/watch?v=abc123", courseTitle: "JavaScript 入门", seconds: 1800 },
			localTime(2026, 12, 16, 9, 0),
		);

		const report = learning.generateLearningReport(store, { period: "week", anchor: "2026-12-20" }, localTime(2026, 12, 20, 21));
		assert.match(report.markdown, /^# 学习周报 · 2026年12月14日–12月20日/);
		assert.match(report.markdown, /\*\*学习时长\*\*：45 分钟/);
		assert.match(report.markdown, /\*\*学习课程\*\*：2 门/);
		assert.match(report.markdown, /\*\*学习内容\*\*：3 项/);
		assert.match(report.markdown, /## 每日学习/);
		assert.match(report.markdown, /12月14日（周一）.*15 分钟/s);
		assert.match(report.markdown, /12月16日（周三）.*30 分钟/s);
		assert.match(report.markdown, /P1 · 极限的定义/);
		assert.match(report.markdown, /P2 · 极限的运算法则/);
		assert.match(report.markdown, /\[高等数学\]\(<https:\/\/www\.bilibili\.com\/video\/BV1xx411c7mD\?p=[12]>\)/);
		assert.match(report.markdown, /\[JavaScript 入门\]/);
		assert.equal(report.fileId, "week:2026-12-14");
	});

	test("daily report has a timeline and excludes sessions outside its day", () => {
		const store = learning.emptyLearningStore();
		learning.recordLearningSession(
			store,
			{ url: bili(1), courseTitle: "线性代数", contentTitle: "行列式", partIndex: 1, partTotal: 1, seconds: 120 },
			localTime(2026, 12, 20, 9, 5),
		);
		learning.recordLearningSession(
			store,
			{ url: "https://example.com/video", courseTitle: "另一门课", seconds: 60 },
			localTime(2026, 12, 21, 9, 5),
		);
		const report = learning.generateLearningReport(store, { period: "day", anchor: "2026-12-20" }, localTime(2026, 12, 20, 22));
		assert.match(report.markdown, /## 学习时间线/);
		assert.match(report.markdown, /\| 09:03 \| 09:05 \| 线性代数 \| P1 · 行列式 \| 2 分钟 \|/);
		assert.doesNotMatch(report.markdown, /另一门课/);
		assert.match(report.markdown, /生成于 2026-12-20 22:00/);
	});

	test("generated report blocks replace in place and preserve surrounding user text", () => {
		const report = learning.generateLearningReport(learning.emptyLearningStore(), { period: "day", anchor: "2026-12-20" });
		const block = learning.learningReportBlock(report);
		let note = "我的原始笔记。\n";
		note = learning.upsertManagedLearningBlock(note, report.fileId, block);
		assert.match(note, /我的原始笔记/);
		assert.equal((note.match(/video-notes-learning:day:2026-12-20:start/g) ?? []).length, 1);
		note = learning.upsertManagedLearningBlock(note, report.fileId, block.replace("没有学习记录", "已更新内容"));
		assert.equal((note.match(/video-notes-learning:day:2026-12-20:start/g) ?? []).length, 1);
		assert.match(note, /已更新内容/);
		assert.match(note, /我的原始笔记/);
	});

	test("normalisation drops malformed sessions and pruning keeps the configured window", () => {
		const store = learning.normaliseLearningStore({
			sessions: [
				{ date: "2026-12-20", startAt: 1000, endAt: 2000, seconds: 10, url: bili(1), courseTitle: "课程", partIndex: 0, partTotal: 0 },
				{ date: "bad", startAt: 1, endAt: 2, seconds: 1, url: bili(1) },
				{ date: "2026-12-20", startAt: 1, endAt: 2, seconds: -1, url: bili(1) },
			],
		});
		assert.equal(store.sessions.length, 1);
		assert.equal(store.sessions[0].courseKey, "bilibili:bv1xx411c7md");
		assert.equal(store.sessions[0].contentTitle, "课程");
		const now = localTime(2026, 12, 20);
		store.sessions.push({ ...store.sessions[0], date: "2024-01-01", startAt: 1, endAt: 2 });
		const pruned = learning.pruneLearningStore(store, now, 30);
		assert.equal(pruned.sessions.length, 1);
	});

	test("formatting helpers cover seconds, minutes and hours", () => {
		assert.equal(learning.formatLearningDuration(0), "0 分钟");
		assert.equal(learning.formatLearningDuration(30), "30 秒");
		assert.equal(learning.formatLearningDuration(90), "2 分钟");
		assert.equal(learning.formatLearningDuration(3600), "1 小时");
		assert.equal(learning.formatLearningDuration(5400), "1 小时 30 分钟");
	});
});
