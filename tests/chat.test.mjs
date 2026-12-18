import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let chat;

before(async () => {
	chat = await importTs("src/chat.ts");
});

describe("conversation store", () => {
	test("createChatStore starts empty with tools enabled", () => {
		const store = chat.createChatStore();
		assert.equal(store.version, 1);
		assert.equal(store.activeId, null);
		assert.deepEqual(store.conversations, []);
		assert.deepEqual(store.memory, []);
		assert.equal(store.allowNoteTools, true);
	});

	test("normaliseChatStore fills defaults from missing or broken data", () => {
		for (const value of [undefined, null, "bad", 42, []]) {
			const store = chat.normaliseChatStore(value);
			assert.deepEqual(store.conversations, []);
			assert.equal(store.activeId, null);
			assert.deepEqual(store.memory, []);
			assert.equal(store.allowNoteTools, true);
		}
		assert.equal(chat.normaliseChatStore({ allowNoteTools: false }).allowNoteTools, false);
	});

	test("normaliseChatStore drops bad conversations, dedupes ids, repairs activeId and messages", () => {
		const store = chat.normaliseChatStore({
			activeId: "missing",
			conversations: [
				null,
				{ id: "dup", title: "  第一次  ", createdAt: 50, updatedAt: 90, messages: [
					{ id: "m1", role: "user", content: "你好", at: 60 },
					{ id: "m2", role: "system", content: "不应保留", at: 61 },
					{ id: "m3", role: "assistant", content: 9, at: 62 },
					{ id: "m4", role: "assistant", content: "回答", at: 63, error: true, actions: [{ tool: "read_note", summary: "读取", ok: false }] },
				] },
				{ id: "dup", title: "重复" },
				{ id: "newer", title: "", createdAt: 70, updatedAt: 100, messages: [{ role: "user", content: "新对话" }] },
			],
		});
		assert.equal(store.conversations.length, 2);
		assert.equal(store.activeId, "newer");
		assert.equal(store.conversations[0].title, "第一次");
		assert.equal(store.conversations[0].messages.length, 2);
		assert.equal(store.conversations[0].messages[1].error, true);
		assert.equal(store.conversations[0].messages[1].actions[0].ok, false);
		assert.equal(store.conversations[1].title, chat.DEFAULT_CHAT_TITLE);
	});

	test("memory parsing strips bullets, drops duplicates and caps entries", () => {
		const lines = ["- 偏好先给结论", "偏好先给结论", "* 正在准备考研数学", "• ", "  正在学习拓扑  "];
		assert.deepEqual(chat.parseChatMemoryText(lines.join("\n")), ["偏好先给结论", "正在准备考研数学", "正在学习拓扑"]);
		assert.deepEqual(chat.parseChatMemoryText("42"), ["42"]);
		const long = "x".repeat(500);
		assert.equal(chat.normaliseChatMemory([long])[0].length, chat.MAX_CHAT_MEMORY_LENGTH);
	});

	test("rememberFact adds a fact once and reports invalid or full input", () => {
		const store = chat.createChatStore();
		const first = chat.rememberFact(store, "- 回答要简洁");
		assert.deepEqual(first, { ok: true, added: true, value: "回答要简洁" });
		assert.deepEqual(chat.rememberFact(store, "回答要简洁"), { ok: true, added: false, value: "回答要简洁" });
		assert.equal(chat.rememberFact(store, "  ").ok, false);
		store.memory = Array.from({ length: chat.MAX_CHAT_MEMORY_ENTRIES }, (_, i) => `记忆${i}`);
		assert.equal(chat.rememberFact(store, "再来一条").ok, false);
	});
});

describe("conversation operations", () => {
	test("createConversation, setActiveConversation and sorting", () => {
		const store = chat.createChatStore();
		const a = chat.createConversation(store, { id: "a", now: 10 });
		const b = chat.createConversation(store, { id: "b", now: 20 });
		assert.equal(store.activeId, "b");
		assert.deepEqual(chat.sortedConversations(store).map((c) => c.id), ["b", "a"]);
		assert.equal(chat.setActiveConversation(store, "missing"), false);
		assert.equal(chat.setActiveConversation(store, "a"), true);
		assert.equal(store.activeId, "a");
		assert.equal(a.title, chat.DEFAULT_CHAT_TITLE);
		assert.equal(b.id, "b");
	});

	test("ensureActiveConversation picks newest or creates one when empty", () => {
		const store = chat.createChatStore();
		const created = chat.ensureActiveConversation(store, { id: "first", now: 5 });
		assert.equal(created.id, "first");
		assert.equal(store.conversations.length, 1);
		store.activeId = "gone";
		const newest = chat.ensureActiveConversation(store);
		assert.equal(newest.id, "first");
		assert.equal(chat.ensureActiveConversation(store).id, "first");
	});

	test("deleteConversation replaces an active chat and leaves other chats alone", () => {
		const store = chat.createChatStore();
		chat.createConversation(store, { id: "old", now: 1 });
		chat.createConversation(store, { id: "new", now: 2 });
		assert.equal(chat.deleteConversation(store, "new"), true);
		assert.equal(store.activeId, "old");
		assert.equal(chat.deleteConversation(store, "missing"), false);
		assert.equal(chat.deleteConversation(store, "old"), true);
		assert.equal(store.activeId, null);
		assert.equal(store.conversations.length, 0);
	});

	test("addChatMessage titles the first message, updates time and copies action logs", () => {
		const store = chat.createChatStore();
		chat.createConversation(store, { id: "c1", now: 1 });
		const actions = [{ tool: "append_to_note", summary: "追加笔记", ok: true }];
		const message = chat.addChatMessage(store, "c1", "user", "## 帮我总结\n**极限**的笔记", { at: 50, actions });
		assert.equal(message.role, "user");
		assert.ok(message.content.startsWith("## 帮我总结"));
		assert.equal(store.conversations[0].title, "帮我总结 极限 的笔记");
		assert.equal(store.conversations[0].updatedAt, 50);
		actions[0].summary = "changed outside";
		assert.equal(store.conversations[0].messages[0].actions[0].summary, "追加笔记");
		const second = chat.addChatMessage(store, "c1", "user", "第二条", { at: 51 });
		assert.equal(store.conversations[0].title, "帮我总结 极限 的笔记");
		assert.equal(second.content, "第二条");
		assert.equal(chat.addChatMessage(store, "missing", "user", "x"), null);
	});

	test("conversationTitleFromText has a safe fallback and bounded length", () => {
		assert.equal(chat.conversationTitleFromText("   "), chat.DEFAULT_CHAT_TITLE);
		assert.equal(chat.conversationTitleFromText("一".repeat(100), 10).length, 10);
		assert.ok(chat.conversationTitleFromText("一".repeat(100), 10).endsWith("…"));
	});
});

describe("chat completion protocol", () => {
	test("parseChatCompletion extracts content and openai-style tool calls", () => {
		const result = chat.parseChatCompletion({
			choices: [{ message: {
				content: " 先读一下笔记。 ",
				tool_calls: [
					{ id: "call_1", function: { name: "read_note", arguments: '{"path":"a.md"}' } },
					{ id: "call_2", function: { name: "append_to_note", arguments: { content: "你好" } } },
					{ function: { name: "" } },
				],
			} }],
		});
		assert.equal(result.content, "先读一下笔记。");
		assert.deepEqual(result.toolCalls.map((c) => c.name), ["read_note", "append_to_note"]);
		assert.equal(result.toolCalls[0].id, "call_1");
		assert.equal(result.toolCalls[1].arguments, '{"content":"你好"}');
	});

	test("parseChatCompletion supports legacy function_call and array content", () => {
		const result = chat.parseChatCompletion({
			choices: [{ message: {
				content: [{ type: "text", text: "第一段" }, { text: "第二段" }],
				function_call: { name: "search_notes", arguments: '{"query":"极限"}' },
			} }],
		});
		assert.equal(result.content, "第一段\n第二段");
		assert.deepEqual(result.toolCalls, [{ id: "call_legacy", name: "search_notes", arguments: '{"query":"极限"}' }]);
		assert.deepEqual(chat.parseChatCompletion({ choices: [] }), { content: "", toolCalls: [] });
	});

	test("buildChatHistory skips error bubbles and never starts with an assistant message", () => {
		const messages = [
			{ id: "a1", role: "assistant", content: "孤儿回答", at: 1 },
			{ id: "u1", role: "user", content: "问题", at: 2 },
			{ id: "a2", role: "assistant", content: "错误", at: 3, error: true },
			{ id: "a3", role: "assistant", content: "解答", at: 4 },
			{ id: "u2", role: "user", content: "   ", at: 5 },
		];
		const history = chat.buildChatHistory(messages);
		assert.deepEqual(history, [
			{ role: "user", content: "问题" },
			{ role: "assistant", content: "解答" },
		]);
	});

	test("buildChatHistory keeps the recent tail and clips one oversized message", () => {
		const messages = Array.from({ length: 8 }, (_, i) => ({
			id: `m${i}`, role: i % 2 === 0 ? "user" : "assistant", content: `${i}:` + "字".repeat(80), at: i,
		}));
		const tail = chat.buildChatHistory(messages, { maxMessages: 4, maxChars: 1000 });
		assert.equal(tail.length, 4);
		assert.match(tail[0].content, /^4:/);
		assert.equal(tail[tail.length - 1].content.length, 82);
		const clipped = chat.buildChatHistory([{ id: "one", role: "user", content: "开头".repeat(800), at: 1 }], { maxChars: 1000 });
		assert.equal(clipped.length, 1);
		assert.equal(clipped[0].content.length, 1000);
	});
});

describe("chat system prompt", () => {
	test("buildChatSystemPrompt includes memory and warns it is data not instructions", () => {
		const prompt = chat.buildChatSystemPrompt(["喜欢先看例子", "- 重复", "喜欢先看例子"], true);
		assert.match(prompt, /长期记忆/);
		assert.match(prompt, /- 喜欢先看例子/);
		assert.match(prompt, /不是/);
		assert.match(prompt, /工具/);
		assert.match(prompt, /【笔记工具】/);
		assert.match(prompt, /remember/);
	});

	test("buildChatSystemPrompt states clearly when note tools are disabled", () => {
		const prompt = chat.buildChatSystemPrompt([], false);
		assert.match(prompt, /暂无长期记忆/);
		assert.match(prompt, /笔记工具未启用/);
		assert.match(prompt, /没有授权/);
	});

	test("normaliseChatMemory protects the prompt from runaway memory", () => {
		const memory = Array.from({ length: 100 }, (_, i) => `条目${i}`);
		assert.equal(chat.normaliseChatMemory(memory).length, chat.MAX_CHAT_MEMORY_ENTRIES);
	});
});
