import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

const root = new URL("../", import.meta.url);
const readJson = (name) => JSON.parse(readFileSync(new URL(name, root), "utf8"));
const readText = (name) => readFileSync(new URL(name, root), "utf8");

describe("release metadata", () => {
	test("the Obsidian plugin id and version stay in sync across release files", () => {
		const manifest = readJson("manifest.json");
		const pkg = readJson("package.json");
		const lock = readJson("package-lock.json");
		const versions = readJson("versions.json");
		assert.equal(manifest.id, "video-side-notes");
		assert.equal(manifest.version, pkg.version);
		assert.equal(lock.version, manifest.version);
		assert.equal(lock.packages[""].version, manifest.version);
		assert.equal(versions[manifest.version], manifest.minAppVersion);
	});

	test("the Obsidian plugin name follows the Community naming guidelines", () => {
		const manifest = readJson("manifest.json");
		assert.equal(manifest.name, "Video Side Notes");
		assert.match(manifest.name, /^[A-Za-z0-9 +()\-]+$/, "only Basic Latin letters, spaces and allowed punctuation");
		assert.ok(!/obsidian|plugin/i.test(manifest.name), "must not include Obsidian or Plugin");
	});

	test("the Obsidian plugin description follows the Community listing guidelines", () => {
		const manifest = readJson("manifest.json");
		assert.equal(typeof manifest.description, "string");
		assert.ok(manifest.description.length > 0 && manifest.description.length <= 250);
		assert.ok(!/obsidian|plugin/i.test(manifest.description), "must not include Obsidian or Plugin");
		assert.match(manifest.description, /[.!?。！？]$/, "must end with punctuation");
		assert.match(manifest.description, /All features are free/i);
	});

	test("all features are free and the retired license system stays removed", () => {
		const manifest = readJson("manifest.json");
		const pkg = readJson("package.json");
		assert.match(manifest.description, /All features are free/i);
		assert.match(pkg.description, /All features are free/i);
		assert.doesNotMatch(pkg.description, /\bPro\b|one-time|CNY/);
		const main = readText("src/main.ts");
		const view = readText("src/view.ts");
		assert.doesNotMatch(`${main}\n${view}`, /requirePro|isProUnlocked|VideoNotesProModal|vn-pro-badge/);
		for (const path of [
			"src/pro.ts",
			"src/pro-modal.ts",
			"src/pro-payment.ts",
			"src/pro-config.json",
			"scripts/license.mjs",
		]) {
			assert.equal(existsSync(new URL(path, root)), false, `${path} should be removed`);
		}
	});
});
