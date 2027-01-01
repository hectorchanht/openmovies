<script lang="ts">
	import '@dawn-studio/astryx-svelte/themes/dawn.css';
	import '../astryx-scope.css';
	import '../app.css';
	import { Theme } from '@dawn-studio/astryx-svelte';
	import Nav from '$lib/components/Nav.svelte';
	import { store } from '$lib/store.svelte';
	import { onMount } from 'svelte';
	import { online } from 'svelte/reactivity/window';
	import { applyTheme, readTheme } from '@dawn-studio/theme';
	import { THEME } from '$lib/theme';
	import { goto } from '$app/navigation';
	import { shouldEnterTv, TV_OPTOUT_KEY } from '$lib/tv-nav';
	let { children } = $props();
	// The head script has already put the saved choice on <html>.
	let theme = $state(readTheme(THEME));
	function setTheme(next: string) {
		applyTheme(next, THEME);
		theme = next;
	}
	onMount(() => {
		// Hydrated: replace the static shell from app.html (h1/description/
		// loading state served before JS) so it never duplicates the app.
		// Pinned by scripts/check-media-card.py.
		document.getElementById('static-shell')?.remove();
		store.load();
		// dawn-tv-big-screen: a TV browser landing on / goes to the 10-foot /tv page.
		// "Phone layout" on /tv (or ?tv=0) keeps this TV on the normal site (sticky);
		// ?tv=1 forces /tv on any device (testing, or a TV whose UA we do not recognise).
		const tvQuery = new URLSearchParams(location.search).get('tv');
		let optedOut = false;
		try {
			if (tvQuery === '0') localStorage.setItem(TV_OPTOUT_KEY, '1');
			if (tvQuery === '1') localStorage.removeItem(TV_OPTOUT_KEY);
			optedOut = localStorage.getItem(TV_OPTOUT_KEY) === '1';
		} catch {
			/* storage blocked — the query param alone decides this visit */
		}
		if (shouldEnterTv({ ua: navigator.userAgent, pathname: location.pathname, optedOut, query: tvQuery })) {
			void goto('/tv', { replaceState: true });
		}
	});
</script>

<Theme mode={theme === 'light' ? 'light' : 'dark'}>
	<Nav {theme} onTheme={setTheme} />
	<main class="wrap">
		{#if online.current === false}
			<p class="offline" role="status">You are offline. Films are streamed, so nothing plays until you reconnect. Film lists show a small built-in set.<br />目前離線。影片須連線串流，重新連線後方可播放；片目只顯示內置小清單。</p>
		{/if}
		{@render children()}
		<footer class="foot">
			<p class="small muted">
				OpenMovies by Dawn Studio — free, no ads, no pop-ups. Watching never needs an account.
				<a href="/privacy">Privacy</a> · <a href="/gateway">Gateway &amp; official domains</a>
			</p>
		</footer>
	</main>
</Theme>

<style>
	.offline { margin: 18px 0 0; padding: 12px 16px; border: 1px solid var(--accent); border-radius: 12px; line-height: 1.5; }
	.foot { margin-top: 48px; border-top: 1px solid var(--line); padding-top: 16px; }
	.foot a { text-decoration: underline; }
</style>
