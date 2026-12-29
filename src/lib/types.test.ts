import { describe, expect, it } from 'vitest';
import { achievementsFor, emptyPersonal, progressOf, resumeKey } from './types';

const entry = (positionSec: number, durationSec: number) => ({ titleId: 1, type: 'movie' as const, positionSec, durationSec, updatedAt: 0 });

describe('resumeKey', () => {
	it('separates episodes, and movies from tv with the same id', () => {
		expect(resumeKey({ type: 'movie', id: 1 })).toBe('movie:1');
		expect(resumeKey({ type: 'tv', id: 1, season: 1, episode: 2 })).toBe('tv:1:1:2');
		expect(resumeKey({ type: 'tv', id: 1, season: 0, episode: 0 })).toBe('tv:1:0:0');
		expect(resumeKey({ type: 'tv', id: 1 })).toBe('tv:1');
	});
});

describe('progressOf', () => {
	it('is clamped to 0..1, and 0 when the duration is unknown', () => {
		expect(progressOf(entry(50, 100))).toBe(0.5);
		expect(progressOf(entry(150, 100))).toBe(1);
		expect(progressOf(entry(-5, 100))).toBe(0);
		expect(progressOf(entry(50, 0))).toBe(0);
	});
});

describe('achievementsFor', () => {
	const earned = (s: Parameters<typeof achievementsFor>[0]) => achievementsFor(s).filter((a) => a.earned).map((a) => a.id);

	it('a new account has none', () => {
		expect(earned(emptyPersonal())).toEqual([]);
	});

	it('each unlocks exactly at its threshold', () => {
		const s = emptyPersonal();
		expect(earned({ ...s, watched: [1] })).toEqual(['first-play']);
		expect(earned({ ...s, resume: { a: entry(49, 100) } })).toEqual(['first-play']);
		expect(earned({ ...s, resume: { a: entry(50, 100) } })).toEqual(['first-play', 'resume-master']);
		expect(earned({ ...s, watchlist: [1, 2] })).toEqual([]);
		expect(earned({ ...s, watchlist: [1, 2, 3], liked: [1, 2, 3, 4, 5], flags: { serverSwitched: true } })).toEqual(['server-switcher', 'collector', 'critic']);
	});
});
