import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleRequest, type D1Like, type Env } from './index';

// Real SQLite with the real schema: the rule under test lives in the SQL.
const EMAIL = 'a@b.co';
let sql: DatabaseSync;
let env: Env;
let mail = '';
const realFetch = globalThis.fetch;

beforeEach(() => {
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
	env = { DB, AUTH_SECRET: 's', RESEND_API_KEY: 'rk_test' };
	globalThis.fetch = (async (_url: string, init: { body: string }) => {
		mail = (JSON.parse(init.body) as { text: string }).text;
		return new Response('{}', { status: 200 });
	}) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; sql.close(); });

const call = (path: string, method: string, body?: unknown, token = '') =>
	handleRequest(new Request(`https://api.test${path}`, {
		method,
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
		body: body === undefined ? undefined : JSON.stringify(body)
	}), env);
async function signIn(): Promise<string> {
	await call('/auth/request-link', 'POST', { email: EMAIL });
	const code = /Sign-in code: (\d{6})/.exec(mail)?.[1];
	const r = await call('/auth/verify-code', 'POST', { email: EMAIL, code });
	expect(r.status).toBe(200);
	return ((await r.json()) as { token: string }).token;
}
const read = async (token: string) => ((await (await call('/me/state', 'GET', undefined, token)).json()) as { state: unknown }).state;
const write = async (token: string, state: unknown) => expect((await call('/me/state', 'PUT', { state }, token)).status).toBe(200);
const closeAccount = () => sql.prepare('UPDATE users SET deleted_at = 1 WHERE email = ?').run(EMAIL);
const storedUnder = (key: string, state: unknown) =>
	sql.prepare('INSERT INTO states (email, state, updated_at) VALUES (?, ?, 1)').run(key, JSON.stringify(state));
const rows = () => sql.prepare('SELECT state FROM states').all().map((r) => JSON.parse(r.state as string));

const OLD = { liked: [1] }, NEW = { liked: [2] };

describe('/me/state belongs to the account, not the address', () => {
	it('an account opened after closing one starts empty, and the old row is kept', async () => {
		const first = await signIn();
		await write(first, OLD);
		expect(await read(first)).toEqual(OLD);
		closeAccount();

		const second = await signIn();
		expect(await read(second)).toBeNull();
		expect(rows()).toEqual([OLD]);
		await write(second, NEW);
		expect(await read(second)).toEqual(NEW);
		expect(rows()).toEqual([OLD, NEW]);
	});

	it('the same holds when an older Worker stored the closed state under the address', async () => {
		await signIn();
		storedUnder(EMAIL, OLD);
		closeAccount();
		expect(await read(await signIn())).toBeNull();
		expect(rows()).toEqual([OLD]);
	});

	it('the same holds for a closed account from before 2026-11-28 (id = email)', async () => {
		sql.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(EMAIL, EMAIL);
		await write(await signIn(), OLD);
		closeAccount();
		const second = await signIn();
		expect(await read(second)).toBeNull();
		await write(second, NEW);
		expect(rows()).toEqual([OLD, NEW]);
	});

	it('a live account keeps the state an older Worker stored under its address', async () => {
		const token = await signIn();
		storedUnder(EMAIL, OLD);
		expect(await read(token)).toEqual(OLD);
		await write(token, NEW);
		expect(await read(token)).toEqual(NEW);
	});
});
