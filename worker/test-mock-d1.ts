import type { D1Like } from './index';

export interface MockMagicToken {
	token_hash: string;
	email: string;
	expires_at: number;
	used: number;
	scheme: string | null;
	code_hash: string | null;
	code_attempts: number;
}

/**
 * In-memory D1 stub implementing just the statements the worker + the
 * @dawn-studio/auth D1 store issue. Shared by the worker test suites.
 * Table state is exposed as plain fields so tests can inspect rows and
 * tamper with them (e.g. force a magic token past its expiry).
 */
export class MockD1 implements D1Like {
	/** users keyed by email (the lib store's find/create seam). */
	users = new Map<string, { id: string; email: string; deleted_at?: number | null }>();
	/** magic_tokens in insertion order — the last live row for an email is its latest intent. */
	magicTokens: MockMagicToken[] = [];
	/** sessions keyed by token_hash. */
	sessions = new Map<string, { user_id: string; expires_at: number; created_at: number | null }>();
	/** rate_limits keyed by bucket key. */
	rates = new Map<string, { count: number; window_start: number }>();
	/** states keyed by user id (older rows: by email). */
	states = new Map<string, string>();
	events: { day: string; action: string; title_id: number | null; count: number }[] = [];

	prepare(sql: string) {
		const db = this;
		return {
			bind(...v: unknown[]) {
				return {
					async run() {
						// --- @dawn-studio/auth store statements ---
						if (sql.startsWith("UPDATE users SET email = 'deleted:'")) {
							const u = db.users.get(v[0] as string);
							if (u?.deleted_at != null) {
								db.users.delete(u.email);
								u.email = `deleted:${u.id}:${u.email}`;
								db.users.set(u.email, u);
							}
						} else if (sql.startsWith('INSERT INTO users (id, email)')) {
							if (db.users.has(v[1] as string)) throw new Error('D1_ERROR: UNIQUE constraint failed: users.email');
							db.users.set(v[1] as string, { id: v[0] as string, email: v[1] as string });
						} else if (sql.startsWith('INSERT INTO magic_tokens')) {
							db.magicTokens.push({
								token_hash: v[0] as string,
								email: v[1] as string,
								expires_at: v[2] as number,
								used: 0,
								scheme: (v[3] as string | null) ?? null,
								code_hash: (v[4] as string | null) ?? null,
								code_attempts: 0
							});
						} else if (sql.startsWith('UPDATE magic_tokens SET used = 1')) {
							const r = db.magicTokens.find((t) => t.token_hash === v[0]);
							if (r) r.used = 1;
						} else if (sql.startsWith('UPDATE magic_tokens SET code_attempts')) {
							const r = db.magicTokens.find((t) => t.token_hash === v[0]);
							if (r) r.code_attempts++;
						} else if (sql.startsWith('DELETE FROM magic_tokens')) {
							db.magicTokens = db.magicTokens.filter((t) => t.token_hash !== v[0]);
						} else if (sql.startsWith('INSERT INTO sessions')) {
							db.sessions.set(v[0] as string, { user_id: v[1] as string, expires_at: v[2] as number, created_at: (v[3] as number | undefined) ?? null });
						} else if (sql.startsWith('UPDATE sessions SET expires_at')) {
							const s = db.sessions.get(v[2] as string);
							if (s && s.expires_at < (v[3] as number)) Object.assign(s, { expires_at: v[0], created_at: v[1] });
						} else if (sql.startsWith('DELETE FROM sessions')) {
							db.sessions.delete(v[0] as string);
						} else if (sql.startsWith('INSERT OR REPLACE INTO rate_limits')) {
							db.rates.set(v[0] as string, { count: 1, window_start: v[1] as number });
						} else if (sql.startsWith('UPDATE rate_limits SET count = count + 1')) {
							const r = db.rates.get(v[0] as string);
							if (r) r.count++;
						}
						// --- the worker's own statements ---
						else if (sql.startsWith('INSERT INTO states')) db.states.set(v[0] as string, v[1] as string);
						else if (sql.startsWith('INSERT INTO events')) {
							const key = db.events.find((e) => e.day === v[0] && e.action === v[1] && e.title_id === (v[2] as number | null));
							if (key) key.count++; else db.events.push({ day: v[0] as string, action: v[1] as string, title_id: v[2] as number | null, count: 1 });
						}
						return {};
					},
					async first<T>() {
						if (sql.startsWith('SELECT id, email FROM users')) {
							const u = db.users.get(v[0] as string);
							if (u?.deleted_at != null && sql.includes('deleted_at IS NULL')) return null as T | null;
							return (u ? { id: u.id, email: u.email } : null) as T | null;
						}
						if (sql.includes('FROM magic_tokens') && sql.includes('WHERE token_hash')) {
							const r = db.magicTokens.find((t) => t.token_hash === v[0]);
							return (r ? { ...r } : null) as T | null;
						}
						if (sql.includes('FROM magic_tokens') && sql.includes('WHERE email')) {
							const now = v[1] as number;
							const live = db.magicTokens.filter((t) => t.email === v[0] && t.used === 0 && t.expires_at > now);
							const r = live[live.length - 1];
							return (r ? { ...r } : null) as T | null;
						}
						if (sql.includes('FROM sessions')) {
							const s = db.sessions.get(v[0] as string);
							if (!s || s.expires_at <= (v[1] as number)) return null as T | null;
							const u = [...db.users.values()].find((x) => x.id === s.user_id);
							// Honour the soft-delete filter only when the SQL asks for it, so a
							// store that forgets `deleted_at IS NULL` fails the closed-account test.
							if (u?.deleted_at != null && sql.includes('deleted_at IS NULL')) return null as T | null;
							return (u ? { id: u.id, email: u.email, expires_at: s.expires_at, created_at: s.created_at } : null) as T | null;
						}
						if (sql.startsWith('SELECT count, window_start FROM rate_limits')) {
							const r = db.rates.get(v[0] as string);
							return (r ? { ...r } : null) as T | null;
						}
						if (sql.startsWith('SELECT state FROM states')) {
							const [id, email] = v as [string, string];
							const closed = [...db.users.values()].some((u) => u.email === `deleted:${u.id}:${email}`);
							const s = db.states.get(id) ?? (closed ? undefined : db.states.get(email));
							return (s ? { state: s } : null) as T | null;
						}
						return null;
					}
				};
			}
		};
	}
}
