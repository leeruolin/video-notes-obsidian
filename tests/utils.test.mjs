import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let utils;
let types;

before(async () => {
	utils = await importTs("src/utils.ts");
	types = await importTs("src/types.ts");
});

describe("normalizeInputUrl", () => {
	test("accepts full URLs, scheme-less URLs and share text", () => {
		assert.equal(
			utils.normalizeInputUrl("https://www.bilibili.com/video/BV1xx411c7mD"),
			"https://www.bilibili.com/video/BV1xx411c7mD",
		);
		assert.equal(
			utils.normalizeInputUrl("www.bilibili.com/video/BV1xx411c7mD?p=2"),
			"https://www.bilibili.com/video/BV1xx411c7mD?p=2",
		);
		assert.equal(
			utils.normalizeInputUrl("【标题】 https://b23.tv/abc123 快看"),
			"https://b23.tv/abc123",
		);
		assert.equal(utils.normalizeInputUrl("localhost:3000/video"), "https://localhost:3000/video");
		assert.equal(utils.normalizeInputUrl("  https://example.com/watch?v=1。 "), "https://example.com/watch?v=1");
	});

	test("rejects unsafe or malformed input", () => {
		assert.equal(utils.normalizeInputUrl(""), null);
		assert.equal(utils.normalizeInputUrl("javascript:alert(1)"), null);
		assert.equal(utils.normalizeInputUrl("file:///etc/passwd"), null);
		assert.equal(utils.normalizeInputUrl("not a url"), null);
		assert.equal(utils.normalizeInputUrl("https://"), null);
	});
});

describe("formatTime", () => {
	test("formats minutes, hours and invalid values", () => {
		assert.equal(utils.formatTime(0), "00:00");
		assert.equal(utils.formatTime(65), "01:05");
		assert.equal(utils.formatTime(65.99), "01:05");
		assert.equal(utils.formatTime(3661), "1:01:01");
		assert.equal(utils.formatTime(65, true), "0:01:05");
		assert.equal(utils.formatTime(-3), "00:00");
		assert.equal(utils.formatTime(Number.NaN), "00:00");
	});
});

describe("canonicalHistoryKey", () => {
	test("groups YouTube variants and drops tracking/timestamp params", () => {
		const a = utils.canonicalHistoryKey("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=xyz");
		const b = utils.canonicalHistoryKey("https://youtu.be/dQw4w9WgXcQ?feature=share");
		assert.equal(a, "youtube:dQw4w9WgXcQ");
		assert.equal(a, b);
	});

	test("keeps Bilibili pages distinct while removing share tracking", () => {
		const a = utils.canonicalHistoryKey(
			"https://www.bilibili.com/video/BV1xx411c7mD?p=2&spm_id_from=333.337&vd_source=abc",
		);
		assert.equal(a, "bilibili:bv1xx411c7md:2");
		assert.equal(utils.canonicalHistoryKey("https://m.bilibili.com/video/BV1xx411c7mD?p=2"), a);
		assert.equal(
			utils.canonicalHistoryKey("https://www.bilibili.com/video/BV1xx411c7mD"),
			"bilibili:bv1xx411c7md:1",
		);
	});

	test("sorts query params and removes hash from generic URLs", () => {
		const a = utils.canonicalHistoryKey("https://example.com/watch?b=2&a=1&t=30#comments");
		const b = utils.canonicalHistoryKey("https://www.example.com/watch/?a=1&b=2&si=oops");
		assert.equal(a, "example.com/watch?a=1&b=2");
		assert.equal(a, b);
	});

	test("returns trimmed input when not a URL", () => {
		assert.equal(utils.canonicalHistoryKey("  not a url "), "not a url");
	});
});

describe("buildTimestampUrl", () => {
	test("YouTube watch, short and embed links", () => {
		assert.equal(
			utils.buildTimestampUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s", 125),
			"https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=125s",
		);
		assert.equal(
			utils.buildTimestampUrl("https://youtu.be/dQw4w9WgXcQ", 125),
			"https://youtu.be/dQw4w9WgXcQ?t=125s",
		);
		assert.equal(
			utils.buildTimestampUrl("https://www.youtube.com/embed/dQw4w9WgXcQ", 125),
			"https://www.youtube.com/embed/dQw4w9WgXcQ?start=125",
		);
	});

	test("Bilibili adds t and generic pages only update an existing t", () => {
		assert.equal(
			utils.buildTimestampUrl("https://www.bilibili.com/video/BV1xx411c7mD?p=2", 125),
			"https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=125",
		);
		assert.equal(
			utils.buildTimestampUrl("https://example.com/watch?t=3&id=7", 88),
			"https://example.com/watch?t=88&id=7",
		);
		assert.equal(
			utils.buildTimestampUrl("https://example.com/watch?id=7", 88),
			"https://example.com/watch?id=7",
		);
	});

	test("Vimeo uses a media fragment and negative seconds are clamped", () => {
		assert.equal(
			utils.buildTimestampUrl("https://vimeo.com/12345", 42),
			"https://vimeo.com/12345#t=42s",
		);
		assert.equal(
			utils.buildTimestampUrl("https://example.com/watch?t=99", -8),
			"https://example.com/watch?t=0",
		);
	});
});

describe("formatCitation", () => {
	const bili = "https://www.bilibili.com/video/BV1xx411c7mD";

	test("link mode produces a clickable timestamp URL", () => {
		assert.equal(
			utils.formatCitation({ url: bili, seconds: 125, duration: 600 }, { citationMode: "link", customTemplate: "" }),
			`[02:05](${bili}?t=125)`,
		);
	});

	test("plain mode and long videos", () => {
		assert.equal(
			utils.formatCitation(
				{ url: bili, seconds: 125, duration: 3721 },
				{ citationMode: "plain", customTemplate: "" },
			),
			"0:02:05",
		);
	});

	test("custom template supports all placeholders and leaves unknown ones", () => {
		const result = utils.formatCitation(
			{ url: bili, seconds: 125, duration: 100, title: " 示例视频 " },
			{ citationMode: "custom", customTemplate: "{time} @ {seconds}s — {title} {url} {unknown}" },
		);
		assert.equal(result, `02:05 @ 125s — 示例视频 ${bili}?t=125 {unknown}`);
	});

	test("custom template falls back to the default when blank", () => {
		assert.equal(
			utils.formatCitation({ url: bili, seconds: 5 }, { citationMode: "custom", customTemplate: "   " }),
			`[00:05](${bili}?t=5)`,
		);
	});
});

describe("getTimestampFromUrl", () => {
	test("reads the time formats produced by buildTimestampUrl", () => {
		assert.equal(
			utils.getTimestampFromUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=125s"),
			125,
		);
		assert.equal(utils.getTimestampFromUrl("https://youtu.be/dQw4w9WgXcQ?t=42s"), 42);
		assert.equal(utils.getTimestampFromUrl("https://www.youtube.com/embed/dQw4w9WgXcQ?start=42"), 42);
		assert.equal(utils.getTimestampFromUrl("https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=125"), 125);
		assert.equal(utils.getTimestampFromUrl("https://vimeo.com/12345#t=42s"), 42);
		assert.equal(utils.getTimestampFromUrl("https://example.com/watch?id=7&t=88.5"), 88.5);
		assert.equal(utils.getTimestampFromUrl("https://example.com/watch?t=0"), 0);
	});

	test("ignores links without a valid explicit timestamp", () => {
		assert.equal(utils.getTimestampFromUrl("https://www.bilibili.com/video/BV1xx411c7mD"), null);
		assert.equal(utils.getTimestampFromUrl("https://example.com/watch?t=soon"), null);
		assert.equal(utils.getTimestampFromUrl("https://example.com/watch?t=-5"), null);
		assert.equal(utils.getTimestampFromUrl("javascript:alert(1)//?t=2"), null);
		assert.equal(utils.getTimestampFromUrl("not a url"), null);
	});
});

describe("misc helpers", () => {
	test("wrapSelectionAsTimestampLink escapes brackets and flattens newlines", () => {
		assert.equal(
			utils.wrapSelectionAsTimestampLink("  hello [world]\nsecond line ", "https://example.com/v", 42),
			"[hello \\[world\\] second line](https://example.com/v)",
		);
		assert.equal(utils.wrapSelectionAsTimestampLink("   \n", "https://example.com/v", 1), "");
	});

	test("siteLabel", () => {
		assert.equal(utils.siteLabel("https://www.bilibili.com/video/x"), "哔哩哔哩");
		assert.equal(utils.siteLabel("https://youtu.be/x"), "YouTube");
		assert.equal(utils.siteLabel("https://vimeo.com/1"), "Vimeo");
		assert.equal(utils.siteLabel("https://www.example.com/x"), "example.com");
		assert.equal(utils.siteLabel("nonsense"), "网页视频");
	});

	test("truncateText and clampNumber", () => {
		assert.equal(utils.truncateText("  a   b  "), "a b");
		assert.equal(utils.truncateText("abcdefghij", 5), "abcd…");
		assert.equal(utils.clampNumber(10, 0, 1), 1);
		assert.equal(utils.clampNumber(Number.NaN, 0, 1), 0);
	});
});

describe("screenshot and sidebar settings", () => {
	test("normaliseSettings supplies backward-compatible defaults", () => {
		assert.deepEqual(types.normaliseSettings(undefined), types.DEFAULT_SETTINGS);
		assert.equal(types.DEFAULT_SETTINGS.videoSide, "right");
		assert.equal(types.DEFAULT_SETTINGS.screenshotFolder, "视频截图");
		assert.equal(types.DEFAULT_SETTINGS.screenshotTimestamp, true);
		assert.equal(types.DEFAULT_SETTINGS.agentProvider, "openai");
	});

	test("normaliseSettings accepts new fields and rejects invalid values", () => {
		const custom = types.normaliseSettings({
			videoSide: "left",
			screenshotFolder: "课程/截图",
			screenshotTimestamp: false,
			seekStep: 30,
			zoom: 8,
			playbackRate: 0.2,
			agentProvider: "deepseek",
		});
		assert.equal(custom.videoSide, "left");
		assert.equal(custom.screenshotFolder, "课程/截图");
		assert.equal(custom.screenshotTimestamp, false);
		assert.equal(custom.seekStep, 30);
		assert.equal(custom.zoom, 2);
		assert.equal(custom.playbackRate, 1);
		assert.equal(custom.agentProvider, "deepseek");

		const invalid = types.normaliseSettings({
			videoSide: "middle",
			screenshotFolder: "../逃逸",
			agentProvider: "not-a-provider",
		});
		assert.equal(invalid.videoSide, "right");
		assert.equal(invalid.screenshotFolder, "视频截图");
		assert.equal(invalid.screenshotTimestamp, true);
		assert.equal(invalid.agentProvider, "openai");
	});

	test("normaliseScreenshotFolder accepts nested paths and rejects traversal", () => {
		assert.equal(utils.normaliseScreenshotFolder(undefined), "视频截图");
		assert.equal(utils.normaliseScreenshotFolder("   "), "视频截图");
		assert.equal(utils.normaliseScreenshotFolder("课程\\截图"), "课程/截图");
		assert.equal(utils.normaliseScreenshotFolder(" /课程 // 截图/ "), "课程/截图");
		assert.equal(utils.normaliseScreenshotFolder("../outside"), "视频截图");
		assert.equal(utils.normaliseScreenshotFolder("课程/../其它"), "视频截图");
		assert.equal(utils.normaliseScreenshotFolder("/"), "视频截图");
		assert.equal(utils.normaliseScreenshotFolder("课程/截图... "), "课程/截图");
		assert.equal(utils.normaliseScreenshotFolder("课程/截图:2*?"), "课程/截图-2--");
	});

	test("screenshotFileName is deterministic, collision-friendly and clamped", () => {
		assert.equal(
			utils.screenshotFileName(new Date("2026-12-17T04:05:06.789Z"), 125.9),
			"video-screenshot-2026-12-17-04-05-06-789-02m05s.png",
		);
		assert.equal(
			utils.screenshotFileName(new Date("2026-12-17T04:05:06.789Z"), -5),
			"video-screenshot-2026-12-17-04-05-06-789-00m00s.png",
		);
		assert.equal(
			utils.screenshotFileName(new Date("2026-12-17T04:05:06.789Z"), Number.NaN),
			"video-screenshot-2026-12-17-04-05-06-789-00m00s.png",
		);
		assert.ok(utils.screenshotFileName(new Date("invalid"), 1).startsWith("video-screenshot-1970-01-01"));
	});
});
