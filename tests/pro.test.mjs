import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let pro;
let proPayment;
const root = new URL("../", import.meta.url);
const readJson = (name) => JSON.parse(readFileSync(new URL(name, root), "utf8"));

before(async () => {
	pro = await importTs("src/pro.ts");
	proPayment = await importTs("src/pro-payment.ts");
});

describe("offline Pro unlock codes", () => {
	test("creates a verifiable code with buyer and order information", () => {
		const key = pro.createProLicenseCode("AFD-2026-0001", "小张", "2026-12-20");
		const result = pro.verifyProLicense(key);
		assert.equal(result.valid, true);
		assert.deepEqual(result.license, {
			orderId: "AFD-2026-0001",
			buyer: "小张",
			issuedAt: "2026-12-20",
		});
		assert.match(pro.proLicenseSummary(result), /小张/);
		assert.match(pro.proLicenseSummary(result), /AFD-2026-0001/);
	});

	test("tolerates pasted whitespace but rejects empty input", () => {
		const key = pro.createProLicenseCode("ORDER-2", "", "2026-12-20");
		const spaced = `  ${key.slice(0, 18)}\n${key.slice(18, 40)} ${key.slice(40)}  `;
		assert.equal(pro.verifyProLicense(spaced).valid, true);
		assert.equal(pro.verifyProLicense("").valid, false);
		assert.equal(pro.verifyProLicense(undefined).valid, false);
		assert.equal(pro.verifyProLicense(42).valid, false);
		assert.match(pro.proLicenseSummary(pro.verifyProLicense("")), /免费版/);
	});

	test("detects a changed payload or checksum", () => {
		const key = pro.createProLicenseCode("ORDER-3", "buyer", "2026-12-20");
		const parts = key.split(".");
		const changedPayload = `${parts[0]}.${parts[1].slice(0, -1)}A.${parts[2]}`;
		const changedChecksum = `${parts[0]}.${parts[1]}.${parts[2].replace(/^./, (c) => (c === "a" ? "b" : "a"))}`;
		assert.equal(pro.verifyProLicense(changedPayload).valid, false);
		assert.equal(pro.verifyProLicense(changedChecksum).valid, false);
	});

	test("rejects malformed headers, payloads and another product's signed payload", () => {
		const key = pro.createProLicenseCode("ORDER-4", "buyer", "2026-12-20");
		const [, encoded, checksum] = key.split(".");
		assert.equal(pro.verifyProLicense(`NOTPRO1.${encoded}.${checksum}`).valid, false);
		assert.equal(pro.verifyProLicense(`${encoded}.${checksum}`).valid, false);
		for (const order of ["", "   "]) {
			assert.throws(() => pro.createProLicenseCode(order));
		}
		const wrongProduct = Buffer.from(
			JSON.stringify({ v: 1, p: "another-plugin", order: "ORDER-4", buyer: "", issuedAt: "2026-12-20" }),
			"utf8",
		).toString("base64url");
		assert.equal(pro.verifyProLicense(`VNPRO1.${wrongProduct}.${pro.proLicenseChecksum(wrongProduct)}`).valid, false);
		const badVersion = Buffer.from(
			JSON.stringify({ v: 2, p: pro.PRO_PRODUCT_ID, order: "ORDER-4", buyer: "", issuedAt: "2026-12-20" }),
			"utf8",
		).toString("base64url");
		assert.equal(pro.verifyProLicense(`VNPRO1.${badVersion}.${pro.proLicenseChecksum(badVersion)}`).valid, false);
	});

	test("the selling price is pinned to the configured CNY price", () => {
		assert.equal(pro.PRO_PRICE_CNY, 20);
		assert.equal(pro.PRO_PRODUCT_ID, "video-side-notes");
		assert.equal(pro.PRO_PAYMENT_PAYEE, "林sir(**林)");
	});

	test("embeds the author-provided Alipay payment QR for the unlock window", () => {
		assert.match(proPayment.PRO_ALIPAY_QR_DATA_URL, /^data:image\/jpeg;base64,/);
		const bytes = Buffer.from(proPayment.PRO_ALIPAY_QR_DATA_URL.split(",", 2)[1], "base64");
		assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8]);
		assert.ok(bytes.length > 10_000, "the QR asset should not be an empty placeholder");
	});
});

describe("release metadata", () => {
	test("the Obsidian plugin id and version stay in sync across release files", () => {
		const manifest = readJson("manifest.json");
		const pkg = readJson("package.json");
		const versions = readJson("versions.json");
		assert.equal(manifest.id, "video-side-notes");
		assert.equal(manifest.id, pro.PRO_PRODUCT_ID);
		assert.equal(manifest.version, pkg.version);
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
	});
});
