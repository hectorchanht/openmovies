// dawn-tv-big-screen — the seams between the site and its 10-foot /tv page. Fails if the
// layout stops sending TVs to /tv, if /tv stops being D-pad navigable or stops opening the
// shared /watch player, or if this copy of tv-nav drifts from OpenMusic's in behaviour
// (the shared cases in tv-nav.test.ts are the same file in both repos).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('TV seams (dawn-tv-big-screen)', () => {
	it('the root layout sends a TV landing on / to /tv', () => {
		const layout = read('src/routes/+layout.svelte');
		expect(layout).toContain('shouldEnterTv(');
		expect(layout).toMatch(/goto\('\/tv'/);
	});

	it('/tv is D-pad navigable and opens the shared /watch player', () => {
		const page = read('src/routes/tv/+page.svelte');
		expect(page).toContain('data-tv-focus');
		expect(page).toContain('keyToAction(');
		expect(page).toContain('pickNext(');
		expect(page).toMatch(/goto\(`\/watch\/\$\{t\.id\}\?type=\$\{t\.type\}`\)/);
	});

	it('/tv reads the same catalogue feeds as the home page', () => {
		const page = read('src/routes/tv/+page.svelte');
		const home = read('src/routes/+page.svelte');
		for (const feed of ['trendingMovies()', 'trendingTv()', "topRated('movie')", "topRated('tv')"]) {
			expect(home).toContain(feed);
			expect(page).toContain(feed);
		}
	});
});
