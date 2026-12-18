import type { FavoritePage } from "./types";
import { canonicalHistoryKey, normalizeInputUrl, siteLabel } from "./utils";

const MAX_FAVORITE_TITLE_LENGTH = 300;

/**
 * Normalise bookmark data loaded from disk. Older data files have no
 * `favorites` field at all, so `undefined` must simply become an empty list.
 * Duplicate pages (after removing tracking parameters and time offsets) keep
 * the first entry.
 */
export function normaliseFavorites(value: unknown): FavoritePage[] {
	if (!Array.isArray(value)) return [];
	const favorites: FavoritePage[] = [];
	const seen = new Set<string>();
	const fallbackAddedAt = Date.now();

	for (const item of value) {
		if (!item || typeof item !== "object") continue;
		const raw = item as Record<string, unknown>;
		if (typeof raw.url !== "string") continue;
		const url = normalizeInputUrl(raw.url);
		if (!url) continue;
		const key = canonicalHistoryKey(url);
		if (seen.has(key)) continue;
		seen.add(key);

		const rawTitle = typeof raw.title === "string" ? raw.title.trim() : "";
		const title = (rawTitle || siteLabel(url)).slice(0, MAX_FAVORITE_TITLE_LENGTH);
		const addedAt = Number(raw.addedAt);
		favorites.push({
			key,
			url,
			title,
			addedAt: Number.isFinite(addedAt) && addedAt >= 0 ? addedAt : fallbackAddedAt,
		});
	}

	return favorites;
}

export const VIDEO_NOTES_FAVORITE_ACTION = "video-notes-open";

/** Minimal shape of an item in Obsidian's built-in Bookmarks plugin. */
export interface CoreBookmarkItem {
	type: string;
	title?: string;
	url?: string;
	ctime?: number;
	items?: CoreBookmarkItem[];
	[key: string]: unknown;
}

/** The subset of the built-in bookmarks plugin used by the sync helpers. */
export interface CoreBookmarksPlugin {
	getBookmarks(): CoreBookmarkItem[];
	addItem(item: CoreBookmarkItem): void;
	removeItem(item: CoreBookmarkItem): void;
	editItem?(item: CoreBookmarkItem): void;
}

/**
 * Core Bookmarks can open URL items, but a regular web URL would open the
 * system browser. Store an obsidian:// URL instead so clicking a bookmark
 * comes back to the plugin and opens the page in our video sidebar.
 */
export function favoriteBookmarkUri(url: string): string {
	return `obsidian://${VIDEO_NOTES_FAVORITE_ACTION}?url=${encodeURIComponent(url)}`;
}

/**
 * Return the web URL stored in a bookmark created for the favourites list.
 * Anything that is not an obsidian://video-notes-open link is ignored, so
 * ordinary user bookmarks are never treated as managed items.
 */
export function favoriteUrlFromBookmarkUri(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const raw = value.trim();
	if (!/^obsidian:\/\//i.test(raw)) return null;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "obsidian:") return null;
		if (parsed.hostname.toLowerCase() !== VIDEO_NOTES_FAVORITE_ACTION) return null;
		if (parsed.pathname !== "" && parsed.pathname !== "/") return null;
		const target = parsed.searchParams.get("url");
		return target ? normalizeInputUrl(target) : null;
	} catch {
		return null;
	}
}
