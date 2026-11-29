<script lang="ts">
	import { onMount } from 'svelte';
	import { Button, Card } from '@dawn-studio/astryx-svelte';
	import { verifyMagicToken } from '$lib/api';
	import { store } from '$lib/store.svelte';

	/**
	 * Magic-link landing. The token arrives in the URL (?token=…) but is
	 * redeemed by POST only — this page load itself never consumes it, so
	 * a mail scanner that prefetches the link cannot burn it (the token
	 * dies only when a real browser runs this script and POSTs).
	 */
	let state = $state<'working' | 'failed'>('working');

	onMount(async () => {
		const token = new URLSearchParams(location.search).get('token') ?? '';
		const r = token ? await verifyMagicToken(token) : null;
		if (r) {
			await store.signIn(r.email, r.token);
			location.replace('/my');
		} else {
			state = 'failed';
		}
	});
</script>

<h1>Sign in — free, forever</h1>
{#if state === 'working'}
	<div class="panelwrap">
		<Card>
			<p>Signing you in…</p>
		</Card>
	</div>
{:else}
	<div class="panelwrap">
		<Card>
			<div class="stack">
				<p><strong>That sign-in link did not check out.</strong></p>
				<p class="small muted">Links expire after 15 minutes, can only be used once, and using the 6-digit code from the same email uses the link up too. Request a fresh one and try again.</p>
				<span><Button href="/signin" variant="primary">Back to sign in</Button></span>
			</div>
		</Card>
	</div>
{/if}

<style>
	.panelwrap { max-width: 520px; }
	.stack { display: grid; gap: 12px; }
</style>
