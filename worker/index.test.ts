import { describe, expect, it } from 'vitest';
import { handleRequest, makeToken, readToken, LEGACY_GRACE_UNTIL_MS, type Env } from './index';
import { MockD1 } from './test-mock-d1';

const NOW = 1_800_000_000_000;
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
	new Request(`https://api.test${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Stub the Resend call the lib's mailer makes; capture the last email it built. */
function stubMailer() {
	const realFetch = globalThis.fetch;
	const box: { mail: { subject: string; html: string; text: string } | null } = { mail: null };
	globalThis.fetch = (async (_url: string, init: { body: string }) => {
		box.mail = JSON.parse(init.body) as { subject: string; html: string; text: string };
		return new Response('{}', { status: 200 });
	}) as typeof fetch;
	return {
		box,
		code: () => /Sign-in code: (\d{6})/.exec(box.mail?.text ?? '')?.[1] ?? '',
		token: () => /token=([0-9a-f]{64})/.exec(box.mail?.text ?? '')?.[1] ?? '',
		restore: () => { globalThis.fetch = realFetch; }
	};
}

const mailEnv = (db: MockD1): Env => ({ DB: db, AUTH_SECRET: 'test-secret', RESEND_API_KEY: 'rk_test' });

describe('openmovies-api', () => {
	it('health + 404', async () => {
		const env: Env = { DB: new MockD1(), AUTH_SECRET: 's' };
		expect((await handleRequest(new Request('https://api.test/health'), env, NOW)).status).toBe(200);
		expect((await handleRequest(new Request('https://api.test/nope'), env, NOW)).status).toBe(404);
	});

	it('the retired hand-rolled code endpoints are gone (404)', async () => {
		const env = mailEnv(new MockD1());
		expect((await handleRequest(post('/auth/request-code', { email: 'a@b.co' }), env)).status).toBe(404);
		expect((await handleRequest(post('/auth/verify', { email: 'a@b.co', code: '123456' }), env)).status).toBe(404);
	});

	it('request-link without a mail key is an honest 501, and bad emails 400', async () => {
		const env: Env = { DB: new MockD1(), AUTH_SECRET: 's' };
		expect((await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env)).status).toBe(501);
		expect((await handleRequest(post('/auth/request-link', { email: 'nope' }), env)).status).toBe(400);
	});

	it('link+code flow: one email carries both credentials; the code redeems and syncs state', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			expect((await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env)).status).toBe(200);
			// The united template: subject carries the code; text carries code + link.
			expect(m.box.mail?.subject).toBe(`Use code ${m.code()} to sign in to OpenMovies`);
			expect(m.code()).toMatch(/^\d{6}$/);
			expect(m.token()).toMatch(/^[0-9a-f]{64}$/);
			expect(m.box.mail?.html).toContain('/signin/magic?token=');
			// One intent row, code stored only as a hash.
			expect(db.magicTokens).toHaveLength(1);
			expect(db.magicTokens[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
			expect(db.magicTokens[0].code_hash).not.toContain(m.code());

			// Wrong code -> 401 invalid-code, and it burns an attempt.
			const wrong = await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() === '000000' ? '111111' : '000000' }), env);
			expect(wrong.status).toBe(401);
			expect(((await wrong.json()) as { err: string }).err).toBe('invalid-code');
			expect(db.magicTokens[0].code_attempts).toBe(1);

			// Right code -> session {user, token}; the session syncs /me/state.
			const ok = await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() }), env);
			expect(ok.status).toBe(200);
			const { user, token } = (await ok.json()) as { user: { email: string }; token: string };
			expect(user.email).toBe('a@b.co');
			expect(token).toMatch(/^[0-9a-f]{64}$/);
			const state = { liked: [27205], watchlist: [], watched: [], resume: {}, flags: { serverSwitched: false } };
			const put = new Request('https://api.test/me/state', { method: 'PUT', headers: { ...bearer(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ state }) });
			expect((await handleRequest(put, env)).status).toBe(200);
			const got = await handleRequest(new Request('https://api.test/me/state', { headers: bearer(token) }), env);
			expect(((await got.json()) as { state: { liked: number[] } }).state.liked).toEqual([27205]);

			// Mutual burn: the link from the SAME email is dead now.
			const linkTry = await handleRequest(post('/auth/verify-token', { token: m.token() }), env);
			expect(linkTry.status).toBe(401);
		} finally {
			m.restore();
		}
	});

	it('mutual burn, other direction: redeeming the link kills the code, and the token is single-use', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			expect((await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env)).status).toBe(200);
			const ok = await handleRequest(post('/auth/verify-token', { token: m.token() }), env);
			expect(ok.status).toBe(200);
			const { user } = (await ok.json()) as { user: { email: string } };
			expect(user.email).toBe('a@b.co');
			// Code from the same intent -> refused; link again -> refused.
			expect((await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() }), env)).status).toBe(401);
			expect((await handleRequest(post('/auth/verify-token', { token: m.token() }), env)).status).toBe(401);
			// A garbage token shape is refused without touching D1 semantics.
			expect((await handleRequest(post('/auth/verify-token', { token: 'not-a-token' }), env)).status).toBe(401);
		} finally {
			m.restore();
		}
	});

	it('the code dies after 5 wrong attempts — even the right code is then refused', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			expect((await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env)).status).toBe(200);
			const wrongCode = m.code() === '000000' ? '111111' : '000000';
			for (let i = 0; i < 5; i++) {
				expect((await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: wrongCode }), env)).status).toBe(401);
			}
			expect(db.magicTokens[0].code_attempts).toBe(5);
			const res = await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() }), env);
			expect(res.status).toBe(401);
			expect(((await res.json()) as { err: string }).err).toBe('too-many-attempts');
		} finally {
			m.restore();
		}
	});

	it('link and code both die at the 15-minute expiry', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			expect((await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env)).status).toBe(200);
			// Minted intent lives 15 minutes (lib default), not the legacy 10.
			expect(db.magicTokens[0].expires_at - Date.now()).toBeGreaterThan(14 * 60 * 1000);
			expect(db.magicTokens[0].expires_at - Date.now()).toBeLessThanOrEqual(15 * 60 * 1000 + 5000);
			db.magicTokens[0].expires_at = Date.now() - 1;
			expect((await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() }), env)).status).toBe(401);
			expect((await handleRequest(post('/auth/verify-token', { token: m.token() }), env)).status).toBe(401);
		} finally {
			m.restore();
		}
	});

	it('request-link is rate limited at 3 per email per 10 minutes (429)', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			for (let i = 0; i < 3; i++) {
				expect((await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env)).status).toBe(200);
			}
			const fourth = await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env);
			expect(fourth.status).toBe(429);
			expect(((await fourth.json()) as { err: string }).err).toBe('rate-limited');
			// A different email is a different bucket.
			expect((await handleRequest(post('/auth/request-link', { email: 'c@d.co' }), env)).status).toBe(200);
		} finally {
			m.restore();
		}
	});

	it('logout revokes the D1 session: /auth/session and /me/state both go signed-out', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env);
			const ok = await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() }), env);
			const { token } = (await ok.json()) as { token: string };

			const sess = await handleRequest(new Request('https://api.test/auth/session', { headers: bearer(token) }), env);
			expect(((await sess.json()) as { user: { email: string } | null }).user?.email).toBe('a@b.co');
			expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(token) }), env)).status).toBe(200);

			expect((await handleRequest(post('/auth/logout', {}, bearer(token)), env)).status).toBe(200);
			expect(db.sessions.size).toBe(0);
			const sess2 = await handleRequest(new Request('https://api.test/auth/session', { headers: bearer(token) }), env);
			expect(((await sess2.json()) as { user: unknown }).user).toBeNull();
			expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(token) }), env)).status).toBe(401);
		} finally {
			m.restore();
		}
	});

	it('soft delete: a closed account (users.deleted_at set) is signed-out everywhere, and its row is kept', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env);
			const ok = await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() }), env);
			const { token } = (await ok.json()) as { token: string };
			expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(token) }), env)).status).toBe(200);

			// Close the account the soft way: UPDATE users SET deleted_at = ?.
			db.users.get('a@b.co')!.deleted_at = NOW;
			const sess = await handleRequest(new Request('https://api.test/auth/session', { headers: bearer(token) }), env);
			expect(((await sess.json()) as { user: unknown }).user).toBeNull();
			expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(token) }), env)).status).toBe(401);
			// Recoverable: the row is still there; clearing deleted_at restores the session.
			expect(db.users.has('a@b.co')).toBe(true);
			db.users.get('a@b.co')!.deleted_at = null;
			expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(token) }), env)).status).toBe(200);
		} finally {
			m.restore();
		}
	});

	it('soft delete: signing in again after closing opens a new account and keeps the old row', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			const signIn = async () => {
				await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env);
				const r = await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() }), env);
				return ((await r.json()) as { token: string }).token;
			};
			const user = async (token: string) =>
				((await (await handleRequest(new Request('https://api.test/auth/session', { headers: bearer(token) }), env)).json()) as { user: { email: string } | null }).user;
			const oldToken = await signIn();
			const old = db.users.get('a@b.co')!;
			old.deleted_at = NOW;

			const newToken = await signIn();
			expect((await user(newToken))?.email).toBe('a@b.co');
			expect(await user(oldToken)).toBeNull();
			expect(db.users.get('a@b.co')!.id).not.toBe(old.id);
			expect(db.users.get(`deleted:${old.id}:a@b.co`)).toBe(old);
		} finally {
			m.restore();
		}
	});

	it('soft delete: a D1 without users.deleted_at keeps people signed in; any other D1 error does not', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			await handleRequest(post('/auth/request-link', { email: 'a@b.co' }), env);
			const ok = await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: m.code() }), env);
			const { token } = (await ok.json()) as { token: string };
			const failing = (message: string): Env => ({
				...env,
				DB: { prepare: (sql) => { if (sql.includes('deleted_at')) throw new Error(message); return db.prepare(sql); } }
			});
			const user = async (e: Env) =>
				((await (await handleRequest(new Request('https://api.test/auth/session', { headers: bearer(token) }), e)).json()) as { user: { email: string } | null }).user;
			expect((await user(failing('D1_ERROR: no such column: u.deleted_at at offset 118: SQLITE_ERROR')))?.email).toBe('a@b.co');
			expect(await user(failing('D1_ERROR: database is locked'))).toBeNull();
		} finally {
			m.restore();
		}
	});

	it('/auth/session without a token is the signed-out shape, and /auth/google is typed not-configured', async () => {
		const env = mailEnv(new MockD1());
		const sess = await handleRequest(new Request('https://api.test/auth/session'), env);
		expect(sess.status).toBe(200);
		expect(((await sess.json()) as { user: unknown }).user).toBeNull();
		const g = await handleRequest(post('/auth/google', { idToken: 'whatever' }), env);
		expect(g.status).toBe(501);
		expect(((await g.json()) as { err: string }).err).toBe('not-configured');
		const cfg = await handleRequest(new Request('https://api.test/auth/config'), env);
		expect(((await cfg.json()) as { googleClientId: unknown }).googleClientId).toBeNull();
	});

	it('the /api/auth/* aliases DawnAuthClient speaks run the same flows', async () => {
		const db = new MockD1();
		const env = mailEnv(db);
		const m = stubMailer();
		try {
			expect((await handleRequest(post('/api/auth/magic-link', { email: 'a@b.co' }), env)).status).toBe(200);
			const ok = await handleRequest(post('/api/auth/verify-code', { email: 'a@b.co', code: m.code() }), env);
			expect(ok.status).toBe(200);
			const { token } = (await ok.json()) as { token: string };
			const sess = await handleRequest(new Request('https://api.test/api/auth/session', { headers: bearer(token) }), env);
			expect(((await sess.json()) as { user: { email: string } | null }).user?.email).toBe('a@b.co');
		} finally {
			m.restore();
		}
	});

	it('legacy grace: /me/state accepts a pre-retrofit HMAC token, refuses it once expired, and refuses everything after the grace deadline', async () => {
		const db = new MockD1();
		// Every pre-retrofit account was backfilled with id = email.
		db.users.set('a@b.co', { id: 'a@b.co', email: 'a@b.co' });
		const env: Env = { DB: db, AUTH_SECRET: 's' };
		const inGrace = LEGACY_GRACE_UNTIL_MS - 24 * 3600 * 1000; // fixed: the real clock is past the deadline
		const legacy = await makeToken('s', 'a@b.co', inGrace);
		expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(legacy) }), env, inGrace)).status).toBe(200);
		// Expired legacy token (minted 31 days ago) -> 401 inside the window too.
		const stale = await makeToken('s', 'a@b.co', inGrace - 31 * 24 * 3600 * 1000);
		expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(stale) }), env, inGrace)).status).toBe(401);
		// A token whose own expiry runs past the deadline still dies AT the deadline.
		const longLived = await makeToken('s', 'a@b.co', LEGACY_GRACE_UNTIL_MS);
		expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(longLived) }), env, LEGACY_GRACE_UNTIL_MS + 1000)).status).toBe(401);
		// Tampered legacy token -> 401.
		expect((await handleRequest(new Request('https://api.test/me/state', { headers: bearer(`${legacy}x`) }), env, inGrace)).status).toBe(401);
	});

	it('legacy token helpers: tokens expire; analytics validate actions', async () => {
		const env: Env = { DB: new MockD1(), AUTH_SECRET: 's' };
		const t = await makeToken('s', 'a@b.co', NOW);
		expect(await readToken('s', t, NOW + 1000)).toBe('a@b.co');
		expect(await readToken('s', t, NOW + 31 * 24 * 3600 * 1000)).toBeNull();
		expect((await handleRequest(post('/analytics/event', { action: 'play', titleId: 1 }), env, NOW)).status).toBe(200);
		expect((await handleRequest(post('/analytics/event', { action: 'hack' }), env, NOW)).status).toBe(400);
	});
});
