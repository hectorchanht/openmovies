import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { handleRequest, resolvePayloadFor, SERVER_PROVIDERS, type Env } from './index';
import { MockD1 } from './test-mock-d1';
import { PROVIDERS } from '../src/lib/providers';

/** Who may sign in, and where the sign-in email sends them. The Worker's own wiring, with real RS256 tokens. */
const CLIENT_ID = 'openmovies.apps.googleusercontent.com';
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
	new Request(`https://api.test${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });
const b64url = (b: string | ArrayBuffer) => Buffer.from(b as string).toString('base64url');

afterEach(() => vi.unstubAllGlobals());

describe('/auth/google', () => {
	let google: CryptoKeyPair;
	let stranger: CryptoKeyPair;
	let jwks: { keys: JsonWebKey[] };

	beforeAll(async () => {
		const alg = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
		const pair = () => crypto.subtle.generateKey(alg, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;
		google = await pair();
		stranger = await pair();
		jwks = { keys: [{ ...(await crypto.subtle.exportKey('jwk', google.publicKey)), kid: 'k1' } as JsonWebKey] };
	});

	const idToken = async (claims: Record<string, unknown> = {}, signer = google) => {
		const head = b64url(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
		const body = b64url(JSON.stringify({
			iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600,
			email: 'g@b.co', email_verified: true, ...claims
		}));
		const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signer.privateKey, new TextEncoder().encode(`${head}.${body}`));
		return `${head}.${body}.${b64url(sig)}`;
	};
	const setup = () => {
		vi.stubGlobal('fetch', async () => new Response(JSON.stringify(jwks), { status: 200 }));
		const db = new MockD1();
		return { db, env: { DB: db, GOOGLE_CLIENT_ID: CLIENT_ID } as Env };
	};

	it('a valid token signs in, and the session it returns opens /me/state', async () => {
		const { env } = setup();
		const res = await handleRequest(post('/auth/google', { idToken: await idToken() }), env);
		expect(res.status).toBe(200);
		const { user, token } = (await res.json()) as { user: { email: string }; token: string };
		expect(user.email).toBe('g@b.co');
		const state = await handleRequest(new Request('https://api.test/me/state', { headers: { Authorization: `Bearer ${token}` } }), env);
		expect(state.status).toBe(200);
	});

	it.each([
		['minted for another app', { aud: 'other-app' }],
		['with an unverified email', { email_verified: false }],
		['that expired', { exp: 1 }],
		['from another issuer', { iss: 'https://evil.example' }]
	])('a token %s is a 401 and creates no account', async (_, claims) => {
		const { db, env } = setup();
		const res = await handleRequest(post('/auth/google', { idToken: await idToken(claims) }), env);
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({ err: 'invalid-token' });
		expect(db.users.size + db.sessions.size).toBe(0);
	});

	it('a token signed by someone else is a 401 and creates no account', async () => {
		const { db, env } = setup();
		const res = await handleRequest(post('/auth/google', { idToken: await idToken({}, stranger) }), env);
		expect(res.status).toBe(401);
		expect(db.users.size + db.sessions.size).toBe(0);
	});

	it('repeated attempts from one address end in 429', async () => {
		const { env } = setup();
		const statuses: number[] = [];
		for (let i = 0; i < 200 && statuses.at(-1) !== 429; i++)
			statuses.push((await handleRequest(post('/auth/google', { idToken: 'a.b.c' }, { 'CF-Connecting-IP': '203.0.113.9' }), env)).status);
		expect(statuses[0]).toBe(401);
		expect(statuses.at(-1)).toBe(429);
	});
});

describe('/auth/verify-code', () => {
	it('guessing codes for one email ends in 429', async () => {
		const env = { DB: new MockD1() } as Env;
		const statuses: number[] = [];
		for (let i = 0; i < 200 && statuses.at(-1) !== 429; i++)
			statuses.push((await handleRequest(post('/auth/verify-code', { email: 'a@b.co', code: '000000' }), env)).status);
		expect(statuses[0]).toBe(401);
		expect(statuses.at(-1)).toBe(429);
	});
});

describe('/auth/request-link: where the emailed link points', () => {
	const linkFor = async (headers: Record<string, string>) => {
		let text = '';
		vi.stubGlobal('fetch', async (_: string, init: { body: string }) => {
			text = (JSON.parse(init.body) as { text: string }).text;
			return new Response('{}', { status: 200 });
		});
		const env = { DB: new MockD1(), RESEND_API_KEY: 'k' } as Env;
		const res = await handleRequest(post('/auth/request-link', { email: 'a@b.co' }, headers), env);
		const link = /https?:\/\/\S+\/signin\/magic\?token=\S+/.exec(text)?.[0];
		return { status: res.status, host: link ? new URL(link).host : null };
	};

	it('goes to the website, never to the API origin', async () => {
		expect(await linkFor({})).toEqual({ status: 200, host: 'openmovies.dawnstudio.app' });
		expect(await linkFor({ Origin: 'https://openmovies.dawnstudio.app' })).toEqual({ status: 200, host: 'openmovies.dawnstudio.app' });
	});
});

describe('server and client provider registries', () => {
	it('list the same servers in the same order with the same URLs and facts', () => {
		expect(SERVER_PROVIDERS.map((p) => p.id)).toEqual(PROVIDERS.map((p) => p.id));
		for (const p of PROVIDERS) {
			for (const t of [{ type: 'movie' as const, id: 27205 }, { type: 'tv' as const, id: 1396 }]) {
				const target = { ...t, season: 2, episode: 3 };
				expect(resolvePayloadFor({ provider: p.id, ...target })).toEqual({
					provider: p.id,
					label: p.label,
					embedUrl: p.build(target),
					downloadUrl: p.buildDownload ? p.buildDownload(target) : null,
					capabilities: p.capabilities,
					progressEvents: p.progressEvents,
					verified: p.verified
				});
			}
		}
	});
});
