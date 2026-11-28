import { DawnAuthClient } from '@dawn-studio/auth';
import { parsePersonal } from './personal';
import type { PersonalState } from './types';

/**
 * Client for the openmovies-api Worker (auth codes + per-user sync + analytics).
 * Every call is best-effort: if PUBLIC_API_BASE is unset or the API is down,
 * the app keeps working on the on-device personal layer. Watching NEVER
 * depends on this module.
 */
const base = (): string =>
	(typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string> }).env?.PUBLIC_API_BASE) || '';

export const apiConfigured = (): boolean => base().length > 0;

/** The API base URL ('' when unconfigured). Used by the resolver layer. */
export const apiBase = base;

async function call(path: string, init?: RequestInit): Promise<Response | null> {
	if (!apiConfigured()) return null;
	try {
		return await fetch(`${base()}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
	} catch {
		return null;
	}
}

/* --- Auth (@dawn-studio/auth, since the 2026-11-28 retrofit) -----------
 * The shared DawnAuthClient drives every sign-in flow. Transport is the
 * lib's Bearer seam (isNative mode): the web app (Pages origin) and the
 * API (api subdomain) are different origins, so cross-origin cookies are
 * the wrong seam — the session token persists in localStorage under
 * AUTH_TOKEN_KEY and rides as `Authorization: Bearer <token>`, exactly
 * like the pre-retrofit hand-rolled flow did, except the token is now a
 * revocable D1 session instead of a stateless HMAC blob. The store
 * (store.svelte.ts) remains the UI session owner; this module is the
 * wire layer. */
export const AUTH_TOKEN_KEY = 'openmovies:auth-token:v1';

let client: DawnAuthClient | null = null;
export function authClient(): DawnAuthClient {
	if (!client) {
		client = new DawnAuthClient({ baseUrl: base(), isNative: () => true, tokenStorageKey: AUTH_TOKEN_KEY });
	}
	return client;
}

/** The bearer DawnAuthClient persisted on its last successful verify. */
function persistedBearer(): string | null {
	try {
		const raw = localStorage.getItem(AUTH_TOKEN_KEY);
		const parsed = raw ? (JSON.parse(raw) as { token?: unknown }) : null;
		return typeof parsed?.token === 'string' ? parsed.token : null;
	} catch {
		return null;
	}
}

export type RequestLinkResult =
	| { ok: true }
	| { ok: false; reason: 'not-configured' | 'mail-not-configured' | 'rate-limited' | 'error' };

/** Sign-in step 1: one email carrying BOTH a magic link and a 6-digit code. */
export async function requestLink(email: string): Promise<RequestLinkResult> {
	if (!apiConfigured()) return { ok: false, reason: 'not-configured' };
	const r = await authClient().requestLink(email);
	switch (r) {
		case 'ok': return { ok: true };
		case 'rate-limited': return { ok: false, reason: 'rate-limited' };
		case 'not-configured': return { ok: false, reason: 'mail-not-configured' };
		default: return { ok: false, reason: 'error' };
	}
}

export interface VerifiedSession {
	token: string;
	email: string;
}

/** Sign-in step 2b: redeem the 6-digit code typed into the app. */
export async function verifyCode(email: string, code: string): Promise<VerifiedSession | null> {
	if (!apiConfigured()) return null;
	const r = await authClient().verifyCode(email, code);
	if (r !== 'ok') return null;
	const token = persistedBearer();
	const signedEmail = authClient().user?.email ?? email.trim().toLowerCase();
	return token ? { token, email: signedEmail } : null;
}

/** Sign-in step 2a: redeem the magic-link token (called by /signin/magic). */
export async function verifyMagicToken(token: string): Promise<VerifiedSession | null> {
	if (!apiConfigured()) return null;
	const r = await authClient().verify(token);
	if (!r.ok || !r.token) return null;
	const email = authClient().user?.email;
	return email ? { token: r.token, email } : null;
}

/** Google sign-in: exchange a Google ID token for the app's own session. */
export async function signInWithGoogle(idToken: string): Promise<VerifiedSession | null> {
	if (!apiConfigured()) return null;
	const r = await authClient().signInWithGoogle(idToken);
	if (!r.ok || !r.token) return null;
	const email = authClient().user?.email;
	return email ? { token: r.token, email } : null;
}

/** The configured Google OAuth Web client ID, or null (button stays hidden). */
export async function fetchGoogleClientId(): Promise<string | null> {
	const res = await call('/auth/config');
	if (!res || !res.ok) return null;
	const data = (await res.json().catch(() => null)) as { googleClientId?: unknown } | null;
	return typeof data?.googleClientId === 'string' && data.googleClientId ? data.googleClientId : null;
}

/** Sign out on the server too: revoke the D1 session, drop the persisted bearer. */
export async function logoutSession(token: string): Promise<void> {
	await call('/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
	try { localStorage.removeItem(AUTH_TOKEN_KEY); } catch { /* ignore */ }
}

export async function fetchRemoteState(token: string): Promise<PersonalState | null> {
	const res = await call('/me/state', { headers: { Authorization: `Bearer ${token}` } });
	if (!res || !res.ok) return null;
	const data = await res.json().catch(() => null);
	return data ? parsePersonal((data as { state?: unknown }).state) : null;
}

export async function pushRemoteState(token: string, state: PersonalState): Promise<boolean> {
	const res = await call('/me/state', {
		method: 'PUT',
		headers: { Authorization: `Bearer ${token}` },
		body: JSON.stringify({ state })
	});
	return !!res?.ok;
}

export interface ProviderHealthInfo {
	id: string;
	/** `ok` = the Worker's edge probe got a definitive HTTP answer from
	 * the host. `ok: false` = the probe was inconclusive (it runs from
	 * Cloudflare's network, a vantage users never have) — it must only
	 * ever surface as "unverified", never "down". See providerMarker. */
	ok: boolean;
	status: number | null;
	latencyMs: number;
}

/** Provider health from the Worker (itself edge-cached, failures negative-
 * cached). Best-effort: null when the API is unconfigured or unreachable,
 * in which case the player simply shows no markers. */
export async function fetchProviderHealth(): Promise<ProviderHealthInfo[] | null> {
	const res = await call('/providers/health');
	if (!res || !res.ok) return null;
	const data = (await res.json().catch(() => null)) as { providers?: ProviderHealthInfo[] } | null;
	return data?.providers ?? null;
}

/** Anonymous, aggregate product analytics — what Hector asked for: analysis
 * only, never sold, no third-party trackers. Sends a title id + action +
 * day, nothing personal, and only when the API is configured. */
export function trackEvent(action: 'play' | 'detail' | 'search' | 'download', titleId?: number): void {
	void call('/analytics/event', { method: 'POST', body: JSON.stringify({ action, titleId }) });
}
