import { App, Modal, Notice } from "obsidian";
import type VideoNotesPlugin from "./main";
import {
	PRO_PRICE_CNY,
	PRO_PURCHASE_URL,
	normaliseProLicenseKey,
	verifyProLicense,
} from "./pro";

/**
 * One place to explain the free/Pro split and verify an offline unlock code.
 * No payment details are collected here.
 */
export class VideoNotesProModal extends Modal {
	private readonly plugin: VideoNotesPlugin;
	private readonly feature: string;
	private inputEl: HTMLTextAreaElement | null = null;
	private feedbackEl: HTMLElement | null = null;

	constructor(app: App, plugin: VideoNotesPlugin, feature = "这项功能") {
		super(app);
		this.plugin = plugin;
		this.feature = feature;
	}

	onOpen(): void {
		this.modalEl.addClass("vn-pro-modal");
		this.titleEl.setText("视频旁注 Pro");
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("vn-pro-content");

		const current = verifyProLicense(this.plugin.settings.proLicenseKey);
		contentEl.createEl("h3", {
			text: current.valid ? "视频旁注 Pro 已解锁" : `${this.feature}需要 Pro 授权`,
		});
		contentEl.createEl("p", {
			cls: "vn-pro-lede",
			text: `Pro 为 ¥${PRO_PRICE_CNY} 一次性买断：解锁学习日报/周报/月报与 AI 学习助手等功能。播放控制、时间戳、截图和页面收藏继续免费。`,
		});

		const list = contentEl.createEl("ul", { cls: "vn-pro-features" });
		for (const line of [
			"学习日报、周报、月报和自定义时间段报告",
			"AI 课件：视频录音转写与课件生成",
			"AI 整理笔记、可核验的来源引用与撤销整理",
			"AI 对话、长期记忆、读取和修改笔记",
			"阶段总结与学习计划",
		]) {
			list.createEl("li", { text: line });
		}

		if (current.valid && current.license) {
			const detail = current.license.buyer
				? `购买者：${current.license.buyer} · 订单号：${current.license.orderId}`
				: `订单号：${current.license.orderId}`;
			contentEl.createEl("p", { cls: "vn-pro-current", text: `当前状态：${detail}` });
		} else {
			contentEl.createEl("p", {
				cls: "vn-pro-lede",
				text: "购买方式：使用微信或支付宝向作者付款（¥20 一次性买断），付款后凭付款截图和订单号联系作者领取授权码；一个授权码可以长期使用，不绑定设备。",
			});
			if (PRO_PURCHASE_URL) {
				const link = contentEl.createEl("a", {
					cls: "vn-pro-buy-link",
					text: "查看 Pro 购买方式",
					href: PRO_PURCHASE_URL,
				});
				link.setAttr("target", "_blank");
				link.setAttr("rel", "noopener noreferrer");
			}
		}

		const label = contentEl.createEl("label", {
			cls: "vn-pro-label",
			text: current.valid ? "更换授权码" : "已有授权码？粘贴到下面",
		});
		this.inputEl = contentEl.createEl("textarea", {
			cls: "vn-pro-input",
			attr: {
				placeholder: "粘贴以 VNPRO1. 开头的 Pro 授权码",
				spellcheck: "false",
				autocomplete: "off",
				rows: "4",
			},
		});
		label.htmlFor = "vn-pro-license-input";
		this.inputEl.id = "vn-pro-license-input";
		this.inputEl.value = current.valid ? this.plugin.settings.proLicenseKey : "";
		this.inputEl.addEventListener("keydown", (event) => {
			if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
				event.preventDefault();
				void this.submit();
			}
		});
		this.feedbackEl = contentEl.createEl("div", {
			cls: "vn-pro-feedback",
			attr: { "aria-live": "polite" },
		});

		const actions = contentEl.createDiv({ cls: "vn-pro-actions modal-button-container" });
		const verifyButton = actions.createEl("button", {
			cls: "mod-cta",
			text: current.valid ? "验证新授权码" : "验证并解锁",
			attr: { type: "button" },
		});
		verifyButton.addEventListener("click", () => void this.submit());
		if (current.valid) {
			const clearButton = actions.createEl("button", {
				text: "移除本机授权",
				attr: { type: "button" },
			});
			clearButton.addEventListener("click", () => void this.clearLicense());
		}
		const closeButton = actions.createEl("button", {
			cls: "vn-pro-close",
			text: "关闭",
			attr: { type: "button" },
		});
		closeButton.addEventListener("click", () => this.close());
		window.setTimeout(() => this.inputEl?.focus(), 0);
	}

	private showFeedback(message: string, ok: boolean): void {
		if (!this.feedbackEl) return;
		this.feedbackEl.textContent = message;
		this.feedbackEl.classList.toggle("is-ok", ok);
		this.feedbackEl.classList.toggle("is-error", !ok);
	}

	private async submit(): Promise<void> {
		const key = normaliseProLicenseKey(this.inputEl?.value);
		const result = verifyProLicense(key);
		if (!result.valid) {
			this.showFeedback(result.message, false);
			new Notice(result.message);
			return;
		}
		this.plugin.settings.proLicenseKey = key;
		try {
			await this.plugin.saveSettings();
		} catch (error) {
			this.showFeedback(`授权码已验证，但保存失败：${error instanceof Error ? error.message : String(error)}`, false);
			return;
		}
		this.plugin.refreshVideoViews();
		this.showFeedback(result.message, true);
		new Notice(result.message);
		this.close();
	}

	private async clearLicense(): Promise<void> {
		this.plugin.settings.proLicenseKey = "";
		try {
			await this.plugin.saveSettings();
		} catch (error) {
			this.showFeedback(`清除失败：${error instanceof Error ? error.message : String(error)}`, false);
			return;
		}
		this.plugin.refreshVideoViews();
		new Notice("已移除本机 Pro 授权。免费功能仍可使用。");
		this.close();
	}

	onClose(): void {
		this.inputEl = null;
		this.feedbackEl = null;
		this.contentEl.empty();
		this.contentEl.removeClass("vn-pro-content");
	}
}
