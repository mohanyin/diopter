import { lazy, type ReactNode, Suspense } from 'react';
import styles from './App.module.css';
import { Playground } from './playground/Playground';
import { Link, usePath } from './router';

const Docs = lazy(() => import('./docs/Docs'));

export function App(): ReactNode {
  const path = usePath();
  const isDocs = path === '/docs' || path.startsWith('/docs/');
  return (
    <div className={styles.app}>
      <header className={styles.header}>
        <Link href="/" className={styles.logo}>
          <img src="/favicon.svg" alt="" width={22} height={22} />
          Diopter
        </Link>
        <nav className={styles.nav} aria-label="Site">
          <Link href="/">Playground</Link>
          <Link href="/docs" aria-current={isDocs ? 'page' : undefined}>
            Docs
          </Link>
        </nav>
        <span className={styles.tagline}>A physically based magnifying glass for the web</span>
      </header>
      {path === '/' ? (
        <Playground />
      ) : isDocs ? (
        <Suspense fallback={<p className={styles.loading}>Loading…</p>}>
          <Docs path={path} />
        </Suspense>
      ) : (
        <main className={styles.notFound}>
          <h1>Page not found</h1>
          <p>
            There's nothing at <code>{path}</code>. Try the <Link href="/">playground</Link> or the{' '}
            <Link href="/docs">docs</Link>.
          </p>
        </main>
      )}
    </div>
  );
}
