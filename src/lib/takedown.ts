/**
 * Copyright takedowns (DMCA 512(c) notices). `takedowns.json` is the ONE
 * source of truth: the web client hides and refuses these titles, the API
 * Worker refuses to resolve them (451), and the build writes edge redirects
 * for their /watch and /title URLs (scripts/takedown-redirects.mjs).
 *
 * A new notice = one entry in takedowns.json, then push. Restoring a title
 * after a valid counter-notice (512(g)) = delete its entry, then push.
 */
import list from './takedowns.json';
import type { MediaType } from './types';

export interface Takedown {
	type: MediaType;
	id: number;
	/** Where the notice came from, e.g. `cloudflare:<report id>`. */
	notice: string;
	claimant: string;
	work: string;
	reportedUrl: string;
	received: string; // YYYY-MM-DD
}

export const TAKEDOWNS: readonly Takedown[] = list as Takedown[];

const KEYS = new Set(TAKEDOWNS.map((t) => `${t.type}:${t.id}`));

export function isTakenDown(id: number, type: MediaType): boolean {
	return KEYS.has(`${type}:${id}`);
}

/** Drop taken-down titles from any catalogue list. */
export function withoutTakedowns<T extends { id: number; type: MediaType }>(titles: T[]): T[] {
	return KEYS.size ? titles.filter((t) => !isTakenDown(t.id, t.type)) : titles;
}

/**
 * Cloudflare Pages `_redirects` lines for every takedown. Pages matches the
 * path only (not the query), so /watch/<id> is redirected for both types:
 * over-blocking a same-id title of the other type is the safe side.
 */
export function takedownRedirects(items: readonly Pick<Takedown, 'type' | 'id'>[] = TAKEDOWNS): string {
	const ids = [...new Set(items.map((t) => t.id))].sort((a, b) => a - b);
	return ids
		.flatMap((id) => [`/watch/${id} /unavailable?id=${id} 302`, `/title/${id} /unavailable?id=${id} 302`])
		.map((l) => l + '\n')
		.join('');
}
