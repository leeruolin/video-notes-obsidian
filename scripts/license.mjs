#!/usr/bin/env node
/**
 * Issue and inspect Video Notes Pro unlock codes.
 *
 *   node scripts/license.mjs issue --order "爱发电订单号" --buyer "昵称"
 *   node scripts/license.mjs inspect "VNPRO1...."
 *
 * The checksum salt is public source (this is an honest unlock gate in an
 * open-source plugin, not copy protection). Keep buyer/order data private.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(root, "src/pro-config.json"), "utf8"));
const prefix = "VNPRO1";

function checksum(payloadPart) {
	return createHash("sha256")
		.update(`${config.checksumSalt}|${payloadPart}`, "utf8")
		.digest("hex")
		.slice(0, 32);
}

function parseArgs(argv) {
	const out = { _: [] };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg.startsWith("--")) {
			const key = arg.slice(2);
			const value = argv[i + 1];
			if (value === undefined || value.startsWith("--")) throw new Error(`缺少 --${key} 的值`);
			out[key] = value;
			i += 1;
		} else {
			out._.push(arg);
		}
	}
	return out;
}

function issue(args) {
	const order = (args.order || "").trim();
	if (!order) throw new Error("请提供 --order（爱发电订单号）");
	const payload = {
		v: 1,
		p: config.product,
		order: order.slice(0, 120),
		buyer: (args.buyer || "").trim().slice(0, 80),
		issuedAt: (args.date || new Date().toISOString().slice(0, 10)).trim().slice(0, 40),
	};
	const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
	const code = `${prefix}.${encoded}.${checksum(encoded)}`;
	console.log(`价格：¥${config.priceCny}（一次性买断）`);
	console.log(`订单：${payload.order}`);
	console.log(`购买者：${payload.buyer || "（未填）"}`);
	console.log(`签发：${payload.issuedAt}`);
	console.log("\n授权码（整段复制发给买家）：\n" + code);
}

function inspect(args) {
	const code = (args._[0] || args.code || "").trim().replace(/\s+/g, "");
	const [head, encoded, supplied] = code.split(".");
	if (head !== prefix || !encoded || !supplied) throw new Error("格式错误：应以 VNPRO1. 开头，共三段");
	if (supplied.toLowerCase() !== checksum(encoded)) throw new Error("校验失败：授权码被改动或不完整");
	const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
	console.log(JSON.stringify(payload, null, 2));
	console.log("校验：通过（离线校验；插件内为同一算法）");
}

try {
	const [command, ...rest] = process.argv.slice(2);
	const args = parseArgs(rest);
	if (command === "issue") issue(args);
	else if (command === "inspect") inspect(args);
	else {
		console.log("用法：");
		console.log("  node scripts/license.mjs issue --order \"爱发电订单号\" --buyer \"昵称\" [--date YYYY-MM-DD]");
		console.log("  node scripts/license.mjs inspect \"VNPRO1....\"");
		process.exitCode = command ? 1 : 0;
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
