// @ts-check

import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { defineConfig, fontProviders } from 'astro/config';
import { remarkLanguageSections } from './src/plugins/remark-language-sections.ts';
import { remarkSkillMatrix } from './src/plugins/remark-skill-matrix.ts';
import { dreamchimeEditorIntegration } from './editor-studio/integration.mjs';

// https://astro.build/config
export default defineConfig({
	site: 'https://littledreamchime.github.io',
	integrations: [mdx(), sitemap(), dreamchimeEditorIntegration()],
	prefetch: true,
	markdown: {
		remarkPlugins: [remarkLanguageSections, remarkSkillMatrix],
	},
	fonts: [
		{
			provider: fontProviders.local(),
			name: 'Atkinson',
			cssVariable: '--font-atkinson',
			fallbacks: ['sans-serif'],
			options: {
				variants: [
					{
						src: ['./src/assets/fonts/atkinson-regular.woff'],
						weight: 400,
						style: 'normal',
						display: 'swap',
					},
					{
						src: ['./src/assets/fonts/atkinson-bold.woff'],
						weight: 700,
						style: 'normal',
						display: 'swap',
					},
				],
			},
		},
	],
});
