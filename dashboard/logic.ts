export function display(value) { return value == null ? 'unknown' : String(value); }
export function formatBytes(value) {
  if (value == null) return 'unknown';
  const sign = value < 0 ? '-' : '';
  const n = Math.abs(value);
  if (n < 1024) return `${sign}${n} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  const tier = Math.min(Math.floor(Math.log(n) / Math.log(1024)) - 1, units.length - 1);
  const scaled = n / 1024 ** (tier + 1);
  return `${sign}${scaled.toFixed(scaled < 10 ? 1 : 0)} ${units[tier]}`;
}
export function formatCpu(value) { return value == null ? 'unknown' : `${(value / 1e6).toFixed(1)} ms`; }
export function routeFor(view, id) { return view === 'detail' && id ? `#/attempt/${encodeURIComponent(id)}` : view === 'live' && id ? `#/live/${encodeURIComponent(id)}` : `#/${view}`; }
export function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'attempt' && /^\d+-\d+$/.test(parts[1] || '')) return { view: 'detail', id: parts[1] };
  if (parts[0] === 'live' && /^\d+$/.test(parts[1] || '')) return { view: 'live', id: parts[1] };
  return { view: ['overview', 'new', 'compare', 'probe'].includes(parts[0]) ? parts[0] : 'overview', id: null };
}
export function validateMicrovmWorkspace(backend, workspace) {
  if (backend === 'microvm' && !workspace?.trim()) throw new Error('microVM requires a named workspace');
}
export function compareLedgers(a, b) {
  if (a.backend !== b.backend) return { refusal: 'Different backends' };
  if (a.measurementMethod !== b.measurementMethod) return { refusal: 'Different measurement methods' };
  if ([a.status,b.status].includes('admission-refused')) return { refusal: 'Admission refusal' };
  const delta = {};
  for (const key of ['wallTimeMs','cpuTimeNs','peakMemoryBytes']) delta[key] = a[key] == null || b[key] == null ? null : b[key] - a[key];
  return { delta };
}
export function microvmEnabled(probe) { return probe.microvmAvailable === true; }
export function guestSampleNotice(backend, samples) {
  return backend === 'microvm' && !samples.some(x => x.type === 'sample')
    ? 'Periodic guest samples are unavailable. Guest lifecycle events appear below.'
    : '';
}
