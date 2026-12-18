import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let favoritesModule;

before(async () => {
	favoritesModule = await importTs("src/favorites.ts");
});

describe("normaliseFavorites", () => {
	test("returns an empty list for old data without favorites or invalid values", () => {
		assert.deepEqual(favoritesModule.normaliseFavorites(undefined), []);
		assert.deepEqual(favoritesModule.normaliseFavorites(null), []);
		assert.deepEqual(favoritesModule.normaliseFavorites("nope"), []);
		assert.deepEqual(favoritesModule.normaliseFavorites({ url: "https://example.com" }), []);
	});

	test("drops invalid entries and duplicates after canonical URL normalisation", () => {
		const result = favoritesModule.normaliseFavorites([
			null,
			42,
			{},
			{ url: "javascript:alert(1)" },
			{ url: "not a url" },
			{
				url: "https://www.bilibili.com/video/BV1xx411c7mD?p=2&vd_source=abc&t=120",
				title: "  第一集  ",
				addedAt: 123,
			},
			{
				url: "https://m.bilibili.com/video/BV1xx411c7mD?p=2&spm_id_from=333.337",
				title: "换一个分享参数的重复项",
				addedAt: 999,
			},
		]);

		assert.equal(result.length, 1);
		assert.equal(result[0].key, "bilibili:bv1xx411c7md:2");
		assert.match(result[0].url, /^https:\/\/www\.bilibili\.com\/video\/BV1xx411c7mD\?p=2/);
		assert.equal(result[0].title, "第一集");
		assert.equal(result[0].addedAt, 123);
	});

	test("fills a missing title and a valid timestamp", () => {
		const before = Date.now();
		const result = favoritesModule.normaliseFavorites([
			{ url: "https://example.com/watch?b=2&a=1", title: "   ", addedAt: "oops" },
			{ url: "https://docs.example.org/lesson", title: "x".repeat(400), addedAt: "99" },
		]);

		assert.equal(result.length, 2);
		assert.equal(result[0].title, "example.com");
		assert.ok(result[0].addedAt >= before && result[0].addedAt <= Date.now());
		assert.equal(result[1].title.length, 300);
		assert.equal(result[1].addedAt, 99);
	});
});

describe("bookmark URI helpers", () => {
	test("round-trip a favourite URL with its full query and hash intact", () => {
		const url = "https://www.bilibili.com/video/BV1xx411c7mD?p=2&t=120#part";
		const uri = favoritesModule.favoriteBookmarkUri(url);

		assert.equal(
			uri,
			"obsidian://video-notes-open?url=" + encodeURIComponent(url),
		);
		assert.equal(favoritesModule.favoriteUrlFromBookmarkUri(uri), url);
	});

	test("returns null for ordinary URLs and other Obsidian protocol actions", () => {
		assert.equal(favoritesModule.favoriteUrlFromBookmarkUri("https://example.com/watch?v=1"), null);
		assert.equal(favoritesModule.favoriteUrlFromBookmarkUri("obsidian://open?vault=test&file=note"), null);
		assert.equal(favoritesModule.favoriteUrlFromBookmarkUri("obsidian://video-notes-open?other=1"), null);
		assert.equal(
			favoritesModule.favoriteUrlFromBookmarkUri("obsidian://video-notes-open?url=javascript%3Aalert(1)"),
			null,
		);
		assert.equal(favoritesModule.favoriteUrlFromBookmarkUri(null), null);
	});
});
