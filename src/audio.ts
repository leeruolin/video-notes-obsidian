/**
 * DeepSeek's speech endpoint accepts 16-bit PCM WAV or Ogg Opus, at most
 * 8 MiB and 120 seconds per request. Chromium's MediaRecorder gives us WebM,
 * so the plugin decodes it in the guest page and sends 16 kHz mono WAV chunks.
 */
export const DEEPSEEK_ASR_SAMPLE_RATE = 16000;
export const DEEPSEEK_ASR_CHUNK_SECONDS = 115;
export const DEEPSEEK_ASR_DEFAULT_ENDPOINT = "https://api.deepseek.com/v1/tools/asr";

function writeAscii(view: DataView, offset: number, text: string): void {
	for (let index = 0; index < text.length; index += 1) {
		view.setUint8(offset + index, text.charCodeAt(index));
	}
}

/**
 * Encodes mono float samples (-1..1) as a canonical 44-byte-header PCM WAV.
 * The caller is responsible for feeding 16 kHz samples for DeepSeek.
 */
export function encodePcm16MonoWav(samples: Float32Array, sampleRate = DEEPSEEK_ASR_SAMPLE_RATE): Uint8Array {
	const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : DEEPSEEK_ASR_SAMPLE_RATE;
	const bytesPerSample = 2;
	const dataSize = samples.length * bytesPerSample;
	const bytes = new Uint8Array(44 + dataSize);
	const view = new DataView(bytes.buffer);
	writeAscii(view, 0, "RIFF");
	view.setUint32(4, 36 + dataSize, true);
	writeAscii(view, 8, "WAVE");
	writeAscii(view, 12, "fmt ");
	view.setUint32(16, 16, true); // PCM fmt chunk size
	view.setUint16(20, 1, true); // PCM format
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * bytesPerSample, true);
	view.setUint16(32, bytesPerSample, true);
	view.setUint16(34, 16, true);
	writeAscii(view, 36, "data");
	view.setUint32(40, dataSize, true);
	for (let index = 0; index < samples.length; index += 1) {
		const raw = samples[index];
		const value = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
		view.setInt16(44 + index * bytesPerSample, Math.round(value * (value < 0 ? 0x8000 : 0x7fff)), true);
	}
	return bytes;
}

/**
 * Splits decoded mono samples into sub-120-second views (no data is copied).
 * 115 seconds at 16 kHz mono 16-bit is about 3.68 MB, below DeepSeek's 8 MiB limit.
 */
export function splitPcm16Chunks(
	samples: Float32Array,
	sampleRate = DEEPSEEK_ASR_SAMPLE_RATE,
	maxSeconds = DEEPSEEK_ASR_CHUNK_SECONDS,
): Float32Array[] {
	const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : DEEPSEEK_ASR_SAMPLE_RATE;
	const seconds = Number.isFinite(maxSeconds) && maxSeconds > 0 ? maxSeconds : DEEPSEEK_ASR_CHUNK_SECONDS;
	const chunkSize = Math.max(1, Math.floor(rate * seconds));
	const chunks: Float32Array[] = [];
	for (let offset = 0; offset < samples.length; offset += chunkSize) {
		chunks.push(samples.subarray(offset, offset + chunkSize));
	}
	return chunks;
}

/** Accept the official base URL, a full /tools/asr endpoint, or a local compatible endpoint. */
export function resolveDeepSeekAsrEndpoint(override: string): string {
	const input = override.trim().replace(/\/+$/, "");
	if (!input) return DEEPSEEK_ASR_DEFAULT_ENDPOINT;
	if (/\/tools\/asr$/i.test(input)) return input;
	if (/\/v1$/i.test(input)) return `${input}/tools/asr`;
	if (/^https?:\/\/api\.deepseek\.com$/i.test(input)) return `${input}/v1/tools/asr`;
	return input;
}
