/**
 * Small, dependency-free helpers for optional web research.
 *
 * The organizer never paraphrases a source freely. The model may only quote a
 * verbatim excerpt from one of the retrieved snippets; these helpers then
 * verify that excerpt before rendering a compact, inline source annotation.
 */

export interface ResearchSource {
	id: string;
	title: string;
	url: string;
	snippet: string;
	site: string;
}

export interface ResearchCandidate {
	title: string;
	url: string;
	snippet: string;
	site: string;
}

export interface ResearchHtmlResponse {
	status: number;
	text: string;
}

export type ResearchFetcher = (url: string) => Promise<ResearchHtmlResponse>;

/**
 * A deliberately narrow allowlist of reference sites.  We only surface
 * encyclopedias, university / government material, standards bodies and
 * authoritative developer documentation — not user-generated Q&A or SEO pages.
 */
export const TRUSTED_RESEARCH_DOMAINS: readonly string[] = [
	"wikipedia.org",
	"baike.baidu.com",
	"zgbk.com",
	"britannica.com",
	"mathworld.wolfram.com",
	"khanacademy.org",
	"openstax.org",
	"mit.edu",
	"stanford.edu",
	"harvard.edu",
	"ox.ac.uk",
	"cam.ac.uk",
	"edu.cn",
	"edu.hk",
	"edu.tw",
	"gov.cn",
	"gov",
	"edu",
	"ac.uk",
	"developer.mozilla.org",
	"docs.python.org",
	"python.org",
	"nodejs.org",
	"microsoft.com",
	"docs.oracle.com",
	"nature.com",
	"science.org",
	"sciencedirect.com",
	"springer.com",
	"arxiv.org",
	"ieee.org",
	"acm.org",
	"who.int",
	"un.org",
	"oecd.org",
];

const NAMED_ENTITIES: Record<string, string> = {
	nbsp: " ",
	ensp: " ",
	emsp: " ",
	quot: '"',
	apos: "'",
	amp: "&",
	lt: "<",
	gt: ">",
	hellip: "…",
	mdash: "—",
	ndash: "–",
	middot: "·",
	laquo: "«",
	raquo: "»",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
};

export function decodeHtmlEntities(input: string): string {
	return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (full, entity: string) => {
		const lower = entity.toLowerCase();
		if (lower.startsWith("#x")) {
			const code = Number.parseInt(lower.slice(2), 16);
			return Number.isFinite(code) ? safeCodePoint(code, full) : full;
		}
		if (lower.startsWith("#")) {
			const code = Number.parseInt(lower.slice(1), 10);
			return Number.isFinite(code) ? safeCodePoint(code, full) : full;
		}
		return NAMED_ENTITIES[lower] ?? full;
	});
}

function safeCodePoint(code: number, fallback: string): string {
	if (code < 0 || code > 0x10ffff) return fallback;
	try {
		return String.fromCodePoint(code);
	} catch {
		return fallback;
	}
}

export function htmlToPlainText(input: string): string {
	return decodeHtmlEntities(
		input
			.replace(/<script\b[\s\S]*?<\/script>/gi, " ")
			.replace(/<style\b[\s\S]*?<\/style>/gi, " ")
			.replace(/<[^>]*>/g, " "),
	)
		.replace(/\s+/g, " ")
		.replace(/阅读更多\s*$/u, "")
		.trim();
}

function decodeBingWrappedUrl(encoded: string): string | null {
	const value = encoded.trim();
	if (!value) return null;
	try {
		const unpadded = value.slice(2).replace(/-/g, "+").replace(/_/g, "/");
		const padded = unpadded + "=".repeat((4 - (unpadded.length % 4)) % 4);
		const binary = atob(padded);
		const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
		return new TextDecoder().decode(bytes);
	} catch {
		return null;
	}
}

/** Bing sometimes wraps a destination in a base64 `bing.com/ck/a` redirector. */
export function unwrapBingUrl(rawHref: string): string | null {
	let url: URL;
	try {
		url = new URL(decodeHtmlEntities(rawHref), "https://www.bing.com");
	} catch {
		return null;
	}

	let target = url;
	if (/(^|\.)bing\.com$/i.test(url.hostname) && url.pathname === "/ck/a") {
		const encoded = url.searchParams.get("u") ?? "";
		const decoded = encoded.startsWith("a1") ? decodeBingWrappedUrl(encoded) : null;
		if (decoded) {
			try {
				target = new URL(decoded);
			} catch {
				return null;
			}
		}
	}

	if (target.protocol !== "https:" && target.protocol !== "http:") return null;
	target.hash = "";
	return target.href;
}

function domainMatches(hostname: string, domain: string): boolean {
	return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function isReliableSourceUrl(rawUrl: string): boolean {
	try {
		const url = new URL(rawUrl);
		if (url.protocol !== "https:" && url.protocol !== "http:") return false;
		if (url.username || url.password) return false;
		const host = url.hostname.toLowerCase().replace(/\.$/, "");
		return TRUSTED_RESEARCH_DOMAINS.some((domain) => domainMatches(host, domain));
	} catch {
		return false;
	}
}

export function siteNameForUrl(rawUrl: string): string {
	try {
		return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
	} catch {
		return "";
	}
}

function normalizeResultKey(url: string): string {
	try {
		const parsed = new URL(url);
		parsed.hash = "";
		let result = parsed.href;
		if (result.endsWith("/")) result = result.slice(0, -1);
		return result;
	} catch {
		return url;
	}
}

/**
 * Parse the main organic results out of a Bing HTML page.  The markup is not
 * a stable API, so the parser is intentionally forgiving and the caller can
 * simply skip research when Bing changes it or returns a challenge page.
 */
export function parseBingSearchResults(html: string, maxResults = 12): ResearchCandidate[] {
	const source = String(html ?? "");
	const starts: number[] = [];
	const headerPattern = /<li\b[^>]*\bclass\s*=\s*["'][^"']*\bb_algo\b[^"']*["'][^>]*>/gi;
	for (const match of source.matchAll(headerPattern)) {
		if (typeof match.index === "number") starts.push(match.index);
	}

	const candidates: ResearchCandidate[] = [];
	const seen = new Set<string>();
	for (let index = 0; index < starts.length && candidates.length < maxResults; index += 1) {
		const chunk = source.slice(starts[index], starts[index + 1] ?? source.length);
		const heading = chunk.match(
			/<h2\b[^>]*>[\s\S]*?<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>/i,
		);
		if (!heading) continue;
		const url = unwrapBingUrl(heading[2]);
		if (!url) continue;
		const title = htmlToPlainText(heading[3]);
		if (!title) continue;
		const afterHeading = chunk.slice((heading.index ?? 0) + heading[0].length);
		const paragraph = afterHeading.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
		const snippet = htmlToPlainText(paragraph?.[1] ?? "");
		const key = normalizeResultKey(url);
		if (seen.has(key)) continue;
		seen.add(key);
		candidates.push({ title, url, snippet, site: siteNameForUrl(url) });
	}
	return candidates;
}

/** Keep only allowlisted, deduplicated results and assign stable prompt ids. */
export function pickResearchSources(html: string, maxSources = 4): ResearchSource[] {
	const sources: ResearchSource[] = [];
	const seen = new Set<string>();
	for (const candidate of parseBingSearchResults(html, Math.max(maxSources * 3, 12))) {
		if (!isReliableSourceUrl(candidate.url)) continue;
		const key = normalizeResultKey(candidate.url);
		if (seen.has(key)) continue;
		seen.add(key);
		sources.push({
			id: `S${sources.length + 1}`,
			title: candidate.title.slice(0, 180),
			url: candidate.url,
			snippet: candidate.snippet.slice(0, 320),
			site: candidate.site,
		});
		if (sources.length >= maxSources) break;
	}
	return sources;
}

function markdownToQueryText(input: string): string {
	return decodeHtmlEntities(
		String(input ?? "")
			.replace(/```[\s\S]*?```/g, " ")
			.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
			.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
			.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_match, first: string, alias?: string) => alias || first)
			.replace(/<[^>]+>/g, " ")
			.replace(/〔(?:我记的 \+ AI 课件|我记的|AI 课件)〕/g, " ")
			.replace(/^[\t >*+#-]+/gm, " ")
			.replace(/[`*_~|]/g, " ")
			.replace(/\s+/g, " "),
	).trim();
}

function stripGenericNoteSuffix(title: string): string {
	const trimmed = title.replace(/\.md$/i, "").trim();
	const stripped = trimmed.replace(/[\s：:—-]*(?:的)?(?:课堂|学习|听课|课程)?(?:笔记|记录|速记)$/u, "").trim();
	return stripped || trimmed;
}

/**
 * Send only a short search query to the web — never the full note.  It is
 * derived from the note title, its first headings and the opening of the
 * user's own text.
 */
export function buildResearchQuery(title: string, ownNotes: string, maxLength = 120): string {
	const cleanedTitle = markdownToQueryText(stripGenericNoteSuffix(title));
	const headings: string[] = [];
	for (const match of String(ownNotes ?? "").matchAll(/^#{1,6}\s+(.+)$/gm)) {
	    const heading = markdownToQueryText(match[1]);
		if (heading && !headings.includes(heading)) headings.push(heading);
		if (headings.length >= 2) break;
	}
	const withoutHeadings = String(ownNotes ?? "").replace(/^#{1,6}\s+.*$/gm, " ");
	const body = markdownToQueryText(withoutHeadings);

	const parts: string[] = [];
	const seen = new Set<string>();
	const add = (part: string): void => {
		const value = part.trim();
		if (!value || seen.has(value)) return;
		seen.add(value);
		parts.push(value);
	};
	add(cleanedTitle);
	for (const heading of headings) add(heading);
	if (body) add(body);

	let query = parts.join(" ").replace(/\s+/g, " ").trim();
	if (query.length > maxLength) query = query.slice(0, maxLength).trim();
	return query;
}

export function buildBingSearchUrl(query: string): string {
	return `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-hans&count=20`;
}

/**
 * Fetch Bing HTML and return only allowlisted results.  Network errors and
 * adversarial pages are non-fatal: research simply supplies no sources.
 */
export async function searchReliableResearch(
	query: string,
	fetcher: ResearchFetcher,
	maxSources = 4,
): Promise<ResearchSource[]> {
	const cleanQuery = query.replace(/\s+/g, " ").trim();
	if (!cleanQuery) return [];
	try {
		const response = await fetcher(buildBingSearchUrl(cleanQuery));
		if (response.status < 200 || response.status >= 400 || !response.text) return [];
		return pickResearchSources(response.text, maxSources);
	} catch {
		return [];
	}
}

function normalizedQuoteText(input: string): string {
	return input
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, "")
		.replace(/[“”"'‘’「」『』]/g, "")
		.trim();
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function escapeMdLabel(value: string): string {
	return value.replace(/\[([^\]]*)\]\(([^)]*)\)/g, "$1").replace(/[\[\]<>]/g, "");
}

export interface AppliedResearchQuotes {
	text: string;
	applied: number;
	rejected: number;
}

/**
 * Replace model-authored `{{引文|S1|verbatim excerpt}}` tokens with compact,
 * inline small-print citations. A token is accepted only when its excerpt is
 * actually a substring of that source's retrieved snippet.  Unknown ids,
 * altered quotes and malformed tokens are removed rather than leaving model
 * prose behind.
 */
export function applyResearchQuotes(markdown: string, sources: ResearchSource[]): AppliedResearchQuotes {
	const byId = new Map(sources.map((source) => [source.id, source]));
	let applied = 0;
	let rejected = 0;

	const isAllowedUrl = (url: string): boolean => /^https?:\/\//i.test(url);
	const withValidatedQuotes = String(markdown ?? "").replace(/\{\{引文\|([^{}]*?)\}\}/g, (_token, inner: string) => {
		const parts = inner.split("|");
		const id = (parts.shift() ?? "").trim();
		const quote = parts.join("|").replace(/\s+/g, " ").trim();
		const source = byId.get(id);
		const normalized = normalizedQuoteText(quote);
		if (
			!source ||
			!isAllowedUrl(source.url) ||
			normalized.length < 6 ||
			normalized.length > 180 ||
			!normalizedQuoteText(source.snippet).includes(normalized)
		) {
			rejected += 1;
			return "";
		}
		applied += 1;
		const title = escapeMdLabel(escapeHtml(source.title)).slice(0, 120) || "参考来源";
		const excerpt = escapeHtml(quote).replace(/\|/g, "｜");
		return `<small class="vn-ai-source">〔来源：<a href="${escapeHtml(source.url)}">${title}</a>：${excerpt}〕</small>`;
	});
	// A bare or otherwise malformed token is never useful prose: remove it too.
	const text = withValidatedQuotes
		.replace(/\{\{引文[^{}]*\}\}/g, () => {
			rejected += 1;
			return "";
		})
		// Removing a fabricated quote can leave an empty bullet. Drop only that
		// empty list marker; remove extra blank lines without touching prose.
		.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]*\r?\n/gm, "")
		.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]*$/gm, "")
		.replace(/[ \t]+$/gm, "")
		.replace(/\n{3,}/g, "\n\n")
		.trimEnd();
	return { text, applied, rejected };
}
