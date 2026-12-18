import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Bundle a TypeScript source file in memory (well, temp dir) so the Node test
 * runner can import the same source that esbuild bundles for Obsidian.
 */
export async function importTs(relativePath) {
	const directory = await mkdtemp(join(tmpdir(), "video-notes-test-"));
	const outfile = join(directory, "module.mjs");
	try {
		await build({
			entryPoints: [resolve(process.cwd(), relativePath)],
			bundle: true,
			format: "esm",
			platform: "node",
			outfile,
			logLevel: "silent",
		});
		return await import(pathToFileURL(outfile).href);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}
