/** The docs site (DEMO-M7, DEMO-S4): MDX pages with build-time Shiki highlighting, in a sidebar layout. */
import type { MDXComponents } from 'mdx/types';
import { type ComponentType, type ReactNode, useEffect } from 'react';
import { Link } from '../router';
import Api from './api.mdx';
import Browsers from './browsers.mdx';
import { CodeBlock } from './CodeBlock';
import styles from './Docs.module.css';
import HowItWorks from './how-it-works.mdx';
import GettingStarted from './index.mdx';
import Presets from './presets.mdx';
import Troubleshooting from './troubleshooting.mdx';

interface Page {
  path: string;
  title: string;
  Content: ComponentType<{ components?: MDXComponents }>;
}

export const PAGES: Page[] = [
  { path: '/docs', title: 'Getting started', Content: GettingStarted },
  { path: '/docs/api', title: 'API reference', Content: Api },
  { path: '/docs/presets', title: 'Presets', Content: Presets },
  { path: '/docs/how-it-works', title: 'How it works', Content: HowItWorks },
  { path: '/docs/browsers', title: 'Browser support', Content: Browsers },
  { path: '/docs/troubleshooting', title: 'Troubleshooting', Content: Troubleshooting },
];

const components: MDXComponents = {
  a: ({ href = '', ...props }) =>
    href.startsWith('/') || href.startsWith('#') ? (
      <Link href={href} {...props} />
    ) : (
      <a href={href} {...props} />
    ),
  pre: CodeBlock,
};

export default function Docs({ path }: { path: string }): ReactNode {
  const page = PAGES.find((p) => p.path === path);
  useEffect(() => {
    document.title = page ? `${page.title} · Diopter` : 'Not found · Diopter';
  }, [page]);
  return (
    <div className={styles.docs}>
      <nav className={styles.sidebar} aria-label="Docs">
        {PAGES.map((p) => (
          <Link key={p.path} href={p.path}>
            {p.title}
          </Link>
        ))}
        <Link href="/">Playground</Link>
      </nav>
      <main className={styles.content}>
        {page ? (
          <page.Content components={components} />
        ) : (
          <>
            <h1>Page not found</h1>
            <p>
              No docs page at <code>{path}</code>.
            </p>
          </>
        )}
      </main>
    </div>
  );
}
