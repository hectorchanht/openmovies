import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { handleRequest, type EdgeCacheLike, type Env } from './index';
import { MockD1 } from './test-mock-d1';

/** Worker edges the auth and cache suites skip: CORS, /me/state limits, analytics rows, bad bodies. */
const NOW = Date.UTC(2026, 11, 1);
const setup = (extra: Partial<Env> = {}) => {
	const db = new MockD1();
	return { db, env: { DB: db, ...extra } as Env };
};
const req = (path: string, method = 'GET', body?: string, headers: Record<string, string> = {}) =>
	new Request(`https://api.test${path}`, { method, body, headers: { 'Content-Type': 'application/json', ...headers } });

afterEach(() => vi.unstubAllGlobals());

describe('CORS (default export)', () => {
	const ORIGIN = 'https://openmovies.dawnstudio.app';

	it('preflight answers 204 and allows what the web client sends', async () => {
		const res = await worker.fetch(req('/me/state', 'OPTIONS'), setup().env);
		expect(res.status).toBe(204);
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
		expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
		for (const m of ['GET', 'POST', 'PUT']) expect(res.headers.get('Access-Control-Allow-Methods')).toContain(m);
	});

	it('real answers, errors included, carry the headers and keep status and body', async () => {
		const ok = await worker.fetch(req('/health'), setup().env);
		expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
		expect(ok.status).toBe(200);
		expect(await ok.json()).toMatchObject({ ok: true, service: 'openmovies-api' });
		const denied = await worker.fetch(req('/me/state'), setup().env);
		expect(denied.status).toBe(401);
		expect(denied.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
	});
});

describe('/me/state', () => {
	/** A real D1 session row: the only kind of session the Worker accepts. */
	const signedIn = async (db: MockD1, email: string) => {
		const token = email.length.toString(16).padStart(64, 'a');
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`session:${token}`));
		const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
		db.users.set(email, { id: `id-${email}`, email });
		db.sessions.set(hash, { user_id: `id-${email}`, expires_at: Date.now() + 3_600_000, created_at: Date.now() });
		return { Authorization: `Bearer ${token}` };
	};

	it('a new account reads null, and one account never sees another', async () => {
		const { db, env } = setup();
		const a = await signedIn(db, 'a@b.co');
		const b = await signedIn(db, 'other@b.co');
		expect((await handleRequest(req('/me/state', 'PUT', '{"state":{"liked":[1]}}', a), env)).status).toBe(200);
		expect(await (await handleRequest(req('/me/state', 'GET', undefined, b), env)).json()).toEqual({ state: null });
		expect(await (await handleRequest(req('/me/state', 'GET', undefined, a), env)).json()).toEqual({ state: { liked: [1] } });
	});

	it('a write without a session stores nothing', async () => {
		const { db, env } = setup();
		expect((await handleRequest(req('/me/state', 'PUT', '{"state":{}}'), env)).status).toBe(401);
		expect(db.states.size).toBe(0);
	});

	it('a token without a session row, or past its expiry, is refused', async () => {
		const { db, env } = setup();
		const a = await signedIn(db, 'a@b.co');
		for (const s of db.sessions.values()) s.expires_at = Date.now() - 1;
		for (const h of [a, { Authorization: `Bearer ${'f'.repeat(64)}` }, { Authorization: 'Bearer a@b.co.1.sig' }])
			expect((await handleRequest(req('/me/state', 'GET', undefined, h), env)).status).toBe(401);
	});

	it.each(['{}', '{"state":null}', '{"state":"x"}', 'not json'])('refuses %s and keeps the old state', async (body) => {
		const { db, env } = setup();
		const a = await signedIn(db, 'a@b.co');
		await handleRequest(req('/me/state', 'PUT', '{"state":{"liked":[1]}}', a), env);
		expect((await handleRequest(req('/me/state', 'PUT', body, a), env)).status).toBe(400);
		expect(db.states.get('id-a@b.co')).toBe('{"liked":[1]}');
	});

	it('refuses a state over 200,000 characters (413)', async () => {
		const { db, env } = setup();
		const a = await signedIn(db, 'a@b.co');
		const sized = (n: number) => JSON.stringify({ state: { x: 'a'.repeat(n - '{"x":""}'.length) } });
		expect((await handleRequest(req('/me/state', 'PUT', sized(200_001), a), env)).status).toBe(413);
		expect(db.states.size).toBe(0);
		expect((await handleRequest(req('/me/state', 'PUT', sized(200_000), a), env)).status).toBe(200);
	});
});

describe('/analytics/event', () => {
	it('counts per day, action and title, and stores no caller data', async () => {
		const { db, env } = setup();
		const send = (body: string, now = NOW) => handleRequest(req('/analytics/event', 'POST', body), env, now);
		await send('{"action":"play","titleId":1}');
		await send('{"action":"play","titleId":1}');
		await send('{"action":"play","titleId":1}', NOW + 86_400_000);
		await send('{"action":"search","titleId":"x","email":"a@b.co"}');
		expect(db.events).toEqual([
			{ day: '2026-12-01', action: 'play', title_id: 1, count: 2 },
			{ day: '2026-12-02', action: 'play', title_id: 1, count: 1 },
			{ day: '2026-12-01', action: 'search', title_id: null, count: 1 }
		]);
		expect((await send('not json')).status).toBe(400);
		expect(db.events).toHaveLength(3);
	});
});

describe('auth routes: bad bodies and mail failure', () => {
	it.each(['/auth/request-link', '/auth/verify-token', '/auth/verify-code', '/auth/google'])('%s answers 400 to a missing body', async (path) => {
		const { env } = setup({ RESEND_API_KEY: 'k', GOOGLE_CLIENT_ID: 'cid' });
		for (const body of ['', 'not json', '{}']) expect((await handleRequest(req(path, 'POST', body), env)).status).toBe(400);
	});

	it('a mail provider error is an honest 502', async () => {
		vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
		const { env } = setup({ RESEND_API_KEY: 'k' });
		const res = await handleRequest(req('/auth/request-link', 'POST', '{"email":"a@b.co"}'), env);
		expect(res.status).toBe(502);
		expect(await res.json()).toEqual({ err: 'send-failed' });
	});

	it('/auth/config exposes the client id only', async () => {
		const { env } = setup({ RESEND_API_KEY: 'k', GOOGLE_CLIENT_ID: 'cid' });
		expect(await (await handleRequest(req('/auth/config'), env)).json()).toEqual({ googleClientId: 'cid' });
	});
});

describe('cache failure and bad paths', () => {
	it('a throwing Cache API still resolves', async () => {
		const cache: EdgeCacheLike = {
			match: async () => { throw new Error('down'); },
			put: async () => { throw new Error('down'); },
			delete: async () => false
		};
		const res = await handleRequest(req('/resolve?provider=vidfast&type=tv&id=1399&season=2&episode=3'), setup().env, NOW, { cache });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { embedUrl: string }).embedUrl).toBe('https://vidfast.vc/tv/1399/2/3');
	});

	it('malformed TMDB paths are 400 and never fetched', async () => {
		const fetchFn = vi.fn();
		for (const p of ['/tmdb/person/1', '/tmdb/movie/abc', '/tmdb/movie/1/videos'])
			expect((await handleRequest(req(p), setup({ TMDB_API_KEY: 'k' }).env, NOW, { cache: null, fetchFn })).status).toBe(400);
		expect(fetchFn).not.toHaveBeenCalled();
	});
});
