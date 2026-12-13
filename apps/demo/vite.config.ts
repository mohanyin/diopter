import { readFileSync } from 'node:fs';
import mdx from '@mdx-js/rollup';
import rehypeShiki from '@shikijs/rehype';
import react from '@vitejs/plugin-react';
import rehypeSlug from 'rehype-slug';
import remarkGfm from 'remark-gfm';
import { defineConfig, type UserConfig } from 'vite';

interface VercelHeaders {
  headers: { source: string; headers: { key: string; value: string }[] }[];
}

/**
 * The headers Vercel sends for every page (CSP included), so `vite preview` (and the Playwright smoke that runs
 * against it) serves the production build under the same policy as the deployment.
 */
function vercelPageHeaders(): Record<string, string> {
  const config = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as VercelHeaders;
  const all = config.headers.find((h) => h.source === '/(.*)');
  return Object.fromEntries((all?.headers ?? []).map((h) => [h.key, h.value]));
}

const config: UserConfig = defineConfig({
  plugins: [
    {
      enforce: 'pre',
      ...mdx({
        remarkPlugins: [remarkGfm],
        rehypePlugins: [
          rehypeSlug,
          [
            rehypeShiki,
            {
              themes: { light: 'github-light', dark: 'github-dark' },
              defaultColor: false,
            },
          ],
        ],
      }),
    },
    react({ include: /\.(mdx|tsx|ts)$/ }),
  ],
  build: {
    // Never inline assets as data: URLs: the CSP's img-src allows only 'self' and blob: (the library's maps).
    assetsInlineLimit: 0,
    target: 'es2022',
    sourcemap: true,
  },
  preview: { headers: vercelPageHeaders() },
});

export default config;
