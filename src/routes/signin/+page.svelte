<script lang="ts">
	import { onMount } from 'svelte';
	import { Button, Card, TextInput } from '@dawn-studio/astryx-svelte';
	import { fetchGoogleClientId, requestLink, signInWithGoogle, verifyCode } from '$lib/api';
	import { store } from '$lib/store.svelte';

	let email = $state('');
	let code = $state('');
	let stage = $state<'email' | 'code' | 'local' | 'done'>('email');
	let msg = $state('');
	let googleId = $state<string | null>(null);

	/* Google sign-in renders ONLY when a client ID is configured on the
	 * Worker (GET /auth/config). Until Hector creates the OAuth client,
	 * this stays dark — no dead button, no placeholder. */
	interface GoogleIdApi {
		initialize: (cfg: { client_id: string; callback: (r: { credential: string }) => void }) => void;
		renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
	}
	const googleApi = (): GoogleIdApi | undefined =>
		(window as unknown as { google?: { accounts: { id: GoogleIdApi } } }).google?.accounts.id;

	onMount(() => {
		if (store.signedIn) stage = 'done';
		void (async () => {
			googleId = await fetchGoogleClientId();
			if (!googleId) return;
			const s = document.createElement('script');
			s.src = 'https://accounts.google.com/gsi/client';
			s.async = true;
			s.onload = () => {
				const api = googleApi();
				const el = document.getElementById('google-btn');
				if (!api || !el) return;
				api.initialize({ client_id: googleId as string, callback: (r) => void onGoogle(r.credential) });
				api.renderButton(el, { theme: 'outline', size: 'large' });
			};
			document.head.appendChild(s);
		})();
	});

	async function onGoogle(idToken: string) {
		msg = '';
		const r = await signInWithGoogle(idToken);
		if (r) { await store.signIn(r.email, r.token); stage = 'done'; }
		else msg = 'Google sign-in did not check out. Try the email link instead.';
	}

	async function send() {
		msg = '';
		const r = await requestLink(email.trim());
		if (r.ok) { stage = 'code'; msg = 'Check your inbox — one email carries both a sign-in link and a 6-digit code. Either one signs you in, and using either one uses up the other. Both expire in 15 minutes.'; }
		else if (r.reason === 'mail-not-configured' || r.reason === 'not-configured') {
			stage = 'local';
			msg = 'Email sign-in is not switched on yet on this home. You can still create a free on-device profile below — watching never needs an account.';
		} else if (r.reason === 'rate-limited') msg = 'Too many sign-in emails — the limit is 3 per 10 minutes. Wait a bit and try again.';
		else msg = 'Something went wrong sending the sign-in email. Try again.';
	}

	async function verify() {
		const r = await verifyCode(email.trim(), code.trim());
		if (r) { await store.signIn(r.email, r.token); stage = 'done'; }
		else msg = 'That code did not check out. Codes expire after 15 minutes and die after 5 wrong tries.';
	}

	function localProfile() {
		// On-device profile: data is keyed to this name on this device only.
		void store.signIn(email.trim() || 'local-profile', 'local');
		stage = 'done';
	}

	// TextInput exposes no inputmode prop in 0.2.0; the 6-digit code field
	// keeps its numeric keyboard by setting the attribute on the rendered
	// input (app-side enhancement, no lib change).
	function numericMode(node: HTMLElement) {
		node.querySelector('input')?.setAttribute('inputmode', 'numeric');
	}
</script>

<h1>Sign in — free, forever</h1>
<p class="muted">No password. No payment. Your account exists <strong>only</strong> for your personal stuff: watched, liked, Continue Watching resume and watchlist. Watching itself never needs an account.</p>

{#if stage === 'done'}
	<div class="panelwrap verdict-official">
		<Card>
			<div class="stack">
				<strong>You're in{store.session?.email ? ` as ${store.session.email}` : ''}.</strong>
				<p class="small muted">Your lists follow you — across devices, and across domains if OpenMovies ever has to move home.</p>
				<span><Button href="/my" variant="primary">Go to My List</Button></span>
			</div>
		</Card>
	</div>
{:else if stage === 'code'}
	<div class="panelwrap">
		<Card>
			<div class="stack">
				<p>{msg}</p>
				<div use:numericMode>
					<TextInput label="6-digit code" isLabelHidden placeholder="6-digit code" bind:value={code} />
				</div>
				<span><Button variant="primary" onclick={verify} disabled={code.trim().length !== 6}>Verify &amp; sign in</Button></span>
				<p class="small muted">Or just tap the sign-in link in the same email — it signs you in here in one tap.</p>
			</div>
		</Card>
	</div>
{:else}
	<div class="panelwrap">
		<Card>
			<div class="stack">
				<TextInput label="Email" type="email" placeholder="you@example.com" bind:value={email} />
				<span><Button variant="primary" onclick={send} disabled={!email.includes('@')}>Email me a sign-in link &amp; code</Button></span>
				{#if msg}<p class="small muted">{msg}</p>{/if}
				{#if googleId}
					<div id="google-btn"></div>
				{/if}
				{#if stage === 'local'}
					<hr />
					<span><Button onclick={localProfile}>Continue with an on-device profile instead</Button></span>
					<p class="small muted">On-device profiles keep your lists on this browser only, under the name above.</p>
				{/if}
			</div>
		</Card>
	</div>
{/if}

<style>
	h1 { letter-spacing: -0.02em; }
	.panelwrap { max-width: 520px; }
	.stack { display: grid; gap: 12px; }
	.verdict-official :global(.ax-card) { border-color: var(--good); }
	hr { border: 0; border-top: 1px solid var(--line); width: 100%; }
</style>
