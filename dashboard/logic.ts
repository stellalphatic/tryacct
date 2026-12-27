export function display(value) { return value == null ? 'unknown' : String(value); }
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
