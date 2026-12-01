// GapFinder T7 (2026-12-01) — the watch page's Mark watched and Download buttons must show
// the state they set, like Like and My List do. Fails if the labels stop following
// PersonalState, or if the page goes back to a fixed, stateless label.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { markWatched, recordDownload, watchPageActions } from './personal';
import { emptyPersonal } from './types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const page = readFileSync(join(ROOT, 'src/routes/watch/[id]/+page.svelte'), 'utf8');

describe('watch page action state (T7)', () => {
	it('Mark watched reads as ✓ Watched once the title is watched', () => {
		const before = watchPageActions(emptyPersonal(), 7, 'movie');
		expect(before.watched).toBe(false);
		expect(before.watchedLabel).toBe('Mark watched');
		const after = watchPageActions(markWatched(emptyPersonal(), 7), 7, 'movie');
		expect(after.watched).toBe(true);
		expect(after.watchedLabel).toBe('✓ Watched');
		expect(watchPageActions(markWatched(emptyPersonal(), 8), 7, 'movie').watched).toBe(false);
	});

	it('Download reads as downloaded once the title is in downloads', () => {
		const before = watchPageActions(emptyPersonal(), 7, 'tv');
		expect(before.downloadLabel).toBe('⬇ Download this episode · free');
		const after = watchPageActions(recordDownload(emptyPersonal(), 7), 7, 'tv');
		expect(after.downloaded).toBe(true);
		expect(after.downloadLabel).toMatch(/^✓ Downloaded/);
		expect(watchPageActions(recordDownload(emptyPersonal(), 7), 7, 'movie').downloadLabel).toContain('movie');
	});

	it('the watch page renders those labels and state, not fixed text', () => {
		expect(page).toContain('watchPageActions(store.personal, title.id, title.type)');
		expect(page).toContain('{actions?.watchedLabel}');
		expect(page).toContain('{actions?.downloadLabel}');
		expect(page).toMatch(/variant=\{actions\?\.watched \?/);
		expect(page).toMatch(/variant=\{actions\?\.downloaded \?/);
		expect(page).not.toMatch(/>Mark watched<\/Button>/);
		expect(page).not.toMatch(/>⬇ Download this \{/);
	});
});
