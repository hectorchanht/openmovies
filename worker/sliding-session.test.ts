import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type D1Like, type Env } from './index';

// The bearer sessions of OpenMovies slide on use (@dawn-studio/auth 0.5.0), on real SQLite.
const DAY = 86_400_000;
const T0 = Date.UTC(2027, 0, 1);
const TOKEN = 'a'.repeat(64);
let sql: DatabaseSync;
let env: Env;

beforeEach(async () => {
	vi.useFakeTimers({ now: T0 });
	sql = new DatabaseSync(':memory:');
	sql.exec(readFileSync('worker/schema.sql', 'utf8'));
	const DB = {
		prepare: (q: string) => ({
			bind: (...v: unknown[]) => ({
				run: async () => sql.prepare(q).run(...(v as SQLInputValue[])),
				first: async () => sql.prepare(q).get(...(v as SQLInputValue[])) ?? null
			})
		})
	} as unknown as D1Like;
	env = { DB };
	const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('session:' + TOKEN))).toString('hex');
	sql.exec("INSERT INTO users (id, email, created_at) VALUES ('u1', 'a@b.co', 1)");
	// A row from before the column was used: created_at is NULL.
	sql.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hash, 'u1', T0 + 30 * DAY);
});
afterEach(() => { sql.close(); vi.useRealTimers(); });

const signedIn = async (day: number, path = '/auth/session') => {
	vi.setSystemTime(T0 + day * DAY);
	const r = await handleRequest(new Request(`https://api.test${path}`, { headers: { Authorization: `Bearer ${TOKEN}` } }), env);
	return path === '/me/state' ? r.status === 200 : ((await r.json()) as { user: unknown }).user !== null;
};

describe('sliding sessions', () => {
	it('someone who watches every few weeks is not asked for a new code until day 180', async () => {
		for (const day of [20, 45, 70, 95, 120, 145, 170, 179]) expect(await signedIn(day), `day ${day}`).toBe(true);
		expect(await signedIn(180)).toBe(false);
	});

	it('syncing alone keeps the session alive', async () => {
		expect(await signedIn(20, '/me/state')).toBe(true);
		expect(await signedIn(45)).toBe(true);
	});

	it('an unused session still ends on day 30', async () => {
		expect(await signedIn(30)).toBe(false);
	});
});
