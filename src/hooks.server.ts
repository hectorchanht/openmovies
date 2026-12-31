import type { Handle } from '@sveltejs/kit';
import { themeHead } from '$lib/theme';

// Runs at build time (adapter-static renders the SPA fallback) and in dev.
export const handle: Handle = ({ event, resolve }) =>
	resolve(event, { transformPageChunk: ({ html }) => html.replace('%openmovies.theme%', themeHead) });
