import { describe, expect, it } from 'vitest';
import { DEMO_TITLES } from './demo-data';
import { TmdbCatalog } from './tmdb';

/** detail() feeds /watch and /title; live search() feeds Browse. Lists are covered in catalog.test.ts. */
const routes = (map: Record<string, unknown>) =>
	(async (url: string) => {
		const path = new URL(url).pathname.replace('/3', '');
		return path in map ? new Response(JSON.stringify(map[path])) : new Response('{}', { status: 404 });
	}) as typeof fetch;

describe('TmdbCatalog.detail', () => {
	it('demo mode matches id AND type', async () => {
		const t = DEMO_TITLES[0];
		const cat = new TmdbCatalog(undefined);
		expect(await cat.detail(t.id, t.type)).toBe(t);
		expect(await cat.detail(t.id, t.type === 'movie' ? 'tv' : 'movie')).toBeNull();
	});

	it('live mode maps the detail payload', async () => {
		const cat = new TmdbCatalog('k', routes({
			'/movie/999999': { id: 999999, title: 'Film', release_date: '2020-02-03', runtime: 101, vote_average: 7.26, genres: [{ id: 1, name: 'Drama' }] }
		}));
		expect(await cat.detail(999999, 'movie')).toMatchObject({ id: 999999, type: 'movie', name: 'Film', year: 2020, runtimeMin: 101, rating: 7.3, genres: ['Drama'] });
	});

	it('an upstream failure falls back to the demo row, or null for an unknown title', async () => {
		const t = DEMO_TITLES[0];
		const cat = new TmdbCatalog('k', routes({}));
		expect(await cat.detail(t.id, t.type)).toBe(t);
		expect(await cat.detail(999999, 'movie')).toBeNull();
	});
});

describe('TmdbCatalog.search (live)', () => {
	it('drops people from multi-search and encodes the query', async () => {
		let asked = '';
		const cat = new TmdbCatalog('k', (async (url: string) => {
			if (url.includes('/search/')) asked = url;
			return new Response(JSON.stringify({ results: [{ id: 1, media_type: 'person', name: 'P' }, { id: 2, media_type: 'tv', name: 'Show' }] }));
		}) as typeof fetch);
		expect((await cat.search('a&b c')).titles.map((t) => t.id)).toEqual([2]);
		expect(asked).toContain('query=a%26b%20c&api_key=k');
	});

	it('a failed search is an honest empty list, not demo titles', async () => {
		expect(await new TmdbCatalog('k', routes({})).search('x')).toEqual({ titles: [], source: 'tmdb' });
	});
});
