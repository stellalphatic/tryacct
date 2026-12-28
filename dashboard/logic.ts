export function display(value) { return value == null ? 'unknown' : String(value); }

export function commandText(value) {
  if (!Array.isArray(value) || !value.length || value.some(item => typeof item !== 'string')) return 'unknown';
  return value.join(' ');
}

export function median(values) {
  const nums = (values || []).filter(value => value != null && Number.isFinite(Number(value))).map(Number).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

export function recordedDelta(before, after) {
  return before == null || after == null ? null : after - before;
}

export function compareLedgers(a, b) {
  if (a.backend !== b.backend) return { refusal: 'Different backends' };
  if (a.measurementMethod !== b.measurementMethod) return { refusal: 'Different measurement methods' };
  if ([a.status, b.status].includes('admission-refused')) return { refusal: 'Admission refusal' };
  const delta = {};
  for (const key of ['wallTimeMs', 'cpuTimeNs', 'peakMemoryBytes']) delta[key] = a[key] == null || b[key] == null ? null : b[key] - a[key];
  return { delta };
}

export function microvmEnabled(probe) { return probe.microvmAvailable === true; }

export function guestSampleNotice(backend, records) {
  return backend === 'microvm' && !(records || []).some(x => x.type === 'sample')
    ? 'Periodic guest samples are unavailable. Guest lifecycle events appear below.'
    : '';
}

export function formatBytes(value) {
  if (value == null) return 'unknown';
  const n = Number(value);
  if (!Number.isFinite(n)) return 'unknown';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs < 1024) return `${sign}${abs} B`;
  if (abs < 1024 ** 2) return `${sign}${(abs / 1024).toFixed(1)} KiB`;
  if (abs < 1024 ** 3) return `${sign}${(abs / 1024 ** 2).toFixed(1)} MiB`;
  return `${sign}${(abs / 1024 ** 3).toFixed(2)} GiB`;
}

export function formatCpu(ns) {
  if (ns == null) return 'unknown';
  const n = Number(ns);
  if (!Number.isFinite(n)) return 'unknown';
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(2)} ms`;
  if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(1)} µs`;
  return `${n} ns`;
}

export function formatMs(value) {
  if (value == null) return 'unknown';
  return `${Number(value).toLocaleString()} ms`;
}

export function formatDelta(value, format) {
  if (value == null) return 'unknown';
  const n = Number(value);
  if (!Number.isFinite(n)) return 'unknown';
  const text = format(Math.abs(n));
  if (n > 0) return `+${text}`;
  if (n < 0) return `-${text}`;
  return text;
}

export function slug(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function parseRoute(pathname) {
  const parts = String(pathname || '/').split('/').filter(Boolean);
  if (!parts.length || parts[0] === 'overview') return { view: 'overview' };
  if (parts[0] === 'new') return { view: 'new' };
  if (parts[0] === 'compare') return { view: 'compare' };
  if (parts[0] === 'probe') return { view: 'probe' };
  if (parts[0] === 'docs') return { view: 'docs' };
  if (parts[0] === 'proofs') return { view: 'proofs' };
  if (parts[0] === 'history') return { view: 'history' };
  if (parts[0] === 'live' && /^\d+$/.test(parts[1] || '')) return { view: 'live', id: parts[1] };
  if (parts[0] === 'attempts' && /^\d+-\d+$/.test(parts[1] || '')) return { view: 'detail', id: parts[1] };
  return { view: 'missing' };
}

export function routePath(view, id) {
  if (view === 'detail') return `/attempts/${id}`;
  if (view === 'live') return `/live/${id}`;
  if (view === 'overview') return '/';
  return `/${view}`;
}

export function mibToBytes(value) {
  if (value === '' || value == null) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Memory must be a whole number of MiB');
  return n * 1048576;
}
