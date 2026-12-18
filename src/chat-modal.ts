import { App, Component, MarkdownRenderer, Modal, Notice, setIcon } from "obsidian";
import type VideoNotesPlugin from "./main";
import {
	addChatMessage,
	buildChatHistory,
	buildChatSystemPrompt,
	createConversation,
	deleteConversation,
	ensureActiveConversation,
	findConversation,
	parseChatMemoryText,
	setActiveConversation,
	sortedConversations,
	type ApiChatMessage,
	type ChatActionLog,
	type ChatMessage,
	type ChatStore,
} from "./chat";
import {
	getChatToolDefinitions,
	parseToolArguments,
	type ChatToolExecution,
} from "./note-tools";

const MAX_CHAT_TOOL_ROUNDS = 6;

function clockLabel(timestamp: number): string {
	const date = new Date(timestamp);
	if (Number.isNaN(date.getTime())) return "";
	const now = new Date();
	const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
	if (date.toDateString() === now.toDateString()) return time;
	return `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${time}`;
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string") return error;
	try {
		return JSON.stringify(error);
	} catch {
		return String(error);
	}
}

/**
 * Persistent multi-conversation chat. The modal owns only view state; every
 * message, conversation and memory is persisted by the plugin in data.json.
 */
export class VideoNotesChatModal extends Modal {
	private readonly store: ChatStore;
	private busy = false;
	private closed = false;
	private confirmDeleteId: string | null = null;
	private memoryDraft = "";
	private memoryDirty = false;
	private draft = "";
	private activityText = "";

	private renderComponent: Component | null = null;
	private messagesEl: HTMLDivElement | null = null;
	private conversationListEl: HTMLDivElement | null = null;
	private inputEl: HTMLTextAreaElement | null = null;
	private sendButtonEl: HTMLButtonElement | null = null;
	private memoryInputEl: HTMLTextAreaElement | null = null;
	private memorySummaryEl: HTMLSpanElement | null = null;
	private memoryButtonEl: HTMLButtonElement | null = null;
	private memoryStateEl: HTMLSpanElement | null = null;
	private thinkingTextEl: HTMLSpanElement | null = null;

	constructor(app: App, private readonly plugin: VideoNotesPlugin) {
		super(app);
		this.store = plugin.data.chat;
	}

	async onOpen(): Promise<void> {
		this.modalEl.addClass("vn-chat-modal");
		this.contentEl.addClass("vn-chat-root");
		const before = this.store.conversations.length;
		ensureActiveConversation(this.store);
		if (this.store.conversations.length !== before) await this.saveChat();
		this.memoryDraft = this.store.memory.join("\n");
		this.memoryDirty = false;
		this.render();
		window.setTimeout(() => this.focusInput(), 40);
	}

	onClose(): void {
		this.closed = true;
		if (this.memoryDirty) void this.saveMemoryDraft(false);
		this.disposeRenderComponent();
		this.contentEl.empty();
		this.plugin.chatModalClosed(this);
	}

	/** Called by the plugin when the chat command is used while this modal is open. */
	focusInput(): void {
		if (this.inputEl) {
			this.inputEl.focus();
			const end = this.inputEl.value.length;
			this.inputEl.setSelectionRange(end, end);
		}
	}

	private async saveChat(): Promise<boolean> {
		try {
			await this.plugin.saveSettings();
			return true;
		} catch (error) {
			new Notice(`保存 AI 对话失败：${errorMessage(error)}`, 8000);
			return false;
		}
	}

	private disposeRenderComponent(): void {
		this.renderComponent?.unload();
		this.renderComponent = null;
	}

	private render(): void {
		if (this.closed) return;
		this.disposeRenderComponent();
		this.renderComponent = new Component();
		this.renderComponent.load();
		this.contentEl.empty();

		const shell = this.contentEl.createDiv({ cls: "vn-chat-shell" });
		this.renderSidebar(shell);
		this.renderMain(shell);
	}

	private renderSidebar(shell: HTMLElement): void {
		const sidebar = shell.createEl("aside", { cls: "vn-chat-sidebar" });
		const brand = sidebar.createDiv({ cls: "vn-chat-brand" });
		const brandIcon = brand.createSpan({ cls: "vn-chat-brand-icon" });
		setIcon(brandIcon, "sparkles");
		const brandCopy = brand.createDiv({ cls: "vn-chat-brand-copy" });
		brandCopy.createDiv({ cls: "vn-chat-brand-title", text: "AI 对话" });
		brandCopy.createDiv({ cls: "vn-chat-brand-subtitle", text: "边聊边学，也让 AI 帮你整理笔记" });

		const newButton = sidebar.createEl("button", { cls: "vn-chat-new", attr: { type: "button" } });
		const newIcon = newButton.createSpan({ cls: "vn-chat-new-icon" });
		setIcon(newIcon, "plus");
		newButton.createSpan({ text: "新对话" });
		newButton.disabled = this.busy;
		newButton.addEventListener("click", () => void this.handleNewConversation());

		const listHeader = sidebar.createDiv({ cls: "vn-chat-list-header" });
		listHeader.createSpan({ text: "对话记录" });
		listHeader.createSpan({ cls: "vn-chat-count", text: String(this.store.conversations.length) });
		this.conversationListEl = sidebar.createDiv({ cls: "vn-chat-conversation-list" });
		this.renderConversationList();

		const memory = sidebar.createEl("details", { cls: "vn-chat-memory" });
		memory.open = this.store.memory.length > 0 || this.memoryDirty;
		const summary = memory.createEl("summary", { cls: "vn-chat-memory-summary" });
		const memoryIcon = summary.createSpan({ cls: "vn-chat-memory-icon" });
		setIcon(memoryIcon, "brain");
		this.memorySummaryEl = summary.createSpan({ cls: "vn-chat-memory-heading" });
		memory.createDiv({
			cls: "vn-chat-memory-hint",
			text: "跨对话保留的偏好和事实。每行一条，之后每个新对话都会带上。",
		});
		this.memoryInputEl = memory.createEl("textarea", {
			cls: "vn-chat-memory-input",
			attr: { rows: "5", placeholder: "例如：我在准备考研数学，讲题时先给结论。", "aria-label": "长期记忆" },
		});
		this.memoryInputEl.value = this.memoryDraft;
		this.memoryInputEl.disabled = this.busy;
		this.memoryInputEl.addEventListener("input", () => {
			this.memoryDraft = this.memoryInputEl?.value ?? "";
			this.memoryDirty = this.memoryDraft !== this.store.memory.join("\n");
			this.updateMemoryControls();
		});
		const memoryButtons = memory.createDiv({ cls: "vn-chat-memory-buttons" });
		this.memoryButtonEl = memoryButtons.createEl("button", {
			cls: "vn-chat-memory-save",
			attr: { type: "button" },
			text: "保存记忆",
		});
		this.memoryButtonEl.addEventListener("click", () => void this.saveMemoryDraft(true));
		const clearButton = memoryButtons.createEl("button", {
			cls: "vn-chat-memory-clear",
			attr: { type: "button", title: "清空下面的输入框；点击“保存记忆”后才会生效。" },
			text: "清空",
		});
		clearButton.disabled = this.busy;
		clearButton.addEventListener("click", () => {
			if (this.busy) return;
			this.memoryDraft = "";
			if (this.memoryInputEl) this.memoryInputEl.value = "";
			this.memoryDirty = this.memoryDraft !== this.store.memory.join("\n");
			this.updateMemoryControls();
			this.memoryInputEl?.focus();
		});
		this.memoryStateEl = memory.createSpan({ cls: "vn-chat-memory-state" });
		this.updateMemoryControls();

		sidebar.createDiv({ cls: "vn-chat-local-note", text: "对话只保存在当前 Obsidian 库的插件数据中。" });
	}

	private renderMain(shell: HTMLElement): void {
		const main = shell.createEl("section", { cls: "vn-chat-main" });
		const conversation = findConversation(this.store, this.store.activeId);
		const header = main.createDiv({ cls: "vn-chat-header" });
		const heading = header.createDiv({ cls: "vn-chat-heading" });
		heading.createEl("h2", { cls: "vn-chat-title", text: conversation?.title ?? "AI 对话" });
		const activeNote = this.plugin.chatActiveNoteLabel();
		heading.createDiv({
			cls: "vn-chat-context",
			text: activeNote ? `当前笔记：${activeNote}` : "当前没有打开的笔记，可以搜索或新建笔记",
		});

		const toolsLabel = header.createEl("label", {
			cls: "vn-chat-tools-toggle",
			attr: {
				title: "开启后，AI 可以读取、搜索、追加、替换和新建 Markdown 笔记，也可以调用 remember 保存长期记忆。关闭后不会提供任何工具，也不会改动笔记。",
			},
		});
		const toolsCheckbox = toolsLabel.createEl("input", { attr: { type: "checkbox" } });
		toolsCheckbox.checked = this.store.allowNoteTools;
		toolsCheckbox.disabled = this.busy;
		toolsCheckbox.addEventListener("change", () => void this.handleToolsToggle(toolsCheckbox.checked));
		toolsLabel.createSpan({ text: "允许 AI 操作笔记" });

		const configError = this.plugin.chatConfigError();
		if (configError) {
			const banner = main.createDiv({ cls: "vn-chat-config-warning" });
			const warningIcon = banner.createSpan({ cls: "vn-chat-warning-icon" });
			setIcon(warningIcon, "triangle-alert");
			banner.createSpan({ text: `AI 尚未配置：${configError}` });
		}

		this.messagesEl = main.createDiv({
			cls: "vn-chat-messages",
			attr: { role: "log", "aria-live": "polite", "aria-label": "对话消息" },
		});
		this.renderMessages();
		this.renderComposer(main);
		this.sendButtonEl = main.querySelector<HTMLButtonElement>(".vn-chat-send");
		this.inputEl = main.querySelector<HTMLTextAreaElement>(".vn-chat-input");
		this.updateSendButton();
	}

	private renderConversationList(): void {
		const list = this.conversationListEl;
		if (!list) return;
		list.empty();
		const conversations = sortedConversations(this.store);
		if (conversations.length === 0) {
			list.createDiv({ cls: "vn-chat-list-empty", text: "还没有对话" });
			return;
		}
		for (const conversation of conversations) {
			const active = conversation.id === this.store.activeId;
			const item = list.createDiv({
				cls: `vn-chat-conversation${active ? " is-active" : ""}`,
				attr: { role: "button", tabindex: "0", "aria-current": active ? "true" : "false" },
			});
			item.addEventListener("click", () => void this.selectConversation(conversation.id));
			item.addEventListener("keydown", (event: KeyboardEvent) => {
				if (event.target !== item) return;
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					void this.selectConversation(conversation.id);
				}
			});

			const copy = item.createDiv({ cls: "vn-chat-conversation-copy" });
			copy.createDiv({ cls: "vn-chat-conversation-title", text: conversation.title });
			const meta = copy.createDiv({ cls: "vn-chat-conversation-meta" });
			meta.createSpan({ text: conversation.messages.length ? `${conversation.messages.length} 条消息` : "空对话" });
			meta.createSpan({ text: ` · ${clockLabel(conversation.updatedAt)}` });

			const confirming = this.confirmDeleteId === conversation.id;
			const deleteButton = item.createEl("button", {
				cls: `vn-chat-conversation-delete${confirming ? " is-confirming" : ""}`,
				attr: {
					type: "button",
					"aria-label": confirming ? "再点一次确认删除这个对话" : "删除这个对话",
					title: confirming ? "再点一次确认删除" : "删除对话",
				},
			});
			setIcon(deleteButton, confirming ? "check" : "trash-2");
			deleteButton.disabled = this.busy;
			deleteButton.addEventListener("click", (event) => {
				event.stopPropagation();
				void this.handleDeleteConversation(conversation.id);
			});
		}
	}

	private renderMessages(): void {
		const list = this.messagesEl;
		if (!list) return;
		list.empty();
		const conversation = findConversation(this.store, this.store.activeId);
		this.thinkingTextEl = null;

		if (!conversation || conversation.messages.length === 0) {
			this.renderEmptyState(list);
		} else {
			for (const message of conversation.messages) this.renderMessage(list, message);
		}
		if (this.busy) {
			const thinking = list.createDiv({ cls: "vn-chat-thinking" });
			const dots = thinking.createSpan({ cls: "vn-chat-thinking-dots", attr: { "aria-hidden": "true" } });
			for (let index = 0; index < 3; index += 1) dots.createSpan();
			this.thinkingTextEl = thinking.createSpan({
				cls: "vn-chat-thinking-text",
				text: this.activityText || "AI 正在思考…",
			});
		}
		window.setTimeout(() => {
			if (this.messagesEl) this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
		}, 20);
	}

	private renderEmptyState(container: HTMLElement): void {
		const empty = container.createDiv({ cls: "vn-chat-empty" });
		const icon = empty.createDiv({ cls: "vn-chat-empty-icon" });
		setIcon(icon, "message-square-text");
		empty.createEl("h3", { text: "想聊点什么？" });
		empty.createEl("p", {
			text: "问问题、讲概念，或者让我读、搜索、补充和修改库里的笔记。每个对话都会保存，也可以新建多个对话。",
		});
		const suggestions = [
			{ label: "总结当前笔记", prompt: "请读取我当前打开的笔记，用要点总结，并指出还可以补充的地方。" },
			{
				label: "帮我补充笔记",
				prompt: "请先读取我当前打开的笔记，然后问我要补充什么，不要直接改。",
			},
			{ label: "记住我的偏好", prompt: "请记住：我学习时喜欢先看结论，再看推导。" },
		];
		const chips = empty.createDiv({ cls: "vn-chat-suggestions" });
		for (const suggestion of suggestions) {
			const button = chips.createEl("button", {
				cls: "vn-chat-suggestion",
				attr: { type: "button", title: "填入输入框，可修改后再发送" },
				text: suggestion.label,
			});
			button.disabled = this.busy;
			button.addEventListener("click", () => this.fillComposer(suggestion.prompt));
		}
		empty.createDiv({ cls: "vn-chat-empty-hint", text: "点击建议会填入输入框，不会立刻发送。" });
	}

	private renderMessage(container: HTMLElement, message: ChatMessage): void {
		const wrapper = container.createDiv({
			cls: `vn-chat-message is-${message.role}${message.error ? " is-error" : ""}`,
		});
		const meta = wrapper.createDiv({ cls: "vn-chat-message-meta" });
		meta.createSpan({
			cls: "vn-chat-message-role",
			text: message.role === "user" ? "你" : message.error ? "请求失败" : "AI",
		});
		meta.createSpan({ cls: "vn-chat-message-time", text: clockLabel(message.at) });

		if (message.actions?.length) {
			const details = wrapper.createEl("details", { cls: "vn-chat-actions" });
			const successes = message.actions.filter((action) => action.ok).length;
			details.open = message.actions.length <= 2;
			details.createEl("summary", {
				text: `笔记操作 · ${message.actions.length} 项（${successes} 项成功）`,
			});
			const list = details.createEl("ul", { cls: "vn-chat-actions-list" });
			for (const action of message.actions) {
				const item = list.createEl("li", { cls: action.ok ? "is-ok" : "is-failed" });
				const actionIcon = item.createSpan({ cls: "vn-chat-action-icon" });
				setIcon(actionIcon, action.ok ? "check" : "x");
				item.createSpan({ cls: "vn-chat-action-text", text: action.summary });
			}
		}

		const bubble = wrapper.createDiv({ cls: "vn-chat-message-bubble" });
		if (message.role === "assistant" && !message.error) {
			bubble.addClass("markdown-rendered");
			if (this.renderComponent) {
				void MarkdownRenderer.render(this.app, message.content, bubble, "", this.renderComponent);
			} else {
				bubble.setText(message.content);
			}
		} else {
			bubble.setText(message.content);
		}
	}

	private renderComposer(main: HTMLElement): void {
		const configError = this.plugin.chatConfigError();
		const composer = main.createDiv({ cls: "vn-chat-composer" });
		const input = composer.createEl("textarea", {
			cls: "vn-chat-input",
			attr: {
				rows: "3",
				"aria-label": "给 AI 发消息",
				placeholder: configError
					? "请先在插件设置中填写 AI API 地址和文本模型"
					: "问 AI，或让它整理当前笔记… Enter 发送，Shift+Enter 换行",
			},
		});
		input.value = this.draft;
		input.disabled = this.busy;
		input.addEventListener("input", () => {
			this.draft = input.value;
			this.updateSendButton();
		});
		input.addEventListener("keydown", (event: KeyboardEvent) => {
			if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
				event.preventDefault();
				void this.handleSend();
			}
		});
		this.inputEl = input;

		const footer = composer.createDiv({ cls: "vn-chat-composer-footer" });
		footer.createSpan({
			cls: "vn-chat-composer-hint",
			text: "Enter 发送 · Shift+Enter 换行 · AI 修改笔记前要先读原文",
		});
		const sendButton = footer.createEl("button", {
			cls: "vn-chat-send mod-cta",
			attr: { type: "button", title: "发送消息" },
		});
		const sendIcon = sendButton.createSpan({ cls: "vn-chat-send-icon" });
		setIcon(sendIcon, "send");
		sendButton.createSpan({ text: "发送" });
		sendButton.addEventListener("click", () => void this.handleSend());
		this.sendButtonEl = sendButton;
		this.updateSendButton();
	}

	private updateSendButton(): void {
		if (!this.sendButtonEl) return;
		this.sendButtonEl.disabled = this.busy || !this.draft.trim() || Boolean(this.plugin.chatConfigError());
	}

	private updateMemoryControls(): void {
		const memoryCount = parseChatMemoryText(this.memoryDraft).length;
		if (this.memorySummaryEl) {
			this.memorySummaryEl.setText(`长期记忆 · ${memoryCount} 条${this.memoryDirty ? " · 未保存" : ""}`);
		}
		if (this.memoryButtonEl) this.memoryButtonEl.disabled = this.busy || !this.memoryDirty;
		if (this.memoryStateEl) {
			this.memoryStateEl.setText(this.memoryDirty ? "有未保存的更改（发送消息或关闭对话框时也会保存）" : "已保存");
			this.memoryStateEl.toggleClass("is-dirty", this.memoryDirty);
		}
	}

	private async saveMemoryDraft(showNotice: boolean): Promise<void> {
		const parsed = parseChatMemoryText(this.memoryDraft);
		const previous = this.store.memory;
		this.store.memory = parsed;
		const ok = await this.saveChat();
		if (!ok) {
			this.store.memory = previous;
			return;
		}
		this.memoryDraft = parsed.join("\n");
		this.memoryDirty = false;
		if (!this.closed) {
			if (this.memoryInputEl) this.memoryInputEl.value = this.memoryDraft;
			this.updateMemoryControls();
			if (showNotice) new Notice(`已保存 ${parsed.length} 条长期记忆。`);
		}
	}

	private fillComposer(text: string): void {
		if (this.busy) return;
		this.draft = text;
		if (this.inputEl) {
			this.inputEl.value = text;
			this.focusInput();
		}
		this.updateSendButton();
	}

	private async selectConversation(id: string): Promise<void> {
		if (this.busy || id === this.store.activeId) return;
		if (!setActiveConversation(this.store, id)) return;
		this.confirmDeleteId = null;
		this.draft = "";
		await this.saveChat();
		this.render();
		this.focusInput();
	}

	private async handleNewConversation(): Promise<void> {
		if (this.busy) return;
		const current = findConversation(this.store, this.store.activeId);
		if (current && current.messages.length === 0) {
			this.focusInput();
			return;
		}
		createConversation(this.store);
		this.confirmDeleteId = null;
		this.draft = "";
		await this.saveChat();
		this.render();
		this.focusInput();
	}

	private async handleDeleteConversation(id: string): Promise<void> {
		if (this.busy) return;
		if (this.confirmDeleteId !== id) {
			this.confirmDeleteId = id;
			this.renderConversationList();
			return;
		}
		this.confirmDeleteId = null;
		deleteConversation(this.store, id);
		ensureActiveConversation(this.store);
		this.draft = "";
		await this.saveChat();
		this.render();
		this.focusInput();
	}

	private async handleToolsToggle(checked: boolean): Promise<void> {
		this.store.allowNoteTools = checked;
		await this.saveChat();
		new Notice(checked ? "已允许 AI 使用笔记与记忆工具。" : "已关闭 AI 的笔记与记忆工具。");
	}

	private updateThinkingStatus(text: string): void {
		this.activityText = text;
		if (this.thinkingTextEl) this.thinkingTextEl.setText(text);
	}

	private async handleSend(): Promise<void> {
		if (this.busy) return;
		const text = this.draft.trim();
		if (!text) return;
		const configError = this.plugin.chatConfigError();
		if (configError) {
			new Notice(configError, 7000);
			return;
		}
		if (this.memoryDirty) await this.saveMemoryDraft(false);
		ensureActiveConversation(this.store);
		const conversation = findConversation(this.store, this.store.activeId);
		if (!conversation) return;

		this.busy = true;
		this.activityText = "AI 正在思考…";
		this.draft = "";
		addChatMessage(this.store, conversation.id, "user", text);
		await this.saveChat();
		this.render();
		try {
			await this.runChatTurn(conversation.id);
		} finally {
			this.busy = false;
			this.activityText = "";
			// A `remember` tool call can add facts to the store while a turn is
			// running. Keep the editable memory draft in sync with that write
			// so the textarea and the "长期记忆 · N 条" summary don't stay stale.
			if (!this.memoryDirty) this.memoryDraft = this.store.memory.join("\n");
			if (!this.closed) {
				this.render();
				this.focusInput();
			}
		}
	}

	private async runChatTurn(conversationId: string): Promise<void> {
		const conversation = findConversation(this.store, conversationId);
		if (!conversation) return;
		const tools = getChatToolDefinitions(this.store.allowNoteTools);
		const messages: ApiChatMessage[] = [
			{ role: "system", content: buildChatSystemPrompt(this.store.memory, this.store.allowNoteTools) },
			...buildChatHistory(conversation.messages),
		];
		const actions: ChatActionLog[] = [];
		let finalContent = "";
		let lastContent = "";

		try {
			for (let round = 0; round < MAX_CHAT_TOOL_ROUNDS; round += 1) {
				this.updateThinkingStatus(round === 0 ? "AI 正在思考…" : "AI 正在查看工具结果…");
				const result = await this.plugin.requestChatCompletion(messages, tools);
				if (result.content) lastContent = result.content;

				if (result.toolCalls.length === 0) {
					finalContent = result.content.trim();
					break;
				}
				if (!this.store.allowNoteTools) {
					finalContent =
						result.content.trim() ||
						"笔记工具已关闭，无法执行这次工具调用。需要的话，请勾选对话框顶部的「允许 AI 操作笔记」。";
					break;
				}

				messages.push({
					role: "assistant",
					content: result.content || null,
					tool_calls: result.toolCalls.map((call) => ({
						id: call.id,
						type: "function" as const,
						function: { name: call.name, arguments: call.arguments },
					})),
				});

				for (const call of result.toolCalls) {
					this.updateThinkingStatus(`AI 正在调用工具：${call.name}…`);
					const parsed = parseToolArguments(call.arguments);
					let execution: ChatToolExecution;
					if (!parsed.ok) {
						execution = {
							result: JSON.stringify({ ok: false, error: parsed.error ?? "工具参数无效。" }),
							action: {
								tool: call.name,
								summary: `${call.name} 参数无效：${parsed.error ?? "无法解析"}`,
								ok: false,
							},
						};
					} else {
						execution = await this.plugin.executeChatTool(call.name, parsed.value);
					}
					messages.push({ role: "tool", tool_call_id: call.id, content: execution.result });
					actions.push(execution.action);
				}
			}

			if (!finalContent) {
				finalContent =
					lastContent.trim() ||
					"AI 连续执行了多轮工具调用，仍没有给出最终回答。你可以回复「继续」，或把问题拆小一点再试。";
			}
			addChatMessage(this.store, conversationId, "assistant", finalContent, { actions });
			await this.saveChat();
		} catch (error) {
			addChatMessage(this.store, conversationId, "assistant", `请求失败：${errorMessage(error)}`, {
				error: true,
				actions,
			});
			await this.saveChat();
		}
	}
}
