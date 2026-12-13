import { type ComponentPropsWithoutRef, type ReactNode, useRef, useState } from 'react';
import styles from './Docs.module.css';

/** A Shiki-highlighted <pre> (from the MDX pipeline) with a copy button. */
export function CodeBlock(props: ComponentPropsWithoutRef<'pre'>): ReactNode {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.codeBlock}>
      <pre ref={ref} {...props} />
      <button
        type="button"
        className={styles.copy}
        onClick={async () => {
          await navigator.clipboard.writeText(ref.current?.textContent ?? '').catch(() => undefined);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
