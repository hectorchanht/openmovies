import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleRequest, type D1Like, type Env } from './index';

// Real SQLite, shaped like a database from before users.deleted_at and sessions.created_at.
let sql: DatabaseSync;
let env: Env;

beforeEach(() => {
	sql = new DatabaseSync(':memory:');
	sql.exec(readFileSync('worker/schema.sql', 'utf8'));
	sql.exec('ALTER TABLE users DROP COLUMN deleted_at');
	sql.exec('ALTER TABLE sessions DROP COLUMN created_at');
	sql.exec("INSERT INTO users (id, email, created_at) VALUES ('u1', 'a@b.co', 1)");
	const DB = {
		prepare: (q: string) => ({
			bind: (...v: unknown[]) => ({
				run: async () => sql.prepare(q).run(...(v as SQLInputValue[])),
				first: async () => sql.prepare(q).get(...(v as SQLInputValue[])) ?? null
			})
		})
	} as unknown as D1Like;
	env = { DB };
});
afterEach(() => sql.close());

const health = () => handleRequest(new Request('https://api.test/health'), env);
const columns = () => sql.prepare('PRAGMA table_info(users)').all().map((c) => c.name);

describe('/health brings an older database up to date', () => {
	it('adds the missing columns once, keeps the rows, and reports it', async () => {
		expect(columns()).not.toContain('deleted_at');
		for (let i = 0; i < 2; i++) {
			const r = await health();
			expect(r.status).toBe(200);
			expect(await r.json()).toEqual({ ok: true, service: 'openmovies-api', columns: { 'users.deleted_at': true, 'sessions.created_at': true } });
		}
		expect(columns()).toContain('deleted_at');
		expect(sql.prepare('SELECT id, email, deleted_at FROM users').all().map((r) => ({ ...r }))).toEqual([{ id: 'u1', email: 'a@b.co', deleted_at: null }]);
	});

	it('two requests at once both succeed', async () => {
		expect((await Promise.all([health(), health()])).map((r) => r.status)).toEqual([200, 200]);
	});

	it('is 503 when the column cannot be added, so the deploy rolls back', async () => {
		const { prepare } = env.DB;
		env.DB = { prepare: (q: string) => { if (q.startsWith('ALTER')) throw new Error('not authorized'); return prepare(q); } } as D1Like;
		const r = await health();
		expect(r.status).toBe(503);
		expect(await r.json()).toMatchObject({ ok: false, columns: { 'users.deleted_at': false } });
	});
});
