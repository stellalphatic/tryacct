import { formatBytes, formatCpu, formatMs } from './logic.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const plot = { left: 96, right: 978, top: 22, bottom: 214 };

export function series(trace, key) {
  return (trace || []).filter(row => row.type === 'sample').map(row => ({ x: row.timeMs, y: row[key] }));
}

export function relative(points) {
  const measured = (points || []).filter(point => point.x != null && point.y != null);
  if (!measured.length) return [];
  const origin = measured[0].x;
  return measured.map(point => ({ x: point.x - origin, y: point.y }));
}

export function ledgerTrend(list, key) {
  return [...(list || [])].reverse().filter(item => item[key] != null).map((item, index) => ({ x: index, y: item[key] }));
}

function formatValue(unit, value) {
  if (value == null) return 'unknown';
  if (unit === 'bytes') return formatBytes(value);
  if (unit === 'cpu') return formatCpu(value);
  if (unit === 'ms') return formatMs(value);
  if (unit === 'count') return Number.isInteger(value) ? String(value) : Number(value).toFixed(1);
  return String(value);
}

function axisLabel(options, value) {
  if (options.relative) return `${(value / 1000).toFixed(1)} s`;
  if (options.index) return String(Math.round(value) + 1);
  return new Date(value).toLocaleTimeString();
}

export function lineChart(seriesList, unit, options = {}) {
  const prepared = (seriesList || []).map(item => ({
    name: item.name,
    tone: item.tone || 'primary',
    points: (options.relative ? relative(item.points) : (item.points || [])).filter(point => point.x != null && point.y != null)
  }));
  const all = prepared.flatMap(item => item.points);
  if (!all.length) return '<div class="chart-empty">No measured samples are available for this chart. Null values stay omitted.</div>';
  const lo = Math.min(...all.map(point => point.x));
  const hi = Math.max(...all.map(point => point.x));
  const max = Math.max(1, ...all.map(point => point.y));
  const x = value => plot.left + (value - lo) / Math.max(1, hi - lo) * (plot.right - plot.left);
  const y = value => plot.bottom - value / max * (plot.bottom - plot.top);
  const ticks = [0, 0.5, 1].map(part => {
    const yy = plot.bottom - part * (plot.bottom - plot.top);
    const tick = unit === 'ms' ? formatMs(Math.round(max * part)) : formatValue(unit, max * part);
    return `<line class="grid" x1="${plot.left}" y1="${yy}" x2="${plot.right}" y2="${yy}"/><text x="${plot.left - 8}" y="${yy + 4}" text-anchor="end">${esc(tick)}</text>`;
  }).join('');
  const markValues = hi === lo ? [lo] : [lo, (lo + hi) / 2, hi];
  const marks = markValues.map((value, index) => {
    const anchor = markValues.length === 1 ? 'middle' : index === 0 ? 'start' : index === markValues.length - 1 ? 'end' : 'middle';
    return `<text x="${x(value).toFixed(1)}" y="240" text-anchor="${anchor}">${esc(axisLabel(options, value))}</text>`;
  }).join('');
  const lines = prepared.map(item => {
    if (!item.points.length) return '';
    const points = item.points.map(point => `${x(point.x).toFixed(1)},${y(point.y).toFixed(1)}`).join(' ');
    const last = item.points.at(-1);
    const varies = item.points.some(point => point.y !== item.points[0].y);
    const area = prepared.length === 1 && item.points.length > 1 && varies
      ? `<polygon class="area ${item.tone}" points="${x(item.points[0].x).toFixed(1)},${plot.bottom} ${points} ${x(last.x).toFixed(1)},${plot.bottom}"/>`
      : '';
    return `${area}<polyline class="series ${item.tone}" points="${points}"/><circle class="dot ${item.tone}" cx="${x(last.x).toFixed(1)}" cy="${y(last.y).toFixed(1)}" r="3.5"/>`;
  }).join('');
  const flat = all.every(point => point.y === 0) ? ' All recorded samples are 0.' : '';
  const span = options.index
    ? `${all.length} measured attempts, oldest to newest`
    : `${axisLabel(options, lo)} to ${axisLabel(options, hi)}`;
  const legend = prepared.length > 1
    ? `<div class="legend">${prepared.map(item => `<span><i class="swatch ${item.tone === 'secondary' ? 'second' : ''}"></i>${esc(item.name)}</span>`).join('')}</div>`
    : '';
  const payload = esc(JSON.stringify({ unit, relative: !!options.relative, index: !!options.index, lo, hi, series: prepared, plot }));
  return `<figure class="chart" data-chart="${payload}">
    <svg viewBox="0 0 1000 260" role="img" aria-label="${esc(options.label || 'Measured timeline')}">
      ${ticks}
      <line class="axis" x1="${plot.left}" y1="${plot.bottom}" x2="${plot.right}" y2="${plot.bottom}"/>
      ${lines}
      ${marks}
      <line class="cursor" x1="${plot.left}" y1="${plot.top}" x2="${plot.left}" y2="${plot.bottom}" hidden/>
    </svg>
    ${legend}
    <figcaption>
      <span>${esc(span)}${esc(flat)}</span>
      <span>${prepared.map(item => `${esc(item.name)} ${esc(formatValue(unit, item.points.at(-1)?.y))}`).join(' · ')}</span>
    </figcaption>
    <div class="chart-tip" hidden></div>
  </figure>`;
}

export function bindCharts(root) {
  root.querySelectorAll('[data-chart]').forEach(figure => {
    const svg = figure.querySelector('svg');
    const tip = figure.querySelector('.chart-tip');
    const cursor = figure.querySelector('.cursor');
    let model;
    try { model = JSON.parse(figure.getAttribute('data-chart')); } catch { return; }
    const move = event => {
      const box = svg.getBoundingClientRect();
      const left = box.left + model.plot.left / 1000 * box.width;
      const right = box.left + model.plot.right / 1000 * box.width;
      const ratio = Math.min(1, Math.max(0, (event.clientX - left) / Math.max(1, right - left)));
      const target = model.lo + ratio * Math.max(1, model.hi - model.lo);
      const rows = model.series.map(item => {
        if (!item.points.length) return null;
        const nearest = item.points.reduce((best, point) => Math.abs(point.x - target) < Math.abs(best.x - target) ? point : best);
        return { name: item.name, point: nearest };
      }).filter(Boolean);
      if (!rows.length) return;
      const x = model.plot.left + (rows[0].point.x - model.lo) / Math.max(1, model.hi - model.lo) * (model.plot.right - model.plot.left);
      cursor.removeAttribute('hidden');
      cursor.setAttribute('x1', x.toFixed(1));
      cursor.setAttribute('x2', x.toFixed(1));
      const when = model.index ? `Attempt ${Math.round(rows[0].point.x) + 1}` : model.relative ? `${(rows[0].point.x / 1000).toFixed(2)} s` : new Date(rows[0].point.x).toLocaleTimeString();
      tip.hidden = false;
      tip.innerHTML = `<strong>${esc(when)}</strong>${rows.map(row => `<span>${esc(row.name)} ${esc(formatValue(model.unit, row.point.y))}</span>`).join('')}`;
      const tipLeft = Math.min(box.width - 160, Math.max(8, event.clientX - box.left + 12));
      tip.style.left = `${tipLeft}px`;
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerleave', () => { tip.hidden = true; cursor.setAttribute('hidden', ''); });
  });
}

export function statusMix(list) {
  const order = ['ok', 'leftovers', 'timeout', 'command-failed', 'infra-error', 'admission-refused'];
  const counts = order.map(status => [status, list.filter(item => item.status === status).length]).filter(([, count]) => count);
  const total = list.length || 1;
  return `<div class="mix" role="img" aria-label="Attempt status mix">${counts.map(([status, count]) => `<span class="mix-${esc(status)}" style="width:${(count / total) * 100}%" title="${esc(status)} ${count}"></span>`).join('')}</div>
    <div class="mix-legend">${counts.map(([status, count]) => `<span><i class="mix-${esc(status)}"></i>${esc(status)} ${count}</span>`).join('')}</div>`;
}

export function metricBars(list, key, format) {
  const rows = (list || []).filter(item => item[key] != null).slice(0, 8);
  if (!rows.length) return '<p class="hint">No measured values are available for this chart.</p>';
  const max = Math.max(1, ...rows.map(item => item[key]));
  return `<div class="bars">${rows.map(item => `<a class="bar" href="/attempts/${esc(item.attemptId)}" data-attempt="${esc(item.attemptId)}"><span class="mono">${esc(item.attemptId)}</span><i style="width:${Math.max(4, item[key] / max * 100)}%"></i><b>${esc(format(item[key]))}</b></a>`).join('')}</div>`;
}

export function wallBars(list) {
  return metricBars(list, 'wallTimeMs', value => `${Number(value).toLocaleString()} ms`);
}
