// Titles removed from playback following a rights-holder complaint.
// The watch page checks this list before loading any player, so a
// removed title serves no embed even via a direct /watch/<id> link.
// 1422041 (La bola negra) — Cloudflare DMCA report 2026-12-16,
// removed 2026-12-19 ahead of the 72-hour deadline; no counter-notice.
export const REMOVED_TITLE_IDS: ReadonlySet<number> = new Set([1422041]);

export function isRemovedTitle(id: number): boolean {
	return REMOVED_TITLE_IDS.has(id);
}
