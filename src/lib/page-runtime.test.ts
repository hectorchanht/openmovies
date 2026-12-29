import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import type { Title } from './types';

/**
 * What the pages DO when they open, not what their source looks like. The suite
 * has no DOM: each page is rendered on the server and its onMount is run by hand,
 * so side effects (redirects, requests, sign-in) are covered. What the page shows
 * after that needs a DOM and is not covered here.
 */
const h = vi.hoisted(() => ({
	mounts: [] as (() => unknown)[],
	page: { params: {} as Record<string, string>, url: new URL('https://x.test/') },
	goto: vi.fn(),
	api: {
		verifyMagicToken: vi.fn(), signInWithGoogle: vi.fn(), fetchGoogleClientId: vi.fn(),
		requestLink: vi.fn(), verifyCode: vi.fn(), trackEvent: vi.fn(), fetchProviderHealth: vi.fn()
	},
	store: {
		signedIn: false, session: null, flight: null,
		personal: { liked: [], watchlist: [], watched: [], downloads: [], resume: {}, flags: { serverSwitched: false } },
		signIn: vi.fn(), clearFlight: vi.fn()
	},
	detail: vi.fn(),
	similar: vi.fn()
}));
vi.mock('svelte', async (original) => ({
	...(await original<typeof import('svelte')>()),
	onMount: (fn: () => unknown) => void h.mounts.push(fn)
}));
vi.mock('$app/state', () => ({ page: h.page }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('$lib/api', () => h.api);
vi.mock('$lib/store.svelte', () => ({ store: h.store }));
vi.mock('$lib/tmdb', async (original) => ({
	...(await original<typeof import('./tmdb')>()),
	TmdbCatalog: class { detail = h.detail; similar = h.similar; }
}));

/** Render the page, then run its own onMount (the first one registered). */
async function open(page: Component): Promise<void> {
	h.mounts.length = 0;
	void render(page).body;
	await h.mounts[0]();
	await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
	vi.clearAllMocks();
	h.store.signedIn = false;
	h.similar.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllGlobals());

describe('/signin/magic: the link in the email', () => {
	const land = async (search: string) => {
		const replace = vi.fn();
		vi.stubGlobal('location', { search, replace });
		await open((await import('../routes/signin/magic/+page.svelte')).default);
		return replace;
	};

	it('redeems the token once, signs in with the session it got, then opens My List', async () => {
		h.api.verifyMagicToken.mockResolvedValue({ email: 'a@b.co', token: 'sess' });
		const replace = await land('?token=abc');
		expect(h.api.verifyMagicToken.mock.calls).toEqual([['abc']]);
		expect(h.store.signIn.mock.calls).toEqual([['a@b.co', 'sess']]);
		expect(replace.mock.calls).toEqual([['/my']]);
		// Leaving before the lists are merged and stored would drop them.
		expect(h.store.signIn.mock.invocationCallOrder[0]).toBeLessThan(replace.mock.invocationCallOrder[0]);
	});

	it('a used or expired link signs nobody in and stays on the page', async () => {
		h.api.verifyMagicToken.mockResolvedValue(null);
		const replace = await land('?token=old');
		expect(h.store.signIn).not.toHaveBeenCalled();
		expect(replace).not.toHaveBeenCalled();
	});

	it('without a token it asks the server nothing', async () => {
		await land('');
		expect(h.api.verifyMagicToken).not.toHaveBeenCalled();
		expect(h.store.signIn).not.toHaveBeenCalled();
	});
});

describe('/signin: Google button', () => {
	type Script = { src?: string; onload?: () => void };
	let scripts: Script[];
	let google: { initialize: ReturnType<typeof vi.fn>; renderButton: ReturnType<typeof vi.fn> };

	const visit = async () => {
		scripts = [];
		google = { initialize: vi.fn(), renderButton: vi.fn() };
		vi.stubGlobal('window', { google: { accounts: { id: google } } });
		vi.stubGlobal('document', {
			createElement: () => ({}),
			getElementById: () => ({}),
			head: { appendChild: (s: Script) => scripts.push(s) }
		});
		await open((await import('../routes/signin/+page.svelte')).default);
	};

	it('loads nothing from Google until a client id is configured', async () => {
		h.api.fetchGoogleClientId.mockResolvedValue(null);
		await visit();
		expect(scripts).toEqual([]);
	});

	it.each([
		['accepted', { email: 'a@b.co', token: 'sess' }, [['a@b.co', 'sess']]],
		['refused', null, []]
	])('a Google token that is %s', async (_, session, signIns) => {
		h.api.fetchGoogleClientId.mockResolvedValue('cid');
		h.api.signInWithGoogle.mockResolvedValue(session);
		await visit();
		expect(scripts.map((s) => s.src)).toEqual(['https://accounts.google.com/gsi/client']);
		scripts[0].onload?.();
		expect(google.renderButton).toHaveBeenCalledTimes(1);
		const { client_id, callback } = google.initialize.mock.calls[0][0];
		expect(client_id).toBe('cid');
		callback({ credential: 'id-token' });
		await new Promise((r) => setTimeout(r, 0));
		expect(h.api.signInWithGoogle.mock.calls).toEqual([['id-token']]);
		expect(h.store.signIn.mock.calls).toEqual(signIns);
	});
});

describe.each([
	['watch', 'play', () => import('../routes/watch/[id]/+page.svelte')],
	['title', 'detail', () => import('../routes/title/[id]/+page.svelte')]
] as const)('/%s/[id]', (route, action, load) => {
	const visit = async (id: string, query = '') => {
		h.page.params = { id };
		h.page.url = new URL(`https://x.test/${route}/${id}${query}`);
		await open((await load()).default as Component);
	};

	it.each(['', '?type=movie'])('a taken-down film (%j) goes to /unavailable and loads nothing', async (query) => {
		await visit('1422041', query);
		expect(h.goto.mock.calls).toEqual([['/unavailable?id=1422041', { replaceState: true }]]);
		expect(h.detail).not.toHaveBeenCalled();
		expect(h.api.trackEvent).not.toHaveBeenCalled();
	});

	it('the series with the same number still opens, and is counted once', async () => {
		h.detail.mockResolvedValue({ id: 1422041, type: 'tv' } as Title);
		await visit('1422041', '?type=tv');
		expect(h.goto).not.toHaveBeenCalled();
		expect(h.detail.mock.calls).toEqual([[1422041, 'tv']]);
		expect(h.api.trackEvent.mock.calls).toEqual([[action, 1422041]]);
	});

	it('a title that cannot be loaded is not counted', async () => {
		h.detail.mockResolvedValue(null);
		await visit('5');
		expect(h.detail.mock.calls).toEqual([[5, 'movie']]);
		expect(h.api.trackEvent).not.toHaveBeenCalled();
	});
});
