<script lang="ts">
	import { IconButton } from '@dawn-studio/astryx-svelte';
	import { nextTheme } from '@dawn-studio/theme';
	import Moon from '@lucide/svelte/icons/moon';
	import Sun from '@lucide/svelte/icons/sun';

	let { theme, onchange }: { theme: string; onchange: (theme: string) => void } = $props();
	const next = $derived(nextTheme(theme));
	const label = $derived(`Switch to ${next} theme`);
</script>

<IconButton {label} tooltip={label} variant="ghost" onclick={() => onchange(next)}>
	{#if next === 'light'}<Sun size={20} aria-hidden="true" />{:else}<Moon size={20} aria-hidden="true" />{/if}
</IconButton>
