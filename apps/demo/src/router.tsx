/** A tiny client router: the History API, a path hook and a <Link> that doesn't reload the page. */
import { type AnchorHTMLAttributes, type MouseEvent, type ReactNode, useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

if (typeof window !== 'undefined') window.addEventListener('popstate', emit);

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Paths are compared without a trailing slash. */
export function normalize(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

export function usePath(): string {
  return useSyncExternalStore(
    subscribe,
    () => normalize(location.pathname),
    () => '/',
  );
}

export function navigate(to: string): void {
  const url = new URL(to, location.href);
  if (url.pathname === location.pathname && url.search === location.search && url.hash) {
    history.pushState(null, '', url);
    document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView();
    return;
  }
  history.pushState(null, '', url);
  emit();
  if (url.hash) {
    requestAnimationFrame(() =>
      document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView(),
    );
  } else window.scrollTo(0, 0);
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children?: ReactNode };

/** Same-origin links navigate in place; modified clicks, other origins and `target` behave like a plain <a>. */
export function Link({ href, onClick, ...rest }: LinkProps): ReactNode {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (rest.target || rest.download !== undefined) return;
    const url = new URL(href, location.href);
    if (url.origin !== location.origin) return;
    e.preventDefault();
    navigate(href);
  };
  const path = typeof location === 'undefined' ? '' : normalize(location.pathname);
  const current = normalize(new URL(href, 'http://x').pathname) === path && !href.includes('#');
  return <a href={href} onClick={handle} aria-current={current ? 'page' : undefined} {...rest} />;
}
