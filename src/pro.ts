import { createHash } from "crypto";
import config from "./pro-config.json";

export const PRO_PRICE_CNY: number = config.priceCny;
export const PRO_PURCHASE_URL: string = config.purchaseUrl;
export const PRO_PAYMENT_PAYEE: string = config.paymentPayee;
export const PRO_PRODUCT_ID: string = config.product;
export const PRO_LICENSE_SALT: string = config.checksumSalt;
export const PRO_CODE_PREFIX = "VNPRO1";

export interface ProLicense {
	orderId: string;
	buyer: string;
	issuedAt: string;
}

export interface ProLicenseResult {
	valid: boolean;
	message: string;
	license?: ProLicense;
}

interface SerializedProLicense {
	v: number;
	p: string;
	order: string;
	buyer: string;
	issuedAt: string;
}

export function normaliseProLicenseKey(value: unknown): string {
	return typeof value === "string" ? value.trim().replace(/\s+/g, "") : "";
}

/**
 * Offline unlock-code checksum. The salt is public because the plugin is open
 * source; this is an honest unlock gate, not copy protection or DRM.
 */
export function proLicenseChecksum(payloadPart: string): string {
	return createHash("sha256").update(`${PRO_LICENSE_SALT}|${payloadPart}`, "utf8").digest("hex").slice(0, 32);
}

export function createProLicenseCode(orderId: string, buyer = "", issuedAt = new Date().toISOString().slice(0, 10)): string {
	const order = orderId.trim();
	if (!order) throw new Error("订单号不能为空。");
	const payload: SerializedProLicense = {
		v: 1,
		p: PRO_PRODUCT_ID,
		order,
		buyer: buyer.trim().slice(0, 80),
		issuedAt: issuedAt.trim().slice(0, 40) || new Date().toISOString().slice(0, 10),
	};
	const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
	return `${PRO_CODE_PREFIX}.${encoded}.${proLicenseChecksum(encoded)}`;
}

export function verifyProLicense(value: unknown): ProLicenseResult {
	const key = normaliseProLicenseKey(value);
	if (!key) return { valid: false, message: "还没有填写 Pro 授权码。" };
	const parts = key.split(".");
	if (parts.length !== 3 || parts[0] !== PRO_CODE_PREFIX) {
		return { valid: false, message: "授权码格式不正确，请完整复制以 VNPRO1. 开头的授权码。" };
	}
	const [, payloadPart, suppliedChecksum] = parts;
	if (!/^[A-Za-z0-9_-]{20,4000}$/.test(payloadPart) || !/^[a-fA-F0-9]{32}$/.test(suppliedChecksum)) {
		return { valid: false, message: "授权码格式不正确，请完整复制授权码。" };
	}
	if (suppliedChecksum.toLowerCase() !== proLicenseChecksum(payloadPart)) {
		return { valid: false, message: "授权码校验失败。请确认完整复制了授权码，且没有被改动。" };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
	} catch {
		return { valid: false, message: "授权码内容无法读取，请重新复制授权码。" };
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return { valid: false, message: "授权码内容无效。" };
	}
	const payload = parsed as Partial<SerializedProLicense>;
	if (payload.v !== 1 || payload.p !== PRO_PRODUCT_ID) {
		return { valid: false, message: "这不是「视频旁注 Pro」的授权码。" };
	}
	if (typeof payload.order !== "string" || !payload.order.trim() || payload.order.length > 120) {
		return { valid: false, message: "授权码缺少有效的订单号。" };
	}
	if (typeof payload.buyer !== "string" || payload.buyer.length > 80) {
		return { valid: false, message: "授权码缺少有效的购买者信息。" };
	}
	if (typeof payload.issuedAt !== "string" || !payload.issuedAt.trim() || payload.issuedAt.length > 40) {
		return { valid: false, message: "授权码缺少有效的签发日期。" };
	}
	return {
		valid: true,
		message: payload.buyer.trim()
			? `视频旁注 Pro 已解锁（购买者：${payload.buyer.trim()}）`
			: "视频旁注 Pro 已解锁。",
		license: {
			orderId: payload.order.trim(),
			buyer: payload.buyer.trim(),
			issuedAt: payload.issuedAt.trim(),
		},
	};
}

export function proLicenseSummary(result: ProLicenseResult): string {
	if (!result.valid || !result.license) return "免费版";
	const buyer = result.license.buyer ? ` · ${result.license.buyer}` : "";
	return `Pro 已解锁${buyer} · 订单 ${result.license.orderId}`;
}
