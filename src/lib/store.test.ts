import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storageKeyFor } from './personal';
import { emptyPersonal, type PersonalState } from './types';

/**
 * The store owns the person's lists: guest -> account merge, persistence,
 * push to the Worker, sign-out. Nothing else tests it, and a mistake here
 * loses user data silently.
 */
const api = vi.hoisted(() => ({
	fetchRemoteState: vi.fn(),
	pushRemoteState: vi.fn(),
	logoutSession: vi.fn()
}));
vi.mock('$app/environment', () => ({ browser: true }));
vi.mock('./api', () => api);

const SESSION_KEY = 'openmovies:session:v1';
let ls: Map<string, string>;

const freshStore = async () => {
	vi.resetModules();
	return (await import('./store.svelte')).store;
};
const state = (p: Partial<PersonalState> = {}): PersonalState => ({ ...emptyPersonal(), ...p });
const saved = (userId: string): PersonalState => JSON.parse(ls.get(storageKeyFor(userId)) ?? 'null');
const movie = (titleId: number, positionSec: number, updatedAt: number) => ({
	titleId, type: 'movie' as const, positionSec, durationSec: 1000, updatedAt
});
const sorted = (l: number[]) => [...l].sort((a, b) => a - b);

beforeEach(() => {
	ls = new Map();
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => ls.get(k) ?? null,
		setItem: (k: string, v: string) => void ls.set(k, v),
		removeItem: (k: string) => void ls.delete(k)
	});
	api.fetchRemoteState.mockReset().mockResolvedValue(emptyPersonal());
	api.pushRemoteState.mockReset().mockResolvedValue(true);
	api.logoutSession.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe('store: load', () => {
	it('starts as guest and reads the guest lists', async () => {
		ls.set(storageKeyFor('guest'), JSON.stringify(state({ liked: [1] })));
		const store = await freshStore();
		store.load();
		expect(store.signedIn).toBe(false);
		expect(store.userId).toBe('guest');
		expect(store.personal.liked).toEqual([1]);
	});

	it('restores a saved session and reads that account, not the guest lists', async () => {
		ls.set(SESSION_KEY, JSON.stringify({ email: 'a@b.co', token: 't' }));
		ls.set(storageKeyFor('guest'), JSON.stringify(state({ liked: [1] })));
		ls.set(storageKeyFor('a@b.co'), JSON.stringify(state({ liked: [2] })));
		const store = await freshStore();
		store.load();
		expect(store.userId).toBe('a@b.co');
		expect(store.personal.liked).toEqual([2]);
	});

	it('a corrupt saved session degrades to guest', async () => {
		ls.set(SESSION_KEY, '{nope');
		const store = await freshStore();
		store.load();
		expect(store.signedIn).toBe(false);
		expect(store.loaded).toBe(true);
	});
});

describe('store: changes', () => {
	it('a guest change is saved on the device and never sent to the server', async () => {
		const store = await freshStore();
		store.load();
		store.toggleLiked(7);
		expect(saved('guest').liked).toEqual([7]);
		expect(api.pushRemoteState).not.toHaveBeenCalled();
	});

	it('a signed-in change is saved under the account and pushed with its token', async () => {
		ls.set(SESSION_KEY, JSON.stringify({ email: 'a@b.co', token: 't' }));
		const store = await freshStore();
		store.load();
		store.toggleWatchlist(9);
		expect(saved('a@b.co').watchlist).toEqual([9]);
		expect(ls.has(storageKeyFor('guest'))).toBe(false);
		expect(api.pushRemoteState).toHaveBeenCalledOnce();
		expect(api.pushRemoteState.mock.calls[0][0]).toBe('t');
		expect(api.pushRemoteState.mock.calls[0][1].watchlist).toEqual([9]);
	});

	it('a resume point at 95% lands the title in Watched', async () => {
		const store = await freshStore();
		store.load();
		store.recordResume(movie(5, 940, 1));
		expect(store.personal.watched).toEqual([]);
		store.recordResume(movie(5, 950, 2));
		expect(store.personal.watched).toEqual([5]);
	});

	it('a blocked localStorage never breaks a change', async () => {
		const store = await freshStore();
		store.load();
		vi.stubGlobal('localStorage', { getItem: () => null, removeItem() {}, setItem() { throw new Error('quota'); } });
		expect(() => store.markWatched(3)).not.toThrow();
		expect(store.personal.watched).toEqual([3]);
	});
});

describe('store: session changes', () => {
	it('sign-in merges guest and account lists without duplicates, saves and pushes the result', async () => {
		ls.set(storageKeyFor('guest'), JSON.stringify(state({
			liked: [1, 2], watchlist: [3], watched: [4], downloads: [5],
			resume: { 'movie:10': movie(10, 100, 1) }, flags: { serverSwitched: true }
		})));
		api.fetchRemoteState.mockResolvedValue(state({
			liked: [2, 20], watchlist: [30], watched: [4], downloads: [50],
			resume: { 'movie:11': movie(11, 200, 1) }
		}));
		const store = await freshStore();
		store.load();
		await store.signIn('a@b.co', 't');
		const p = store.personal;
		expect(sorted(p.liked)).toEqual([1, 2, 20]);
		expect(sorted(p.watchlist)).toEqual([3, 30]);
		expect(p.watched).toEqual([4]);
		expect(sorted(p.downloads)).toEqual([5, 50]);
		expect(Object.keys(p.resume).sort()).toEqual(['movie:10', 'movie:11']);
		expect(p.flags.serverSwitched).toBe(true);
		expect(JSON.parse(ls.get(SESSION_KEY)!)).toEqual({ email: 'a@b.co', token: 't' });
		expect(saved('a@b.co')).toEqual(p);
		expect(api.pushRemoteState).toHaveBeenCalledWith('t', p);
	});

	it('signOut revokes the session, forgets it on the device and returns to the guest lists', async () => {
		ls.set(SESSION_KEY, JSON.stringify({ email: 'a@b.co', token: 't' }));
		ls.set(storageKeyFor('a@b.co'), JSON.stringify(state({ liked: [2] })));
		const store = await freshStore();
		store.load();
		store.signOut();
		expect(api.logoutSession).toHaveBeenCalledWith('t');
		expect(ls.has(SESSION_KEY)).toBe(false);
		expect(store.signedIn).toBe(false);
		expect(store.personal.liked).toEqual([]);
		expect(saved('a@b.co').liked).toEqual([2]);
	});

	it("the on-device 'local' profile has no server session to revoke", async () => {
		const store = await freshStore();
		store.load();
		await store.signIn('local-profile', 'local');
		store.signOut();
		expect(api.logoutSession).not.toHaveBeenCalled();
	});
});

/**
 * KNOWN BUGS (found 2026-12-21, product code not changed). `it.fails` passes
 * while the bug exists and turns red once it is fixed: then drop `.fails`.
 */
describe('store: known bugs', () => {
	it.fails('a failed account read at sign-in must not overwrite the server copy', async () => {
		// fetchRemoteState answers null only on failure (a new account parses to
		// an empty state), yet signIn then PUTs the guest lists over the account.
		api.fetchRemoteState.mockResolvedValue(null);
		const store = await freshStore();
		store.load();
		await store.signIn('a@b.co', 't');
		expect(api.pushRemoteState).not.toHaveBeenCalled();
	});

	it.fails('the newer resume point wins the sign-in merge', async () => {
		ls.set(storageKeyFor('guest'), JSON.stringify(state({ resume: { 'movie:10': movie(10, 800, 2000) } })));
		api.fetchRemoteState.mockResolvedValue(state({ resume: { 'movie:10': movie(10, 100, 1000) } }));
		const store = await freshStore();
		store.load();
		await store.signIn('a@b.co', 't');
		expect(store.personal.resume['movie:10'].positionSec).toBe(800);
	});

	it.fails('a returning signed-in device reads the account before it pushes', async () => {
		// Another device added 99. This device boots from its own old copy and
		// its first change PUTs that whole copy, dropping 99 from the account.
		ls.set(SESSION_KEY, JSON.stringify({ email: 'a@b.co', token: 't' }));
		api.fetchRemoteState.mockResolvedValue(state({ liked: [99] }));
		const store = await freshStore();
		store.load();
		await new Promise((r) => setTimeout(r, 0));
		store.toggleLiked(1);
		await new Promise((r) => setTimeout(r, 0));
		expect(api.pushRemoteState.mock.lastCall?.[1].liked).toContain(99);
	});
});
