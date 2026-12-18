import { App, Modal, Notice } from "obsidian";
import type VideoNotesPlugin from "./main";
import {
	PRO_PRICE_CNY,
	PRO_PURCHASE_URL,
	PRO_PAYMENT_PAYEE,
	normaliseProLicenseKey,
	verifyProLicense,
} from "./pro";
import { PRO_ALIPAY_QR_DATA_URL } from "./pro-payment";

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
				text: "购买方式：支付宝扫码付款（¥20 一次性买断）。付款时请在转账备注中填写你的邮箱，作者核对到账后会把授权码发送到该邮箱；售后也请直接回复邮件。授权码长期有效、不绑定设备。",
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
			const payment = contentEl.createDiv({ cls: "vn-pro-payment" });
			const figure = payment.createEl("figure", { cls: "vn-pro-qr-wrap" });
			figure.createEl("img", {
				cls: "vn-pro-qr",
				attr: {
					src: PRO_ALIPAY_QR_DATA_URL,
					alt: `支付宝收款码：向 ${PRO_PAYMENT_PAYEE} 支付 ¥${PRO_PRICE_CNY}，购买视频旁注 Pro`,
					width: "180",
					height: "180",
				},
			});
			figure.createEl("figcaption", { text: `支付宝扫码 · ¥${PRO_PRICE_CNY}` });
			const paymentText = payment.createDiv({ cls: "vn-pro-payment-steps" });
			paymentText.createEl("strong", { text: "付款后人工发放授权码" });
			if (PRO_PAYMENT_PAYEE) {
				paymentText.createEl("p", {
					cls: "vn-pro-payee",
					text: `收款方：${PRO_PAYMENT_PAYEE}`,
				});
			}
			const steps = paymentText.createEl("ol");
			for (const line of [
				`用支付宝「扫一扫」扫描收款码，确认付款 ¥${PRO_PRICE_CNY}。`,
				"在付款的「备注」中填写你的邮箱（用于接收授权码）。",
				"作者核对到账后，会把 VNPRO1 授权码发送到该邮箱；售后也请直接回复邮件。",
				"收到授权码后，把它粘贴到下方并验证。",
			]) {
				steps.createEl("li", { text: line });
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
