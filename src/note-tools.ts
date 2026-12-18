/**
 * Tool schemas and pure text helpers for letting the AI chat read or change
 * notes. Network / vault side effects live in main.ts; these pieces are
 * dependency-free and unit tested.
 */

import type { ChatActionLog } from "./chat";

export interface ChatToolDefinition {
	type: "function";
	function: {
		name: string;
		description: string;
		parameters: {
			type: "object";
			properties: Record<string, unknown>;
			required?: string[];
		};
	};
}

export interface ParsedToolArguments {
	ok: boolean;
	value: Record<string, unknown>;
	error?: string;
}

export interface ChatToolExecution {
	/** JSON text returned to the model as the tool result. */
	result: string;
	action: ChatActionLog;
}

export const NOTE_TOOL_NAMES = [
	"read_note",
	"search_notes",
	"append_to_note",
	"replace_in_note",
	"create_note",
] as const;

export function getChatToolDefinitions(noteToolsEnabled: boolean): ChatToolDefinition[] {
	if (!noteToolsEnabled) return [];
	return [
		{
			type: "function",
			function: {
				name: "read_note",
				description:
					"读取一篇 Markdown 笔记的正文。省略 path 时读取当前正在编辑的笔记，并返回当前选中的文字。回答关于当前笔记的问题或修改笔记之前，先用它取得真实的原文。",
				parameters: {
					type: "object",
					properties: {
						path: {
							type: "string",
							description: "可选的笔记路径（相对 Obsidian 库，例如 课程/极限.md）。省略则读取当前正在编辑的笔记。",
						},
					},
				},
			},
		},
		{
			type: "function",
			function: {
				name: "search_notes",
				description: "按关键词搜索库里的 Markdown 笔记，返回最相关的笔记路径、标题和短摘录。",
				parameters: {
					type: "object",
					properties: {
						query: { type: "string", description: "要搜索的关键词或短语。" },
						limit: { type: "integer", description: "最多返回多少条，1～20，默认 8。" },
					},
					required: ["query"],
				},
			},
		},
		{
			type: "function",
			function: {
				name: "append_to_note",
				description:
					"在一篇 Markdown 笔记的末尾追加内容。省略 path 时追加到当前正在编辑的笔记。只追加，不覆盖已有内容。用户要求补充/添加笔记时使用。",
				parameters: {
					type: "object",
					properties: {
						content: { type: "string", description: "要追加的 Markdown 内容。" },
						path: { type: "string", description: "可选的目标笔记路径；省略则使用当前笔记。" },
					},
					required: ["content"],
				},
			},
		},
		{
			type: "function",
			function: {
				name: "replace_in_note",
				description:
					"按精确文本原地替换笔记中的内容。默认要求 find 只出现一次，以免改错位置；只有明确想替换全部匹配时才把 all 设为 true。修改前先用 read_note 取得原文。",
				parameters: {
					type: "object",
					properties: {
						find: { type: "string", description: "要查找的原始文字，必须和笔记里的文字完全一致。" },
						replace: { type: "string", description: "替换成的新文字（可为空字符串，表示删除该片段）。" },
						path: { type: "string", description: "可选的目标笔记路径；省略则使用当前笔记。" },
						all: { type: "boolean", description: "是否替换全部匹配，默认 false（仅匹配唯一的一处）。" },
					},
					required: ["find", "replace"],
				},
			},
		},
		{
			type: "function",
			function: {
				name: "create_note",
				description: "在库中新建一篇 Markdown 笔记。不会覆盖已有笔记；路径无效或已存在时返回错误。",
				parameters: {
					type: "object",
					properties: {
						path: {
							type: "string",
							description: "新笔记相对库的路径，以 .md 结尾，例如 课程/极限复习.md。不能是绝对路径或包含 ..。",
						},
						content: { type: "string", description: "新笔记的 Markdown 正文。" },
					},
					required: ["path", "content"],
				},
			},
		},
		{
			type: "function",
			function: {
				name: "remember",
				description:
					"把一条用户明确要求记住、或值得长期保留的稳定事实/偏好加入跨对话的长期记忆。不要保存密码、密钥、证件号等敏感信息。",
				parameters: {
					type: "object",
					properties: {
						fact: { type: "string", description: "一句简洁的长期记忆，例如：用户正在准备考研数学，偏好先给结论。" },
					},
					required: ["fact"],
				},
			},
		},
	];
}

export function parseToolArguments(raw: string): ParsedToolArguments {
	const text = String(raw ?? "").trim();
	if (!text) return { ok: true, value: {} };
	try {
		const parsed: unknown = JSON.parse(text);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return { ok: false, value: {}, error: "工具参数必须是一个 JSON 对象。" };
		}
		return { ok: true, value: parsed as Record<string, unknown> };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { ok: false, value: {}, error: `工具参数不是有效 JSON：${message}` };
	}
}

/**
 * Turn a note path supplied by the model into a safe vault-relative path.
 * Returns null for empty, absolute, or parent-escaping paths.
 */
export function normaliseNotePathInput(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const input = value.trim();
	if (!input || /^[a-zA-Z]:[\\/]/.test(input) || /^[\\/]/.test(input)) return null;
	let path = input.replace(/\\/g, "/").replace(/^\.\/+/, "");
	path = path.replace(/\/+$/g, "").replace(/\/{2,}/g, "/");
	if (!path) return null;
	if (path.split("/").some((part) => part === ".." || part === "." || part === "")) return null;
	if (!path.toLowerCase().endsWith(".md")) path += ".md";
	if (path.length > 300) return null;
	return path;
}

/** Append with a blank line between existing text and the new block. */
export function appendNoteText(current: string, addition: string): string {
	const base = String(current ?? "");
	const add = String(addition ?? "").replace(/\s+$/g, "");
	if (!add) return base;
	if (!base.trim()) return add;
	const separator = base.endsWith("\n\n") ? "" : base.endsWith("\n") ? "\n" : "\n\n";
	return `${base}${separator}${add}`;
}

export interface ReplaceNoteResult {
	ok: boolean;
	text: string;
	replaced: number;
	error?: string;
}

/**
 * Exact, predictable string replacement. When `all` is false the target must
 * occur exactly once so the AI cannot accidentally change several places.
 */
export function replaceNoteText(current: string, find: string, replace: string, all = false): ReplaceNoteResult {
	const source = String(current ?? "");
	const needle = String(find ?? "");
	if (!needle) return { ok: false, text: source, replaced: 0, error: "find 不能为空。" };
	const parts = source.split(needle);
	const occurrences = parts.length - 1;
	if (occurrences === 0) {
		return {
			ok: false,
			text: source,
			replaced: 0,
			error: "没有在笔记中找到完全一致的 find 文本，请先重新读取原文再试。",
		};
	}
	if (occurrences > 1 && !all) {
		return {
			ok: false,
			text: source,
			replaced: 0,
			error: `find 文本出现了 ${occurrences} 次，无法唯一确定位置。请提供更长的上下文，或把 all 设为 true。`,
		};
	}
	const replacement = String(replace ?? "");
	const text = all ? parts.join(replacement) : source.replace(needle, () => replacement);
	return { ok: true, text, replaced: all ? occurrences : 1 };
}
