// Copyright takedown seams (Cloudflare DMCA report b95df0dd0d4b789d,
// 2026-12-16). Fails if a reported title can be listed, opened, resolved or
// reached by its reported URL again: registry -> catalogue filter, watch/title
// guard, API Worker 451, and the build-time edge redirect.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { TAKEDOWNS, isTakenDown, withoutTakedowns, takedownRedirects } from './takedown';
import { TmdbCatalog } from './tmdb';
import { handleRequest } from '../../worker/index';
import { MockD1 } from '../../worker/test-mock-d1';
import { redirectLines } from '../../scripts/takedown-redirects.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('takedown registry', () => {
	it('carries the Cloudflare b95df0dd0d4b789d notice for movie 1422041', () => {
		const t = TAKEDOWNS.find((x) => x.notice === 'cloudflare:b95df0dd0d4b789d');
		expect(t).toMatchObject({ type: 'movie', id: 1422041 });
		expect(isTakenDown(1422041, 'movie')).toBe(true);
	});

	it('matches by type + id only', () => {
		expect(isTakenDown(1422041, 'tv')).toBe(false);
		expect(isTakenDown(27205, 'movie')).toBe(false);
		const rows = [
			{ id: 1422041, type: 'movie' as const },
			{ id: 1422041, type: 'tv' as const },
			{ id: 27205, type: 'movie' as const }
		];
		expect(withoutTakedowns(rows)).toEqual(rows.slice(1));
	});
});

describe('catalogue never lists a taken-down title', () => {
	const fake = (results: Record<string, unknown>[]) =>
		(async (url: string) =>
			new Response(JSON.stringify(url.includes('/genre/') ? { genres: [] } : { results }), { status: 200 })) as unknown as typeof fetch;
	const rows = [
		{ id: 1422041, title: 'Reported', media_type: 'movie', release_date: '2026-01-01' },
		{ id: 27205, title: 'Inception', media_type: 'movie', release_date: '2010-07-16' }
	];

	it('typed and mixed lists, search and similar drop it', async () => {
		const c = new TmdbCatalog('k', fake(rows));
		for (const list of [
			(await c.trendingMovies()).titles,
			(await c.trending()).titles,
			(await c.search('x')).titles,
			await c.similar({ id: 1, type: 'movie' } as never)
		]) {
			expect(list.map((t) => t.id)).toEqual([27205]);
		}
	});
});

describe('watch and title pages refuse it before loading anything', () => {
	const loadCall: Record<string, string> = {
		'src/routes/watch/[id]/+page.svelte': 'loadArgs = { id, type }',
		'src/routes/title/[id]/+page.svelte': 'title = await catalog.detail('
	};
	for (const [rel, load] of Object.entries(loadCall)) {
		it(rel, () => {
			const src = read(rel);
			const guard = src.indexOf('if (isTakenDown(id, type))');
			expect(guard).toBeGreaterThan(0);
			expect(src.slice(guard, guard + 200)).toContain('/unavailable?id=');
			expect(src.indexOf(load)).toBeGreaterThan(guard);
		});
	}
	it('/unavailable exists and is noindex', () => {
		expect(read('src/routes/unavailable/+page.svelte')).toContain('noindex');
	});
});

describe('API Worker refuses to resolve it', () => {
	it('/resolve answers 451 and caches nothing', async () => {
		const r = await handleRequest(
			new Request('https://api.test/resolve?provider=vidfast&type=movie&id=1422041'),
			{ DB: new MockD1(), AUTH_SECRET: 's' } as never,
			1_800_000_000_000,
			{ cache: null }
		);
		expect(r.status).toBe(451);
		const ok = await handleRequest(
			new Request('https://api.test/resolve?provider=vidfast&type=tv&id=1422041'),
			{ DB: new MockD1(), AUTH_SECRET: 's' } as never,
			1_800_000_000_000,
			{ cache: null }
		);
		expect(ok.status).toBe(200);
	});
});

describe('edge redirect for the reported URL', () => {
	it('build script writes the same lines as takedownRedirects()', () => {
		expect(redirectLines(TAKEDOWNS)).toBe(takedownRedirects());
		expect(takedownRedirects()).toContain('/watch/1422041 /unavailable?id=1422041 302\n');
		expect(takedownRedirects()).toContain('/title/1422041 /unavailable?id=1422041 302\n');
	});
	it('npm run build runs the script (every deploy route carries it)', () => {
		const pkg = JSON.parse(read('package.json'));
		expect(pkg.scripts.build).toMatch(/vite build && node scripts\/takedown-redirects\.mjs build/);
	});
});
