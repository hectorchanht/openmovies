import { themeInitScript, type ThemeOptions } from '@dawn-studio/theme';
import tokens from '../tokens.css?raw';

/** `--bg` of each theme, read from the tokens: the browser bar follows the page. */
const [dark, light] = [...tokens.matchAll(/--bg:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1]);

/** First open is dark; a saved choice wins. */
export const THEME: ThemeOptions = {
	storageKey: 'openmovies:theme:v1',
	themes: ['dark', 'light'],
	defaultTheme: 'dark',
	colors: { dark, light }
};

/** Goes into the shell <head>: theme and colours are set before the first paint. */
export const themeHead = (): string =>
	`<style>${tokens.replace(/\/\*[\s\S]*?\*\//g, '').trim()}</style>\n\t\t<script>${themeInitScript(THEME)}</script>`;
