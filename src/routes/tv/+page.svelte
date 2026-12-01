<script lang="ts">
	// /tv — OpenMovies on the big screen (dawn-tv-big-screen, route 2 "Foundation").
	//
	// Hector 2026-11-19: Dawn's next screen is every smart TV; OpenMusic and OpenMovies lead.
	// This is the 10-foot page every TV shell reuses (a TV browser today; Android TV /
	// Tizen / webOS packaging later). It mirrors OpenMusic's /tv: no touch, no pointer — the
	// D-pad moves focus spatially (lib/tv-nav.ts pickNext, node-tested), OK opens, Back backs
	// out; big type, overscan-safe 5vw/5vh margins, a lifted focus ring because TV browsers
	// draw none. The root layout hides the site Nav/footer on this route.
	//
	// Data is the site's own: the same TmdbCatalog feeds as the home page (trending movies,
	// trending TV, real top_rated, with the labelled demo catalogue when no key is set) and
	// the same search. OK goes to the existing /watch page — playback is not forked for TV.
	// Roku has no browser: the footer points Roku households to AirPlay (route 1).
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { TmdbCatalog, posterUrl } from '$lib/tmdb';
	import { keyToAction, pickNext, TV_OPTOUT_KEY, type TvDirection } from '$lib/tv-nav';
	import type { Title } from '$lib/types';

	const catalog = new TmdbCatalog(import.meta.env.PUBLIC_TMDB_API_KEY as string | undefined);

	let root: HTMLElement;
	let searchInput: HTMLInputElement;
	let rows = $state<{ id: string; title: string; items: Title[] }[]>([]);
	let source = $state<'tmdb' | 'demo'>('demo');
	let query = $state('');
	let searching = $state(false);
	let results = $state<Title[] | null>(null);
	let focused = $state<Title | null>(null);
	let searchGen = 0;

	const byKey = new Map<string, Title>();
	const keyOf = (t: Title) => `${t.type}:${t.id}`;
	function remember(list: Title[]) {
		for (const t of list) byKey.set(keyOf(t), t);
	}

	function open(t: Title) {
		void goto(`/watch/${t.id}?type=${t.type}`);
	}

	async function runSearch() {
		const q = query.trim();
		if (!q) {
			results = null;
			return;
		}
		const gen = ++searchGen;
		searching = true;
		try {
			const c = await catalog.search(q);
			if (gen !== searchGen) return;
			remember(c.titles);
			results = c.titles.slice(0, 24);
		} catch {
			if (gen === searchGen) results = [];
		} finally {
			if (gen === searchGen) searching = false;
		}
		await tick();
		focusEl(root.querySelector<HTMLElement>('[data-tv-row="results"] [data-tv-focus]'));
	}

	function phoneLayout() {
		try {
			localStorage.setItem(TV_OPTOUT_KEY, '1');
		} catch {
			/* storage blocked — ?tv=0 still holds for this visit */
		}
		void goto('/?tv=0');
	}

	function focusables(): HTMLElement[] {
		return Array.from(root.querySelectorAll<HTMLElement>('[data-tv-focus]'));
	}

	function focusEl(el: HTMLElement | null | undefined) {
		if (!el) return;
		el.focus({ preventScroll: true });
		el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
	}

	function move(dir: TvDirection) {
		const all = focusables();
		const cur = document.activeElement as HTMLElement | null;
		if (!cur || !all.includes(cur)) return focusEl(all[0]);
		const others = all.filter((el) => el !== cur);
		const i = pickNext(cur.getBoundingClientRect(), others.map((el) => el.getBoundingClientRect()), dir);
		if (i >= 0) focusEl(others[i]);
	}

	function onKey(e: KeyboardEvent) {
		const inText = e.target instanceof HTMLInputElement;
		const action = keyToAction(e, inText);
		if (!action) return;
		if (action === 'up' || action === 'down' || action === 'left' || action === 'right') {
			e.preventDefault();
			move(action);
		} else if (action === 'select') {
			// Several TV browsers never turn OK into a click — do it ourselves. The search
			// box keeps its native Enter → form submit.
			if (e.target instanceof HTMLButtonElement) {
				e.preventDefault();
				e.target.click();
			}
		} else if (action === 'back') {
			if (inText) {
				e.preventDefault();
				focusEl(root.querySelector<HTMLElement>('[data-tv-row] [data-tv-focus]'));
			} else if (results) {
				e.preventDefault();
				results = null;
				focusEl(searchInput);
			}
		}
	}

	function onFocusIn(e: FocusEvent) {
		const k = (e.target as HTMLElement | null)?.dataset?.tvTitle;
		if (k) focused = byKey.get(k) ?? focused;
	}

	onMount(() => {
		document.documentElement.classList.add('tv-mode');
		void (async () => {
			const [movies, shows, topMovies, topShows] = await Promise.all([
				catalog.trendingMovies(),
				catalog.trendingTv(),
				catalog.topRated('movie'),
				catalog.topRated('tv')
			]);
			source = movies.source;
			const top = [...topMovies.titles, ...topShows.titles].sort((a, b) => b.rating - a.rating).slice(0, 20);
			rows = [
				{ id: 'movies', title: 'Trending movies', items: movies.titles.slice(0, 20) },
				{ id: 'tv', title: 'Trending TV', items: shows.titles.slice(0, 20) },
				{ id: 'top', title: 'Top rated', items: top }
			];
			for (const r of rows) remember(r.items);
			await tick();
			focusEl(root.querySelector<HTMLElement>('[data-tv-row] [data-tv-focus]'));
		})();
		return () => document.documentElement.classList.remove('tv-mode');
	});
</script>

<svelte:head>
	<title>OpenMovies TV</title>
</svelte:head>

<svelte:window onkeydown={onKey} />

<div class="tv" bind:this={root} onfocusin={onFocusIn} data-testid="tv-root" role="presentation">
	<header class="tv-top">
		<h1 class="tv-brand">Open<span>Movies</span> TV</h1>
		<form
			class="tv-search"
			role="search"
			onsubmit={(e) => {
				e.preventDefault();
				void runSearch();
			}}
		>
			<input
				bind:this={searchInput}
				bind:value={query}
				data-tv-focus
				type="search"
				enterkeyhint="search"
				aria-label="Search"
				placeholder="Type a movie or show, then press OK"
			/>
		</form>
		<button type="button" class="tv-btn" data-tv-focus onclick={phoneLayout}>Phone layout</button>
	</header>

	<section class="tv-hero" aria-live="polite" style:background={focused?.art ?? 'transparent'}>
		{#if focused}
			<p class="tv-hero-kicker">{focused.type === 'tv' ? 'TV show' : 'Movie'} · {focused.year} · ★ {focused.rating.toFixed(1)}</p>
			<h2 class="tv-hero-name">{focused.name}</h2>
			<p class="tv-hero-ov">{focused.overview}</p>
		{:else}
			<h2 class="tv-hero-name">Pick something to watch</h2>
		{/if}
		{#if source === 'demo'}<p class="tv-demo">Demo catalogue</p>{/if}
	</section>

	{#if searching || results}
		<section class="tv-shelf" data-tv-row="results">
			<h2>Results{searching ? ' …' : ''}</h2>
			{#if results && !results.length && !searching}<p class="tv-empty">Nothing found</p>{/if}
			<div class="tv-row">
				{#each results ?? [] as t (keyOf(t))}
					{@render tile(t)}
				{/each}
			</div>
		</section>
	{/if}

	{#each rows as row (row.id)}
		<section class="tv-shelf" data-tv-row={row.id}>
			<h2>{row.title}</h2>
			<div class="tv-row">
				{#each row.items as t (keyOf(t))}
					{@render tile(t)}
				{/each}
			</div>
		</section>
	{/each}

	<footer class="tv-foot">No browser on your TV (Roku)? Play on your phone and AirPlay it to the TV.</footer>
</div>

{#snippet tile(t: Title)}
	<button type="button" class="tv-tile" data-tv-focus data-tv-title={keyOf(t)} onclick={() => open(t)}>
		<span class="tv-poster" style:background={t.art}>
			{#if posterUrl(t)}<img src={posterUrl(t)} alt="" loading="lazy" />{/if}
		</span>
		<span class="tv-tile-name">{t.name}</span>
	</button>
{/snippet}

<style>
	.tv {
		--u: 1vh;
		--tile-w: calc(var(--u) * 20);
		--ring: #ffffff;
		position: fixed;
		inset: 0;
		z-index: 50;
		overflow-y: auto;
		overflow-x: hidden;
		box-sizing: border-box;
		padding: 5vh 5vw;
		background: #0b0b0f;
		color: #f5f5f7;
		font-size: calc(var(--u) * 2.6);
	}
	:global(html.tv-mode body) {
		cursor: none;
	}
	.tv-top {
		display: flex;
		align-items: center;
		gap: calc(var(--u) * 3);
	}
	.tv-brand {
		margin: 0;
		font-size: calc(var(--u) * 4.4);
		font-weight: 800;
		white-space: nowrap;
	}
	.tv-brand span {
		color: #ff8a3d;
	}
	.tv-search {
		flex: 1;
	}
	.tv-search input {
		width: 100%;
		box-sizing: border-box;
		height: calc(var(--u) * 8);
		padding: 0 calc(var(--u) * 3);
		border: 0;
		border-radius: calc(var(--u) * 4);
		outline: none;
		background: rgba(255, 255, 255, 0.08);
		color: inherit;
		font: inherit;
		font-size: calc(var(--u) * 3);
	}
	.tv-search input:focus {
		box-shadow: 0 0 0 calc(var(--u) * 0.6) var(--ring);
	}
	.tv-btn {
		border: 0;
		border-radius: calc(var(--u) * 4);
		padding: calc(var(--u) * 1.8) calc(var(--u) * 3);
		background: rgba(255, 255, 255, 0.1);
		color: inherit;
		font: inherit;
		white-space: nowrap;
	}
	.tv [data-tv-focus]:focus {
		outline: none;
	}
	.tv-btn:focus,
	.tv-tile:focus {
		box-shadow: 0 0 0 calc(var(--u) * 0.6) var(--ring);
		transform: scale(1.06);
	}
	.tv-btn,
	.tv-tile {
		transition: transform 120ms ease, box-shadow 120ms ease;
	}
	.tv-hero {
		margin: calc(var(--u) * 4) 0 calc(var(--u) * 2);
		padding: calc(var(--u) * 3) calc(var(--u) * 4);
		border-radius: calc(var(--u) * 2);
		min-height: calc(var(--u) * 20);
		background-size: cover;
	}
	.tv-hero-kicker {
		margin: 0;
		font-size: calc(var(--u) * 2.4);
		opacity: 0.9;
	}
	.tv-hero-name {
		margin: calc(var(--u) * 1) 0;
		font-size: calc(var(--u) * 5.4);
		font-weight: 800;
		text-shadow: 0 2px 12px rgba(0, 0, 0, 0.6);
	}
	.tv-hero-ov {
		margin: 0;
		max-width: 70ch;
		font-size: calc(var(--u) * 2.4);
		line-height: 1.35;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
		text-shadow: 0 1px 8px rgba(0, 0, 0, 0.6);
	}
	.tv-demo {
		margin: calc(var(--u) * 1) 0 0;
		font-size: calc(var(--u) * 2);
		opacity: 0.8;
	}
	.tv-shelf h2 {
		margin: calc(var(--u) * 3) 0 calc(var(--u) * 1.5);
		font-size: calc(var(--u) * 3.4);
	}
	.tv-row {
		display: flex;
		gap: calc(var(--u) * 2.4);
		overflow-x: auto;
		padding: calc(var(--u) * 1.4);
		margin: calc(var(--u) * -1.4);
		scrollbar-width: none;
	}
	.tv-row::-webkit-scrollbar {
		display: none;
	}
	.tv-tile {
		flex: none;
		width: var(--tile-w);
		display: flex;
		flex-direction: column;
		gap: calc(var(--u) * 0.8);
		padding: 0 0 calc(var(--u) * 1);
		border: 0;
		border-radius: calc(var(--u) * 1.6);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
	}
	.tv-poster {
		position: relative;
		display: block;
		width: var(--tile-w);
		height: calc(var(--tile-w) * 1.5);
		border-radius: calc(var(--u) * 1.6);
		overflow: hidden;
	}
	.tv-poster img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.tv-tile-name {
		padding: 0 calc(var(--u) * 0.6);
		font-weight: 700;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tv-empty {
		opacity: 0.8;
	}
	.tv-foot {
		margin-top: calc(var(--u) * 5);
		font-size: calc(var(--u) * 2.2);
		opacity: 0.75;
	}
	@media (prefers-reduced-motion: reduce) {
		.tv-btn,
		.tv-tile {
			transition: none;
		}
		.tv-btn:focus,
		.tv-tile:focus {
			transform: none;
		}
	}
</style>
