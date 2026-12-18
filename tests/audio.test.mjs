import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let audio;

before(async () => {
	audio = await importTs("src/audio.ts");
});

describe("DeepSeek WAV encoding", () => {
	test("encodes a canonical mono PCM16 WAV and clamps float samples", () => {
		const samples = Float32Array.from([-2, -1, -0.5, 0, 0.5, 1, 2, Number.NaN]);
		const wav = audio.encodePcm16MonoWav(samples, 16000);
		const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
		const ascii = (offset, length) => String.fromCharCode(...wav.subarray(offset, offset + length));

		assert.equal(wav.byteLength, 44 + samples.length * 2);
		assert.equal(ascii(0, 4), "RIFF");
		assert.equal(ascii(8, 4), "WAVE");
		assert.equal(ascii(12, 4), "fmt ");
		assert.equal(ascii(36, 4), "data");
		assert.equal(view.getUint32(4, true), 36 + samples.length * 2);
		assert.equal(view.getUint32(16, true), 16);
		assert.equal(view.getUint16(20, true), 1);
		assert.equal(view.getUint16(22, true), 1);
		assert.equal(view.getUint32(24, true), 16000);
		assert.equal(view.getUint32(28, true), 32000);
		assert.equal(view.getUint16(32, true), 2);
		assert.equal(view.getUint16(34, true), 16);
		assert.equal(view.getUint32(40, true), samples.length * 2);
		assert.deepEqual(
			Array.from({ length: samples.length }, (_, index) => view.getInt16(44 + index * 2, true)),
			[-32768, -32768, -16384, 0, 16384, 32767, 32767, 0],
		);
	});

	test("splits long decoded audio into sub-120-second chunks without copying samples", () => {
		const sampleRate = 16000;
		const samples = new Float32Array(sampleRate * 230 + 10);
		samples[0] = 0.25;
		samples[samples.length - 1] = -0.25;
		const chunks = audio.splitPcm16Chunks(samples, sampleRate, 115);

		assert.equal(chunks.length, 3);
		assert.deepEqual(
			chunks.map((chunk) => chunk.length),
			[sampleRate * 115, sampleRate * 115, 10],
		);
		assert.equal(chunks[0].buffer, samples.buffer);
		assert.equal(chunks[0][0], 0.25);
		assert.equal(chunks[2][chunks[2].length - 1], -0.25);
		assert.equal(
			chunks.reduce((total, chunk) => total + chunk.length, 0),
			samples.length,
		);
	});

	test("handles tiny and empty sample arrays", () => {
		assert.deepEqual(audio.splitPcm16Chunks(new Float32Array(0), 16000, 115), []);
		assert.equal(audio.splitPcm16Chunks(new Float32Array([0.1]), 16000, 115).length, 1);
	});
});

describe("DeepSeek ASR endpoint resolution", () => {
	test("uses the official ASR endpoint when no override is configured", () => {
		assert.equal(audio.resolveDeepSeekAsrEndpoint(""), "https://api.deepseek.com/v1/tools/asr");
		assert.equal(audio.resolveDeepSeekAsrEndpoint("   "), "https://api.deepseek.com/v1/tools/asr");
	});

	test("accepts a DeepSeek API base, v1 base, or full ASR endpoint", () => {
		assert.equal(audio.resolveDeepSeekAsrEndpoint("https://api.deepseek.com"), "https://api.deepseek.com/v1/tools/asr");
		assert.equal(audio.resolveDeepSeekAsrEndpoint("https://api.deepseek.com/v1"), "https://api.deepseek.com/v1/tools/asr");
		assert.equal(audio.resolveDeepSeekAsrEndpoint("https://api.deepseek.com/v1/"), "https://api.deepseek.com/v1/tools/asr");
		assert.equal(
			audio.resolveDeepSeekAsrEndpoint("https://api.deepseek.com/v1/tools/asr"),
			"https://api.deepseek.com/v1/tools/asr",
		);
	});

	test("leaves a custom proxy URL untouched", () => {
		assert.equal(
			audio.resolveDeepSeekAsrEndpoint(" https://proxy.example.com/deepseek/v1/tools/asr "),
			"https://proxy.example.com/deepseek/v1/tools/asr",
		);
		assert.equal(audio.resolveDeepSeekAsrEndpoint("https://proxy.example.com/custom-asr"), "https://proxy.example.com/custom-asr");
	});
});
