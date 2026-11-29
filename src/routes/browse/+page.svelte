<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { RadioList, TextInput } from '@dawn-studio/astryx-svelte';
	import PosterCard from '$lib/components/PosterCard.svelte';
	import { filterTitles, TmdbCatalog } from '$lib/tmdb';
	import { ALL_GENRES } from '$lib/demo-data';
	import type { Title } from '$lib/types';

	const catalog = new TmdbCatalog(import.meta.env.PUBLIC_TMDB_API_KEY as string | undefined);
	let titles = $state<Title[]>([]);
	let type = $state<'all' | 'movie' | 'tv'>('all');
	let genre = $state('All');
	let query = $state('');

	onMount(async () => {
		const t = page.url.searchParams.get('type');
		if (t === 'movie' || t === 'tv') type = t;
		titles = (await catalog.trending()).titles;
	});

	const shown = $derived(filterTitles(titles, { type, genre, query }));
	const genres = $derived([...new Set([...ALL_GENRES, ...titles.flatMap((t) => t.genres)])].sort());
	const typeOptions = [
		{ value: 'all', label: 'All' },
		{ value: 'movie', label: 'Movies' },
		{ value: 'tv', label: 'TV Shows' }
	];
	const genreOptions = $derived([
		{ value: 'All', label: 'All genres' },
		...genres.map((g) => ({ value: g, label: g }))
	]);
</script>

<h1>Browse</h1>
<div class="filters">
	<RadioList label="Type" isLabelHidden class="chipflow" options={typeOptions} value={type} onchange={(v) => (type = v as typeof type)} />
	<div class="grow"><TextInput label="Filter by name" isLabelHidden placeholder="Filter by name…" bind:value={query} /></div>
</div>
<div class="genres">
	<RadioList label="Genre" isLabelHidden class="chipflow" options={genreOptions} value={genre} onchange={(v) => (genre = v)} />
</div>

{#if shown.length}
	<div class="grid">{#each shown as t}<PosterCard title={t} />{/each}</div>
{:else}
	<p class="muted">Nothing matches that filter yet.</p>
{/if}

<style>
	h1 { letter-spacing: -0.02em; }
	.filters { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
	.filters .grow { flex: 1; min-width: 180px; }
	.genres { margin-bottom: 18px; }
	/* RadioList is a vertical list by design; the browse filters keep the
	 * chip-row flow by laying the real radio rows out horizontally. */
	:global(.chipflow .ax-radio__list) { flex-direction: row; flex-wrap: wrap; gap: 8px 18px; }
	:global(.chipflow .ax-radio__row) { align-items: center; }
	:global(.chipflow .ax-radio__control) { margin-top: 0; }
</style>
