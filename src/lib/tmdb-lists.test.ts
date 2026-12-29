import { describe, expect, it, vi } from 'vitest';
import { TmdbCatalog } from './tmdb';

/** The home page rows, live: right endpoint, right type, named genres, demo only when TMDB fails. */
const server = (listStatus = 200, results: unknown[] = [{ id: 7, title: 'M', name: 'S', genre_ids: [18, 999] }]) =>
	vi.fn(async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url.includes('/genre/')) return new Response(JSON.stringify({ genres: [{ id: 18, name: 'Drama' }] }));
		return new Response(JSON.stringify({ results }), { status: listStatus });
	});
const catalog = (f: ReturnType<typeof server>) => new TmdbCatalog('k', f as unknown as typeof fetch);
const paths = (f: ReturnType<typeof server>) => f.mock.calls.map(([u]) => new URL(String(u)).pathname.replace('/3', ''));

const rows = [
	['trendingMovies', '/trending/movie/week', 'movie', 'M', (c: TmdbCatalog) => c.trendingMovies()],
	['trendingTv', '/trending/tv/week', 'tv', 'S', (c: TmdbCatalog) => c.trendingTv()],
	['topRated(movie)', '/movie/top_rated', 'movie', 'M', (c: TmdbCatalog) => c.topRated('movie')],
	['topRated(tv)', '/tv/top_rated', 'tv', 'S', (c: TmdbCatalog) => c.topRated('tv')]
] as const;

describe.each(rows)('%s', (_, path, type, name, load) => {
	it('reads its own TMDB feed and names the genres it knows', async () => {
		const f = server();
		const r = await load(catalog(f));
		expect(r.source).toBe('tmdb');
		expect(r.titles).toEqual([expect.objectContaining({ id: 7, type, name, genres: ['Drama'] })]);
		expect(paths(f)).toContain(path);
	});

	it('shows demo titles of the same type when TMDB fails or answers empty', async () => {
		for (const f of [server(500), server(200, [])]) {
			const r = await load(catalog(f));
			expect(r.source).toBe('demo');
			expect(r.titles.length).toBeGreaterThan(0);
			expect(r.titles.every((t) => t.type === type)).toBe(true);
		}
	});
});

it('the genre lists are fetched once for rows loaded together', async () => {
	const f = server();
	const c = catalog(f);
	await Promise.all([c.trendingMovies(), c.trendingTv(), c.topRated('movie')]);
	expect(paths(f).filter((p) => p.startsWith('/genre/')).sort()).toEqual(['/genre/movie/list', '/genre/tv/list']);
});
