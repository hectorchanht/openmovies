import { describe, expect, it } from 'vitest';
import { BUILTIN_TRACKS, searchSubtitles } from './subtitles';

const opts = { tmdbId: 1399, type: 'tv' as const, season: 1, episode: 2, lang: 'en' };
const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

describe('searchSubtitles with a key', () => {
	it('sends the key as a header, never in the URL, and maps the tracks', async () => {
		let seen: { url: string; init?: RequestInit } | undefined;
		const tracks = await searchSubtitles(opts, 'test-key', (async (url: string, init?: RequestInit) => {
			seen = { url, init };
			return new Response(JSON.stringify({ data: [{ attributes: { language: 'fr', files: [{ link: 'https://s/1' }] } }, {}] }));
		}) as typeof fetch);
		expect(seen!.url).toContain('season_number=1&episode_number=2&languages=en');
		expect(seen!.url).not.toContain('test-key');
		expect((seen!.init!.headers as Record<string, string>)['Api-Key']).toBe('test-key');
		expect(tracks).toEqual([
			BUILTIN_TRACKS[0],
			{ lang: 'fr', label: 'FR (OpenSubtitles)', source: 'opensubtitles', url: 'https://s/1' },
			{ lang: 'en', label: 'EN (OpenSubtitles)', source: 'opensubtitles', url: undefined }
		]);
	});

	it('keeps at most 12 results', async () => {
		const data = Array.from({ length: 30 }, () => ({ attributes: { language: 'de' } }));
		expect(await searchSubtitles(opts, 'k', answer({ data }))).toHaveLength(13);
	});

	it('an error, an empty result or no network gives the built-in tracks', async () => {
		const offline = (async () => { throw new Error('offline'); }) as typeof fetch;
		expect(await searchSubtitles(opts, 'k', answer({}, 500))).toBe(BUILTIN_TRACKS);
		expect(await searchSubtitles(opts, 'k', answer({ data: [] }))).toBe(BUILTIN_TRACKS);
		expect(await searchSubtitles(opts, 'k', offline)).toBe(BUILTIN_TRACKS);
	});
});
