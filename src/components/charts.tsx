import { useState } from 'react';
import { compact, money } from '../lib/format';

export interface Series { name: string; color: string; values: number[] }

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};

/** Grouped vertical bars with a per-category hover tooltip, a legend, and a table view. */
export function GroupedBars({ categories, series, height = 240, label, format = money, axisFormat = compact }: {
  categories: string[]; series: Series[]; height?: number; label: string; format?: (n: number) => string; axisFormat?: (n: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const W = 640, H = height, padL = 56, padB = 28, padT = 12, padR = 8;
  const max = niceMax(Math.max(...series.flatMap((s) => s.values), 0));
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const groupW = plotW / categories.length;
  const gap = 2;
  const barW = Math.min(28, (groupW * 0.6 - gap * (series.length - 1)) / series.length);
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);

  return (
    <div className="chart">
      <div className="chart-head">
        {series.length > 1 && (
          <div className="legend">
            {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}
          </div>
        )}
        <button className="link small" onClick={() => setAsTable(!asTable)}>{asTable ? 'Show chart' : 'View as table'}</button>
      </div>
      {asTable ? (
        <table className="compact">
          <thead><tr><th /> {series.map((s) => <th key={s.name} className="num">{s.name}</th>)}</tr></thead>
          <tbody>{categories.map((c, i) => <tr key={c}><td>{c}</td>{series.map((s) => <td key={s.name} className="num">{format(s.values[i])}</td>)}</tr>)}</tbody>
        </table>
      ) : (
        <div className="chart-svg-wrap">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} className="grid" />
                <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="axis">{axisFormat(t)}</text>
              </g>
            ))}
            {categories.map((c, i) => {
              const gx = padL + i * groupW;
              const totalW = series.length * barW + (series.length - 1) * gap;
              return (
                <g key={c}>
                  {hover === i && <rect x={gx + 2} y={padT} width={groupW - 4} height={plotH} className="hover-band" />}
                  {series.map((s, k) => {
                    const v = s.values[i];
                    const x = gx + (groupW - totalW) / 2 + k * (barW + gap);
                    const h = Math.max(0, padT + plotH - y(v));
                    const r = Math.min(4, barW / 2, h);
                    // Rounded top, square baseline.
                    return (
                      <path key={s.name} fill={s.color}
                        d={`M${x},${padT + plotH} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + barW - r} Q${x + barW},${y(v)} ${x + barW},${y(v) + r} V${padT + plotH} Z`} />
                    );
                  })}
                  <text x={gx + groupW / 2} y={H - 8} textAnchor="middle" className="axis">{c}</text>
                  <rect x={gx} y={padT} width={groupW} height={plotH + padB} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              );
            })}
            <line x1={padL} x2={W - padR} y1={padT + plotH} y2={padT + plotH} className="baseline" />
          </svg>
          {hover !== null && (
            <div className="tooltip" style={{ left: `${((padL + (hover + 0.5) * groupW) / W) * 100}%` }}>
              <strong>{categories[hover]}</strong>
              {series.map((s) => (
                <div key={s.name} className="tt-row"><i style={{ background: s.color }} />{s.name}<span>{format(s.values[hover])}</span></div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Horizontal bars for ranked lists, value labelled at the bar end. */
export function RankBars({ rows, color, format = compact }: { rows: { label: string; value: number; sub?: string }[]; color: string; format?: (n: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="rank-bars">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${format(r.value)}`}>
          <div className="rank-label"><span>{r.label}</span><span className="num">{format(r.value)}</span></div>
          <div className="rank-track"><div className="rank-fill" style={{ width: `${(r.value / max) * 100}%`, background: color }} /></div>
          {r.sub && <div className="muted small">{r.sub}</div>}
        </li>
      ))}
    </ul>
  );
}
