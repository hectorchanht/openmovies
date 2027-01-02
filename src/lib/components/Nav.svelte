<script lang="ts">
	import '@dawn-studio/scroll-reveal-nav/nav.css';
	import { scrollRevealNav } from '@dawn-studio/scroll-reveal-nav';
	import { page } from '$app/state';
	import { Button } from '@dawn-studio/astryx-svelte';
	import ThemeToggle from './ThemeToggle.svelte';
	import { store } from '$lib/store.svelte';

	let { theme, onTheme }: { theme: string; onTheme: (theme: string) => void } = $props();

	const tabs = [
		{ href: '/', label: 'Home' },
		{ href: '/browse', label: 'Browse' },
		{ href: '/my', label: 'My List' },
		{ href: '/gateway', label: 'Gateway' }
	];
	const active = (href: string) =>
		href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href);
</script>

<!-- Leaves with the scroll, back on any scroll up (conv-763). Pinned by src/lib/nav-seams.test.ts. -->
<header class="topbar scroll-reveal-nav" {@attach (bar) => scrollRevealNav(bar).destroy}>
	<a class="brand" href="/">Open<span>Movies</span></a>
	<nav class="toplinks">
		{#each tabs as t}<a class:on={active(t.href)} href={t.href}>{t.label}</a>{/each}
	</nav>
	<span class="theme"><ThemeToggle {theme} onchange={onTheme} /></span>
	{#if store.signedIn}
		<a class="who" href="/my">{store.session?.email}</a>
	{:else}
		<span class="signin"><Button href="/signin" variant="primary" size="sm">Sign in free</Button></span>
	{/if}
</header>

<nav class="bottombar" aria-label="Primary">
	{#each tabs as t}<a class:on={active(t.href)} href={t.href}>{t.label}</a>{/each}
</nav>

<style>
	.topbar {
		height: auto; gap: 10px; padding: 12px 16px; background: var(--bar); backdrop-filter: blur(8px);
		border-bottom: 1px solid var(--line);
	}
	.brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
	.brand span { color: var(--accent-soft); }
	.theme { margin-left: auto; display: inline-flex; }
	.toplinks { display: none; gap: 16px; margin-left: 8px; }
	.toplinks a { color: var(--muted); font-weight: 600; font-size: 14px; }
	.toplinks a.on { color: var(--text); }
	.who { flex: 0 1 auto; color: var(--muted); font-size: 13px; max-width: 40vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.signin { display: inline-flex; }
	@media (min-width: 760px) {
		.toplinks { display: flex; }
		.topbar { gap: 18px; }
	}
	.bottombar {
		position: fixed; left: 0; right: 0; bottom: 0; z-index: 40; display: grid; grid-template-columns: repeat(4, 1fr);
		background: var(--bar); border-top: 1px solid var(--line); padding-bottom: env(safe-area-inset-bottom);
	}
	.bottombar a { text-align: center; padding: 12px 4px; font-size: 13px; font-weight: 700; color: var(--muted); min-height: 48px; }
	.bottombar a.on { color: var(--accent-soft); }
	@media (min-width: 760px) { .bottombar { display: none; } }
</style>
