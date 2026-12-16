<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '@dawn-studio/astryx-svelte';

	// Reached by the edge redirect (build/_redirects) or the watch/title guard
	// for a title in src/lib/takedowns.json. Shows no player and no metadata.
	const id = $derived(page.url.searchParams.get('id') ?? '');
</script>

<svelte:head><meta name="robots" content="noindex" /></svelte:head>

<h1>Title unavailable</h1>
<div class="prose">
	<p>This title{#if id} (#{id}){/if} has been removed from OpenMovies in response to a copyright notice.</p>
	<p lang="zh-Hant">此片已因版權通知自 OpenMovies 移除。</p>
	<p class="muted">OpenMovies hosts no video; it embeds third-party players. Rights holders can report a title through our host's abuse process, and we remove reported titles.</p>
	<Button href="/browse">Browse everything →</Button>
</div>

<style>
	h1 { letter-spacing: -0.02em; }
	.prose { max-width: 720px; line-height: 1.65; }
	.prose p { margin-bottom: 12px; }
</style>
