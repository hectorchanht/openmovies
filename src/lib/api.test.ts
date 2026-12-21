import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import viteConfig from '../../vite.config';
import { emptyPersonal } from './types';

/**
 * The wire layer to the API Worker: every call is best-effort and never throws.
 * vitest cannot stub the env read in api.ts (a cast hides it from the env
 * plugin), so the module is built for real with this repo's own envPrefix.
 * That also guards the 2026-11-18 incident: a bundle that lost PUBLIC_API_BASE.
 */
const BASE = 'https://api.test';
const TOKEN = 'a'.repeat(64);
let ls: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;
const bundles: Record<string, string> = {};
let copies = 0;

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function bundle(base: string): Promise<string> {
	vi.stubEnv('PUBLIC_API_BASE', base);
	const out = await build({
		configFile: false,
		envFile: false,
		logLevel: 'silent',
		envPrefix: viteConfig.envPrefix,
		build: { write: false, minify: false, lib: { entry: fileURLToPath(new URL('./api.ts', import.meta.url)), formats: ['es'] } }
	});
	vi.unstubAllEnvs();
	return (out as { output: { code: string }[] }[])[0].output[0].code;
}

/** A fresh copy per call: the auth client is a module singleton. */
const load = (base = BASE): Promise<typeof import('./api')> => {
	const code = `${bundles[base]}\n// copy ${copies++}`;
	return import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
};

beforeAll(async () => {
	for (const base of [BASE, '']) bundles[base] = await bundle(base);
}, 60_000);

beforeEach(() => {
	ls = new Map();
	fetchMock = vi.fn(async () => reply({ ok: true }));
	vi.stubGlobal('fetch', fetchMock);
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => ls.get(k) ?? null,
		setItem: (k: string, v: string) => void ls.set(k, v),
		removeItem: (k: string) => void ls.delete(k)
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('api: not configured', () => {
	it('answers the signed-out / empty shape and makes no request', async () => {
		const api = await load('');
		expect(api.apiConfigured()).toBe(false);
		expect(await api.requestLink('a@b.co')).toEqual({ ok: false, reason: 'not-configured' });
		expect(await api.verifyCode('a@b.co', '123456')).toBeNull();
		expect(await api.verifyMagicToken(TOKEN)).toBeNull();
		expect(await api.signInWithGoogle('id')).toBeNull();
		expect(await api.fetchGoogleClientId()).toBeNull();
		expect(await api.fetchRemoteState('t')).toBeNull();
		expect(await api.pushRemoteState('t', emptyPersonal())).toBe(false);
		expect(await api.fetchProviderHealth()).toBeNull();
		api.trackEvent('play', 1);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('api: sign-in', () => {
	it.each([
		[200, {}, { ok: true }],
		[429, { err: 'rate-limited' }, { ok: false, reason: 'rate-limited' }],
		[501, { err: 'not-configured' }, { ok: false, reason: 'mail-not-configured' }],
		[502, { err: 'send-failed' }, { ok: false, reason: 'error' }]
	])('requestLink maps HTTP %i to its result', async (status, body, want) => {
		const api = await load();
		fetchMock.mockImplementation(async () => reply(body, status));
		expect(await api.requestLink('a@b.co')).toEqual(want);
	});

	it('verifyCode returns the session and keeps the bearer', async () => {
		const api = await load();
		fetchMock.mockImplementation(async () => reply({ user: { id: 'u', email: 'a@b.co' }, token: TOKEN, scheme: null }));
		expect(await api.verifyCode('A@b.co ', '123456')).toEqual({ token: TOKEN, email: 'a@b.co' });
		expect(ls.get(api.AUTH_TOKEN_KEY)).toContain(TOKEN);
	});

	it('verifyMagicToken returns the session', async () => {
		const api = await load();
		fetchMock.mockImplementation(async () => reply({ user: { id: 'u', email: 'a@b.co' }, token: TOKEN, scheme: null }));
		expect(await api.verifyMagicToken(TOKEN)).toEqual({ token: TOKEN, email: 'a@b.co' });
	});

	it('a refused code or link is null, and stores nothing', async () => {
		const api = await load();
		fetchMock.mockImplementation(async () => reply({ err: 'invalid-code' }, 401));
		expect(await api.verifyCode('a@b.co', '000000')).toBeNull();
		expect(await api.verifyMagicToken(TOKEN)).toBeNull();
		expect(ls.size).toBe(0);
	});

	it.each([['cid', 'cid'], [null, null], ['', null]])('fetchGoogleClientId: %j gives %j', async (googleClientId, want) => {
		const api = await load();
		fetchMock.mockImplementation(async () => reply({ googleClientId }));
		expect(await api.fetchGoogleClientId()).toBe(want);
	});

	it('logoutSession sends the bearer, and drops it locally even when the network is down', async () => {
		const api = await load();
		ls.set(api.AUTH_TOKEN_KEY, '{"token":"t"}');
		fetchMock.mockRejectedValue(new Error('offline'));
		await api.logoutSession('t');
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe(`${BASE}/auth/logout`);
		expect(init.headers.Authorization).toBe('Bearer t');
		expect(ls.has(api.AUTH_TOKEN_KEY)).toBe(false);
	});
});

describe('api: state, health, analytics', () => {
	it('fetchRemoteState sanitises the payload; a new account is empty, a failure is null', async () => {
		const api = await load();
		fetchMock.mockImplementation(async () => reply({ state: { liked: [1, 'x'], evil: true } }));
		expect(await api.fetchRemoteState('t')).toEqual({ ...emptyPersonal(), liked: [1] });
		fetchMock.mockImplementation(async () => reply({ state: null }));
		expect(await api.fetchRemoteState('t')).toEqual(emptyPersonal());
		fetchMock.mockImplementation(async () => reply({ error: 'unauthorized' }, 401));
		expect(await api.fetchRemoteState('t')).toBeNull();
		fetchMock.mockImplementation(async () => new Response('<html>'));
		expect(await api.fetchRemoteState('t')).toBeNull();
	});

	it('pushRemoteState PUTs {state} with the bearer and reports the outcome', async () => {
		const api = await load();
		const state = { ...emptyPersonal(), liked: [1] };
		expect(await api.pushRemoteState('t', state)).toBe(true);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe(`${BASE}/me/state`);
		expect(init.method).toBe('PUT');
		expect(init.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer t' });
		expect(JSON.parse(init.body)).toEqual({ state });
		fetchMock.mockRejectedValue(new Error('offline'));
		expect(await api.pushRemoteState('t', state)).toBe(false);
	});

	it('provider health is null on failure', async () => {
		const api = await load();
		fetchMock.mockImplementation(async () => reply({ providers: [{ id: 'demo', ok: true, status: 200, latencyMs: 0 }] }));
		expect(await api.fetchProviderHealth()).toHaveLength(1);
		fetchMock.mockImplementation(async () => reply({}, 500));
		expect(await api.fetchProviderHealth()).toBeNull();
	});

	it('analytics carry the action and title id only: no bearer, no user', async () => {
		const api = await load();
		ls.set(api.AUTH_TOKEN_KEY, '{"token":"t"}');
		api.trackEvent('play', 27205);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe(`${BASE}/analytics/event`);
		expect(JSON.parse(init.body)).toEqual({ action: 'play', titleId: 27205 });
		expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
	});
});
