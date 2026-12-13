/** Parameter tables for /docs/api, generated from the playground's schema (rows: paramDocs.ts). */
import type { ReactNode } from 'react';
import type { Group } from '../schema';
import styles from './ApiDocs.module.css';
import { lightRows, type ParamRow, type Part, paramRows, splitCode } from './paramDocs';

/** Text with `backtick` code spans. */
function Inline({ text }: { text: string }): ReactNode {
  return splitCode(text).map((piece, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: static text split once
    i % 2 ? <code key={i}>{piece}</code> : <span key={i}>{piece}</span>,
  );
}

function PartView({ part }: { part: Part }): ReactNode {
  return (
    <>
      {part.label && <span className={styles.member}>{part.label} </span>}
      {part.code && <code>{part.code}</code>}
      {part.code && part.text ? ' ' : null}
      {part.text && <span className={part.code ? styles.muted : undefined}>{part.text}</span>}
    </>
  );
}

function Rows({ rows, defaults }: { rows: ParamRow[]; defaults: boolean }): ReactNode {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.params}>
        <thead>
          <tr>
            <th className={styles.colField}>Field</th>
            <th className={styles.colValues}>Values</th>
            {defaults && <th className={styles.colDefault}>Default</th>}
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.path} data-path={r.path}>
              <td>
                <code className={styles.path}>{r.path}</code>
                <span className={styles.label}>{r.label}</span>
              </td>
              <td>
                {r.values.map((p, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: alternatives in schema order
                  <div key={i} className={styles.value}>
                    <PartView part={p} />
                  </div>
                ))}
              </td>
              {defaults && (
                <td>
                  <PartView part={r.default} />
                </td>
              )}
              <td>
                <Inline text={r.help} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every field of one parameter group: path, playground label, values, default and notes. */
export function ParamTable({ group }: { group: Group }): ReactNode {
  return <Rows rows={paramRows(group)} defaults />;
}

/** The fields of one light in `environment.lights`. */
export function LightTable({ type }: { type: 'directional' | 'positional' }): ReactNode {
  return <Rows rows={lightRows(type)} defaults={false} />;
}
