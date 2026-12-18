import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let tools;

before(async () => {
	tools = await importTs("src/note-tools.ts");
});

describe("chat note tool definitions", () => {
	test("getChatToolDefinitions is empty when note tools are disabled", () => {
		assert.deepEqual(tools.getChatToolDefinitions(false), []);
	});

	test("enabled tools expose stable names, schemas and required fields", () => {
		const definitions = tools.getChatToolDefinitions(true);
		assert.deepEqual(definitions.map((d) => d.function.name), [...tools.NOTE_TOOL_NAMES, "remember"]);
		for (const definition of definitions) {
			assert.equal(definition.type, "function");
			assert.equal(definition.function.parameters.type, "object");
			assert.ok(definition.function.description.length > 10);
		}
		const byName = Object.fromEntries(definitions.map((d) => [d.function.name, d.function]));
		assert.deepEqual(byName.search_notes.parameters.required, ["query"]);
		assert.deepEqual(byName.create_note.parameters.required, ["path", "content"]);
		assert.deepEqual(byName.replace_in_note.parameters.required, ["find", "replace"]);
		assert.deepEqual(byName.append_to_note.parameters.required, ["content"]);
		assert.deepEqual(byName.read_note.parameters.required, undefined);
	});

	test("parseToolArguments handles empty, object, malformed and non-object JSON", () => {
		assert.deepEqual(tools.parseToolArguments("  "), { ok: true, value: {} });
		assert.deepEqual(tools.parseToolArguments('{"path":"a.md"}'), { ok: true, value: { path: "a.md" } });
		assert.equal(tools.parseToolArguments("{broken").ok, false);
		assert.match(tools.parseToolArguments("{broken").error, /不是有效 JSON/);
		assert.equal(tools.parseToolArguments("[1,2]").ok, false);
		assert.match(tools.parseToolArguments("[1,2]").error, /JSON 对象/);
	});
});

describe("note path safety", () => {
	test("normaliseNotePathInput accepts vault paths and adds .md", () => {
		assert.equal(tools.normaliseNotePathInput("课程/极限"), "课程/极限.md");
		assert.equal(tools.normaliseNotePathInput("./课程//复习.md"), "课程/复习.md");
		assert.equal(tools.normaliseNotePathInput("notes\\sub\\a.MD"), "notes/sub/a.MD");
		assert.equal(tools.normaliseNotePathInput("  单篇  "), "单篇.md");
	});

	test("normaliseNotePathInput rejects traversal, absolute paths and empty input", () => {
		for (const input of ["", "   ", "../秘密", "a/../../b", "a/./b", "a//../b", "/etc/passwd", "C:\\Windows\\note", null, 8]) {
			assert.equal(tools.normaliseNotePathInput(input), null, String(input));
		}
		assert.equal(tools.normaliseNotePathInput("a".repeat(299) + ".md"), null);
	});
});

describe("note text helpers", () => {
	test("appendNoteText adds exactly one blank line and ignores empty additions", () => {
		assert.equal(tools.appendNoteText("", "新内容"), "新内容");
		assert.equal(tools.appendNoteText("旧内容", "新内容"), "旧内容\n\n新内容");
		assert.equal(tools.appendNoteText("旧内容\n", "新内容"), "旧内容\n\n新内容");
		assert.equal(tools.appendNoteText("旧内容\n\n", "新内容\n\n"), "旧内容\n\n新内容");
		assert.equal(tools.appendNoteText("旧内容", "   "), "旧内容");
	});

	test("replaceNoteText replaces one exact unique occurrence", () => {
		const result = tools.replaceNoteText("甲：极限\n乙：极限", "甲：极限", "甲：极限（已改）");
		assert.deepEqual(result, { ok: true, text: "甲：极限（已改）\n乙：极限", replaced: 1 });
	});

	test("replaceNoteText refuses ambiguous or missing text and honours all", () => {
		const duplicate = tools.replaceNoteText("极限\n极限", "极限", "导数");
		assert.equal(duplicate.ok, false);
		assert.equal(duplicate.replaced, 0);
		assert.equal(duplicate.text, "极限\n极限");
		assert.match(duplicate.error, /2 次/);
		const all = tools.replaceNoteText("极限\n极限", "极限", "导数", true);
		assert.deepEqual(all, { ok: true, text: "导数\n导数", replaced: 2 });
		const missing = tools.replaceNoteText("没有目标", "极限", "导数");
		assert.equal(missing.ok, false);
		assert.match(missing.error, /没有.*找到/);
		assert.equal(tools.replaceNoteText("abc", "", "x").ok, false);
	});

	test("replaceNoteText treats replacement dollar signs literally and allows deletion", () => {
		const literal = tools.replaceNoteText("价格 X", "X", "$& $1");
		assert.equal(literal.text, "价格 $& $1");
		const deletion = tools.replaceNoteText("A B C", " B", "");
		assert.equal(deletion.ok, true);
		assert.equal(deletion.text, "A C");
	});
});
