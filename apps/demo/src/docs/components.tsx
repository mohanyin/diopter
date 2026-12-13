/** Live tables for the docs, computed from the library's own exports so they can't drift from it. */
import { computeOptics, environments, materials, type PresetName, presets } from '@mohanyin/diopter';
import type { ReactNode } from 'react';
import { Link } from '../router';

const fmt = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '∞');
const mm = (v: unknown) => (typeof v === 'number' ? `${v} mm` : String(v));

export function PresetTable(): ReactNode {
  return (
    <table>
      <thead>
        <tr>
          <th>Preset</th>
          <th>Diameter</th>
          <th>Material</th>
          <th>Height</th>
          <th>Focal length</th>
          <th>Magnification</th>
        </tr>
      </thead>
      <tbody>
        {(Object.keys(presets) as PresetName[]).map((name) => {
          const p = presets[name];
          const o = computeOptics({ preset: name });
          return (
            <tr key={name}>
              <td>
                <Link href={`/?preset=${name}`}>
                  <code>{name}</code>
                </Link>
              </td>
              <td>{mm(p.geometry.diameter)}</td>
              <td>{typeof p.material === 'string' ? p.material : 'custom'}</td>
              <td>{mm(p.placement.height)}</td>
              <td>{Number.isFinite(o.focalLengthMm) ? `${fmt(o.focalLengthMm)} mm` : '∞ (flat)'}</td>
              <td>
                {fmt(o.magnification, 2)}×{o.inverted ? ' (inverted)' : ''}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function MaterialTable(): ReactNode {
  return (
    <table>
      <thead>
        <tr>
          <th>Material</th>
          <th>n_d</th>
          <th>Abbe V_d</th>
          <th>Tint</th>
        </tr>
      </thead>
      <tbody>
        {Object.entries(materials).map(([name, m]) => (
          <tr key={name}>
            <td>
              <code>{name}</code>
            </td>
            <td>{m.ior}</td>
            <td>{m.abbe}</td>
            <td>{m.absorption ? m.absorption.color : 'none'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function EnvironmentList(): ReactNode {
  return (
    <>
      {Object.keys(environments).map((name, i, all) => (
        <span key={name}>
          <code>{name}</code>
          {i < all.length - 1 ? ', ' : ''}
        </span>
      ))}
    </>
  );
}
