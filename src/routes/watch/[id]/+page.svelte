<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { isTakenDown } from '$lib/takedown';
	import { Button } from '@dawn-studio/astryx-svelte';
	import Player from '$lib/components/Player.svelte';
	import PosterCard from '$lib/components/PosterCard.svelte';
	import { TmdbCatalog } from '$lib/tmdb';
	import { downloadOptions } from '$lib/providers';
	import { trackEvent } from '$lib/api';
	import { store, type PosterFlight } from '$lib/store.svelte';
	import { watchPageActions } from '$lib/personal';
	import type { Title } from '$lib/types';

	const catalog = new TmdbCatalog(import.meta.env.PUBLIC_TMDB_API_KEY as string | undefined);
	let title = $state<Title | null>(null);
	let similar = $state<Title[]>([]);
	let season = $state(1);
	let episode = $state(1);
	const dlOptions = $derived(
		title ? downloadOptions({ id: title.id, type: title.type, season, episode }) : []
	);
	// Mark watched / Download show their own state, like Like and My List (law T7).
	const actions = $derived(title ? watchPageActions(store.personal, title.id, title.type) : null);

	// Cover-flight (Hector 2026-11-24): the tapped card's cover flies
	// from its card rectangle to full screen over this page WHILE the
	// Player below is already loading the fastest source. The cover
	// lands (fades out) the moment the player reports first play, or
	// after a fallback timeout so it can never trap the user.
	let flight = $state<PosterFlight | null>(null);
	let flightFull = $state(false);
	let flightGone = $state(false);
	let flightFallback: ReturnType<typeof setTimeout> | undefined;

	let loadFailed = $state(false);
	let loadArgs = $state<{ id: number; type: 'movie' | 'tv' } | null>(null);

	// Loading must never lie: when the catalog lookup fails (offline,
	// TMDB hiccup), detail() returns null — the page says so and offers
	// a retry. An eternal "Loading player…" is exactly how
	// /watch/1003596 hung in Wave 1 even though the unreleased logic
	// itself was fine.
	async function loadTitle() {
		if (!loadArgs) return;
		loadFailed = false;
		title = await catalog.detail(loadArgs.id, loadArgs.type);
		if (title) {
			trackEvent('play', title.id);
			similar = await catalog.similar(title);
		} else {
			loadFailed = true;
		}
	}
	function retryLoad() {
		title = null;
		void loadTitle();
	}

	function dismissFlight() {
		if (!flight || flightGone) return;
		flightGone = true;
		if (flightFallback) clearTimeout(flightFallback);
		setTimeout(() => {
			flight = null;
			store.clearFlight();
		}, 400);
	}

	onMount(async () => {
		const id = Number(page.params.id);
		const type = (page.url.searchParams.get('type') === 'tv' ? 'tv' : 'movie') as 'movie' | 'tv';
		// Copyright takedown: client-side navigation skips the edge redirect, so refuse here too.
		if (isTakenDown(id, type)) { void goto(`/unavailable?id=${id}`, { replaceState: true }); return; }
		season = Number(page.url.searchParams.get('s') ?? 1) || 1;
		episode = Number(page.url.searchParams.get('e') ?? 1) || 1;
		const f = store.flight;
		if (f && f.titleId === id && Date.now() - f.ts < 3000) {
			flight = f;
			requestAnimationFrame(() => requestAnimationFrame(() => (flightFull = true)));
			flightFallback = setTimeout(dismissFlight, 6000);
		} else if (f) {
			store.clearFlight();
		}
		loadArgs = { id, type };
		void loadTitle();
	});
</script>

{#if title}
	<h1 class="t">{title.name}{#if title.type === 'tv'} <span class="muted">· S{season} E{episode}</span>{/if}</h1>
	<Player {title} {season} {episode} onFirstPlay={dismissFlight} />
	{#if flight}
		<div
			class="flight"
			style={flightFull
				? 'left:0;top:0;width:100vw;height:100dvh;border-radius:0;'
				: `left:${flight.rect.x}px;top:${flight.rect.y}px;width:${flight.rect.w}px;height:${flight.rect.h}px;border-radius:12px;`}
			style:opacity={flightGone ? 0 : 1}
			style:background={flight.art}
			aria-hidden="true"
		>
			{#if flight.poster}<img src={flight.poster} alt="" />{/if}
			<span class="fname on-art">{flight.name}</span>
			<span class="fbar"><span></span></span>
		</div>
	{/if}
	<div class="btns">
		<Button variant={store.personal.liked.includes(title.id) ? 'primary' : 'secondary'} aria-pressed={store.personal.liked.includes(title.id)} onclick={() => title && store.toggleLiked(title.id)}>
			{store.personal.liked.includes(title.id) ? '♥ Liked' : '♡ Like'}
		</Button>
		<Button variant={store.personal.watchlist.includes(title.id) ? 'primary' : 'secondary'} aria-pressed={store.personal.watchlist.includes(title.id)} onclick={() => title && store.toggleWatchlist(title.id)}>
			{store.personal.watchlist.includes(title.id) ? '✓ In My List' : '+ My List'}
		</Button>
		<Button variant={actions?.watched ? 'primary' : 'secondary'} onclick={() => title && store.markWatched(title.id)}>{actions?.watchedLabel}</Button>
		{#if title && dlOptions.length}
			<Button variant={actions?.downloaded ? 'primary' : 'secondary'} onclick={() => { if (title) { store.recordDownload(title.id); trackEvent('download', title.id); window.open(dlOptions[0].url, '_blank', 'noopener'); } }}>{actions?.downloadLabel}</Button>
		{/if}
		<Button href={`/title/${title.id}?type=${title.type}`}>Details</Button>
	</div>
	{#if similar.length}
		<div class="row-head"><h2>More Like This</h2></div>
		<div class="scroller">{#each similar as t}<PosterCard title={t} />{/each}</div>
	{/if}
{:else if loadFailed}
	<div class="loadfail">
		<p>Couldn't load this title — check your connection and try again.<br />載入唔到呢套戲，請檢查連線再試。</p>
		<Button onclick={retryLoad}>Retry · 重試</Button>
	</div>
{:else}
	<p class="muted">Loading player…</p>
{/if}

<style>
	.t { font-size: 22px; letter-spacing: -0.01em; }
	.loadfail { margin-top: 18px; }
	.loadfail p { color: var(--muted); line-height: 1.6; margin-bottom: 12px; }
	.t .muted { font-size: 16px; }
	.btns { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 14px; }
	.flight {
		position: fixed; z-index: 80; overflow: hidden; pointer-events: none;
		transition: left 0.6s cubic-bezier(0.2, 0.7, 0.2, 1), top 0.6s cubic-bezier(0.2, 0.7, 0.2, 1),
			width 0.6s cubic-bezier(0.2, 0.7, 0.2, 1), height 0.6s cubic-bezier(0.2, 0.7, 0.2, 1),
			border-radius 0.6s cubic-bezier(0.2, 0.7, 0.2, 1), opacity 0.35s ease;
	}
	.flight img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
	.fname {
		position: absolute; left: 20px; bottom: 34px; font-size: clamp(22px, 6vw, 40px); font-weight: 800;
		text-shadow: 0 2px 14px rgba(0, 0, 0, 0.65);
	}
	.fbar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: rgba(255, 255, 255, 0.25); overflow: hidden; }
	.fbar span { display: block; height: 100%; width: 40%; background: var(--accent); animation: fslide 1.1s ease-in-out infinite; }
	@keyframes fslide { 0% { transform: translateX(-100%);} 100% { transform: translateX(350%);} }
	@media (prefers-reduced-motion: reduce) { .flight { transition: opacity 0.2s ease; } .fbar span { animation: none; } }
</style>
