import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSessionMemo, memoKey, readMemo, resolveSource, writeMemo, RESOLVE_MEMO_TTL_MS } from './resolve';

const NOW = 1_800_000_000_000;
const LS_KEY = 'openmovies:resolve:v1';
const payload = { provider: 'vidlink', embedUrl: 'https://vidlink.pro/movie/1', downloadUrl: null, progressEvents: true, verified: true };
const memory = (init: Record<string, string> = {}) => {
	const map = new Map(Object.entries(init));
	return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
};
const answering = (status: number, body: unknown = {}) =>
	vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

beforeEach(() => clearSessionMemo());

describe('resolve memo: damaged or full storage never stops playback', () => {
	it('corrupt stored JSON is a miss, and the next write repairs it', async () => {
		const storage = memory({ [LS_KEY]: '{nope' });
		const r = await resolveSource('vidfast', { id: 1, type: 'movie' }, { apiBase: '', now: NOW, storage });
		expect(r.embedUrl).toBe('https://vidfast.vc/movie/1');
		clearSessionMemo();
		expect(readMemo(memoKey('vidfast', { id: 1, type: 'movie' }), NOW, storage)?.embedUrl).toBe(r.embedUrl);
	});

	it('a storage that refuses writes still resolves', async () => {
		const storage = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
		const r = await resolveSource('vidfast', { id: 2, type: 'movie' }, { apiBase: '', now: NOW, storage });
		expect(r.embedUrl).toBe('https://vidfast.vc/movie/2');
	});

	it('a write drops expired entries and keeps live ones', () => {
		const storage = memory();
		writeMemo('old', payload, NOW - RESOLVE_MEMO_TTL_MS, RESOLVE_MEMO_TTL_MS, storage);
		writeMemo('live', payload, NOW - 1, RESOLVE_MEMO_TTL_MS, storage);
		writeMemo('new', payload, NOW, RESOLVE_MEMO_TTL_MS, storage);
		expect(Object.keys(JSON.parse(storage.map.get(LS_KEY)!)).sort()).toEqual(['live', 'new']);
	});
});

describe('resolveSource: Worker errors', () => {
	it('a 5xx falls back to the local registry', async () => {
		const r = await resolveSource('vidlink', { id: 3, type: 'movie' }, { apiBase: 'https://api.test', fetchFn: answering(500), now: NOW, storage: memory() });
		expect(r.embedUrl).toContain('vidlink.pro/movie/3');
	});
});
