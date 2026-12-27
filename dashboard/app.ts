import { display, formatBytes, formatCpu, microvmEnabled, guestSampleNotice, routeFor, parseRoute, validateMicrovmWorkspace } from './logic.js';

const content = document.querySelector('#content');
const title = document.querySelector('#title');
const refresh = document.querySelector('#refresh');
let authToken = '';
let route = { view: 'overview', id: null };
let timer = null;
let generation = 0;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fmt = (value, suffix = '') => value == null ? 'unknown' : `${Number(value).toLocaleString()}${suffix}`;
const ms = value => value == null ? 'unknown' : `${Number(value).toLocaleString()} ms`;
const badge = value => `<span class="badge ${esc(value)}">${esc(value)}</span>`;
const field = (label, value) => `<div class="metric"><span class="label">${esc(label)}</span><strong>${esc(value)}</strong></div>`;
const link = (view, label, id, className = 'button') => `<a class="${className}" href="${routeFor(view, id)}">${esc(label)}</a>`;
const sentence = value => value == null || value === '' ? 'unknown' : String(value);

async function api(path, options = {}) {
  const request = () => fetch('/api' + path, { ...options, headers: { 'content-type': 'application/json', ...(authToken ? { authorization: `Bearer ${authToken}` } : {}) } });
  let response = await request();
  if (response.status === 401) {
    authToken = window.prompt('Local TryAcct access token') || '';
    if (authToken) response = await request();
  }
  if (!response.ok) {
    let data = {};
    try { data = await response.json(); } catch {}
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  const type = response.headers.get('content-type')?.split(';', 1)[0];
  return type === 'application/json' || type?.endsWith('+json') ? response.json() : response.text();
}

function skeleton() {
  content.innerHTML = `<div class="skeleton-grid" aria-label="Loading view"><div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div></div><div class="skeleton skeleton-panel"><div class="skeleton skeleton-heading"></div><div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div></div>`;
}
function showError(error) {
  content.innerHTML = `<div class="state error" role="alert"><span class="state-icon">!</span><h2>Could not load this view</h2><p>${esc(error.message)}</p><button class="button" id="retry">Retry view</button></div>`;
  document.querySelector('#retry').onclick = () => renderRoute();
}
function parseTrace(raw) { return raw.split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }); }
const memorySeries = trace => trace.filter(item => item.type === 'sample').map(item => ({ x: item.timeMs, y: item.memoryCurrentBytes }));
const cpuSeries = trace => trace.filter(item => item.type === 'sample').map(item => ({ x: item.timeMs, y: item.cpuUsageNs }));
function chart(primary, secondary = [], unit = 'bytes', label = 'Measured samples') {
  const a = primary.filter(point => point.x != null && point.y != null);
  const b = secondary.filter(point => point.x != null && point.y != null);
  const all = [...a, ...b];
  if (!all.length) return '<div class="chart-empty">No measured samples available. Unknown values are omitted.</div>';
  const low = Math.min(...all.map(point => point.x));
  const high = Math.max(...all.map(point => point.x));
  const maximum = Math.max(1, ...all.map(point => point.y));
  const x = value => 76 + (value - low) / Math.max(1, high - low) * 884;
  const y = value => 220 - value / maximum * 190;
  const points = series => series.map(point => `${x(point.x).toFixed(1)},${y(point.y).toFixed(1)}`).join(' ');
  const format = unit === 'bytes' ? formatBytes : formatCpu;
  const ticks = [0, 0.5, 1].map(part => `<line x1="76" y1="${220 - part * 190}" x2="960" y2="${220 - part * 190}" class="gridline"/><text x="66" y="${225 - part * 190}" text-anchor="end">${esc(format(maximum * part))}</text>`).join('');
  const elapsed = Math.max(0, high - low);
  const dot = (point, color) => point ? `<circle cx="${x(point.x).toFixed(1)}" cy="${y(point.y).toFixed(1)}" r="5" fill="${color}"/>` : '';
  return `<div class="chart-frame"><div class="chart-heading"><span>${esc(label)}</span><strong>Latest ${esc(format((b.length ? b : a).at(-1).y))}</strong></div><svg class="chart" viewBox="0 0 1000 270" role="img" aria-label="${esc(label)} over time, ${esc(unit)}"><text x="76" y="12">${esc(unit === 'bytes' ? 'Memory' : 'CPU time')} · ${esc(unit)}</text>${ticks}<line x1="76" y1="220" x2="960" y2="220" class="axis"/><polyline points="${points(a)}" class="series-primary"/>${b.length ? `<polyline points="${points(b)}" class="series-secondary"/>` : ''}${dot(a.at(-1), '#65ddbe')}${dot(b.at(-1), '#e7bf7d')}<text x="76" y="250">0 s</text><text x="960" y="250" text-anchor="end">${(elapsed / 1000).toFixed(1)} s</text><text x="520" y="268" text-anchor="middle">Time since first sample</text></svg></div>`;
}
function eventRows(trace) {
  const events = trace.filter(item => item.type === 'event' || item.type === 'process').sort((a, b) => a.timeMs - b.timeMs);
  if (!events.length) return '<p class="subtle">Waiting for recorded events…</p>';
  return events.map(item => `<div class="event"><span class="event-kind">${esc(item.type === 'event' ? item.event : 'process')}</span><span>${esc(item.type === 'event' ? item.reason || 'Lifecycle' : `PID ${item.pid} · ${item.comm}`)}</span><time>${esc(new Date(item.timeMs).toLocaleTimeString())}</time></div>`).join('');
}
function navigate(view, id = null) { window.location.hash = routeFor(view, id); }
async function renderRoute() {
  clearTimeout(timer);
  const current = ++generation;
  route = parseRoute(window.location.hash);
  document.querySelectorAll('nav a').forEach(node => node.classList.toggle('active', node.dataset.view === route.view));
  title.textContent = ({ overview: 'Overview', new: 'New run', compare: 'Compare attempts', probe: 'Host probe', detail: 'Attempt detail', live: 'Live run' })[route.view];
  skeleton();
  try {
    if (route.view === 'overview') await overview();
    if (route.view === 'new') await newRun();
    if (route.view === 'compare') await compare();
    if (route.view === 'probe') await probe();
    if (route.view === 'detail') await detail(route.id);
    if (route.view === 'live') await live(route.id, current);
  } catch (error) { if (current === generation) showError(error); }
}

async function overview() {
  const list = await api('/attempts');
  if (!list.length) {
    content.innerHTML = `<div class="state empty"><span class="state-icon">∅</span><span class="eyebrow">NO ATTEMPTS RECORDED</span><h2>Make your first measured run</h2><p>Run <code>./tryacct run -- echo hello</code> or start a command here.</p>${link('new', 'New run →', null, 'button primary')}</div>`;
    return;
  }
  const ok = list.filter(item => item.status === 'ok').length;
  const leftovers = list.filter(item => item.leftoverCount > 0).length;
  content.innerHTML = `<div class="section-intro"><div><span class="eyebrow">LOCAL RECORDS</span><p>Every value comes from an archived ledger. Open an attempt for its trace.</p></div>${link('new', '＋ New run', null, 'button primary')}</div><div class="grid summary-grid">${field('Recorded attempts', list.length)}${field('Completed OK', ok)}${field('Runs with leftovers', leftovers)}${field('Latest backend', sentence(list[0].backend))}</div><section class="panel"><div class="panel-head"><div><span class="eyebrow">ATTEMPT REGISTER</span><h2>Recent attempts</h2></div><span class="panel-meta">${list.length} records</span></div><p class="scroll-note">Scroll horizontally to inspect every field on a narrow screen.</p><div class="tablewrap"><table><thead><tr><th>Attempt</th><th>Status</th><th>Backend</th><th>Method</th><th>Enforcement</th><th>Wall time</th><th>Peak memory</th><th>I/O write</th><th>Leftovers</th></tr></thead><tbody>${list.map(item => `<tr><td><a href="${routeFor('detail', item.attemptId)}" class="mono">${esc(item.attemptId)}</a></td><td>${badge(item.status)}</td><td>${esc(sentence(item.backend))}</td><td>${esc(sentence(item.measurementMethod))}</td><td>${esc(sentence(item.enforcement))}</td><td>${esc(ms(item.wallTimeMs))}</td><td>${esc(formatBytes(item.peakMemoryBytes))}</td><td>${esc(formatBytes(item.ioWriteBytes))}</td><td>${esc(fmt(item.leftoverCount))}</td></tr>`).join('')}</tbody></table></div></section>`;
}

async function newRun() {
  const probe = await api('/probe');
  const ready = microvmEnabled(probe);
  content.innerHTML = `<div class="section-intro"><div><span class="eyebrow">EXECUTION</span><p>Arguments go directly to the runner. Shell expansion is never used.</p></div></div><div class="twocol form-layout"><section class="panel"><div class="panel-head"><div><span class="eyebrow">CONFIGURATION</span><h2>Start a measured attempt</h2></div></div><form id="runform"><div class="formgrid"><div class="field wide"><label for="preset">Presenter preset</label><select id="preset"><option value="">Custom command</option><option value="sleep">/bin/sleep 2</option><option value="orphan">Orphan fixture</option><option value="guest" ${ready ? '' : 'disabled'}>microVM /bin/true ${ready ? '' : '(unavailable)'}</option></select></div><div class="field wide"><label for="command">Command and arguments</label><input id="command" required placeholder="/bin/sleep 2" autocomplete="off"><span class="hint">Whitespace separates arguments. For spaces inside an argument, enter a JSON array.</span></div><div class="field"><label for="backend">Backend</label><select id="backend"><option value="process">Process / cgroup</option><option value="microvm" ${ready ? '' : 'disabled'}>microVM ${ready ? '' : '(unavailable)'}</option></select><span class="hint" id="backend-reason">${esc(ready ? 'Pinned guest ready' : sentence(probe.microvmReason))}</span></div><div class="field"><label for="workspace">Workspace name</label><input id="workspace" placeholder="optional for process"><span class="hint" id="workspace-hint">Required for microVM runs.</span></div><div class="field"><label for="memory">Memory limit · MiB</label><input id="memory" type="number" min="0" step="1" placeholder="unlimited"></div><div class="field"><label for="cpus">CPU quota · cores</label><input id="cpus" type="number" min="0" step="1" placeholder="unlimited"></div><div class="field"><label for="pids">PID limit</label><input id="pids" type="number" min="0" step="1" placeholder="unlimited"></div><div class="field"><label for="timeout">Timeout · seconds</label><input id="timeout" type="number" min="0" step="1" value="30"></div></div><div id="form-error" class="form-error" role="alert" hidden></div><div class="actions"><button class="button primary" type="submit">Start measured run →</button></div></form></section><aside class="panel guidance"><span class="eyebrow">PRESENTER NOTES</span><h2>What this run records</h2><p>TryAcct captures the command attempt, its process tree, time, CPU, memory, I/O, leftovers, workspace backend, ledger, and trace.</p><div class="callout">Process supervision and optional cgroup control are resource accounting. They are not a security sandbox.</div><p class="subtle">Unknown measurements stay unknown. A microVM label appears only after the guest actually launches.</p></aside></div>`;
  const form = document.querySelector('#runform');
  const preset = form.querySelector('#preset');
  const workspaceInput = form.querySelector('#workspace');
  const guestPreset = preset.querySelector('option[value=guest]');
  const updateGuestPreset = () => { guestPreset.disabled = !ready || !workspaceInput.value.trim(); };
  workspaceInput.addEventListener('input', updateGuestPreset);
  updateGuestPreset();
  preset.onchange = () => {
    if (preset.value === 'sleep') form.querySelector('#command').value = '/bin/sleep 2';
    if (preset.value === 'orphan') form.querySelector('#command').value = './fixtures/orphan-server.sh';
    if (preset.value === 'guest') { form.querySelector('#command').value = '/bin/true'; form.querySelector('#backend').value = 'microvm'; form.querySelector('#workspace').focus(); }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const errorBox = form.querySelector('#form-error');
    const submit = form.querySelector('[type=submit]');
    errorBox.hidden = true;
    try {
      const raw = form.querySelector('#command').value.trim();
      const argv = raw.startsWith('[') ? JSON.parse(raw) : raw.split(/\s+/);
      if (!Array.isArray(argv) || !argv.length || argv.some(value => typeof value !== 'string' || !value)) throw new Error('Enter a command and its arguments');
      const backend = form.querySelector('#backend').value;
      const workspace = form.querySelector('#workspace').value.trim();
      validateMicrovmWorkspace(backend, workspace);
      const body = { argv, backend, workspace };
      for (const key of ['cpus', 'pids', 'timeout']) { const value = form.querySelector('#' + key).value; if (value) body[key] = Number(value); }
      const memory = form.querySelector('#memory').value;
      if (memory) body.memory = Number(memory) * 1024 * 1024;
      submit.disabled = true;
      submit.textContent = 'Starting…';
      const run = await api('/run', { method: 'POST', body: JSON.stringify(body) });
      navigate('live', run.id);
    } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; submit.disabled = false; submit.textContent = 'Start measured run →'; }
  };
}

async function live(id, current) {
  if (!id) return navigate('overview');
  const liveMetric = (label, id, initial) => `<div class="metric"><span class="label">${label}</span><strong id="${id}">${initial}</strong></div>`;
  content.innerHTML = `<div class="section-intro"><div><span class="eyebrow">LIVE ATTEMPT</span><p id="live-command" class="mono">Loading command…</p></div><span id="live-badge">${badge('running')}</span></div><section class="panel"><div class="panel-head"><div><span class="eyebrow">MEASURED NOW</span><h2 id="live-status">Run in progress</h2></div><span class="live-pulse">TRACE LIVE</span></div><div class="metric-list">${liveMetric('Elapsed', 'live-elapsed', '0.0 s')}${liveMetric('Latest memory', 'live-memory', 'unknown')}${liveMetric('Latest CPU', 'live-cpu', 'unknown')}${liveMetric('Samples', 'live-samples', '0')}</div></section><section class="panel"><div class="panel-head"><div><span class="eyebrow">TRACE</span><h2>Memory over time</h2></div><span class="panel-meta">200 ms runner samples</span></div><div id="guest-notice"></div><div id="live-chart" class="chart-slot"></div><div class="legend"><span><i class="swatch"></i>Measured memory</span></div></section><section class="panel"><div class="panel-head"><div><span class="eyebrow">RUN RECORD</span><h2>Lifecycle and process events</h2></div></div><p class="subtle">Newest: <strong id="live-newest">waiting for events</strong></p><div id="live-events" class="event-list"></div></section><div id="live-output"></div><div id="live-archive"></div>`;
  async function poll() {
    if (current !== generation) return;
    try {
      const [run, raw] = await Promise.all([api(`/runs/${id}`), api(`/runs/${id}/trace`)]);
      if (current !== generation) return;
      const trace = parseTrace(raw);
      const samples = trace.filter(item => item.type === 'sample');
      const latest = samples.at(-1);
      const events = trace.filter(item => item.type === 'event');
      const newest = events.at(-1);
      document.querySelector('#live-command').textContent = run.argv.join(' ');
      document.querySelector('#live-badge').innerHTML = badge(run.status);
      document.querySelector('#live-status').textContent = run.status === 'running' ? 'Run in progress' : run.status === 'failed' ? 'Run failed' : 'Run finished';
      document.querySelector('#live-elapsed').textContent = `${(((run.finished || Date.now()) - run.started) / 1000).toFixed(1)} s`;
      document.querySelector('#live-memory').textContent = formatBytes(latest?.memoryCurrentBytes);
      document.querySelector('#live-cpu').textContent = formatCpu(latest?.cpuUsageNs);
      document.querySelector('#live-samples').textContent = String(samples.length);
      document.querySelector('#live-newest').textContent = newest ? `${newest.event}${newest.reason ? ` · ${newest.reason}` : ''}` : 'waiting for events';
      const notice = guestSampleNotice(run.backend, trace);
      document.querySelector('#guest-notice').innerHTML = notice ? `<div class="callout">${esc(notice)}</div>` : '';
      document.querySelector('#live-chart').innerHTML = chart(memorySeries(trace), [], 'bytes', 'Memory current');
      document.querySelector('#live-events').innerHTML = eventRows(trace);
      document.querySelector('#live-output').innerHTML = run.stderr ? `<section class="panel"><h2>Runner output</h2><pre>${esc(run.stderr)}</pre></section>` : '';
      document.querySelector('#live-archive').innerHTML = run.attemptId ? link('detail', 'Open archived ledger and trace →', run.attemptId, 'button primary') : '';
      if (run.status === 'running') timer = setTimeout(poll, 200);
    } catch (error) { if (current === generation) showError(error); }
  }
  await poll();
}

async function detail(id) {
  if (!id) return navigate('overview');
  const [ledger, raw] = await Promise.all([api(`/attempts/${id}/ledger`), api(`/attempts/${id}/trace`)]);
  const trace = parseTrace(raw);
  const notice = guestSampleNotice(ledger.backend, trace);
  content.innerHTML = `<div class="section-intro"><div><span class="eyebrow">ARCHIVED LEDGER</span><p class="mono">${esc(ledger.attemptId)}</p></div>${badge(ledger.status)}</div><section class="panel"><div class="panel-head"><div><span class="eyebrow">ATTEMPT SUMMARY</span><h2>Measured result</h2></div><div class="download-links"><a class="button" href="/api/attempts/${encodeURIComponent(id)}/ledger" download="ledger.json">↓ Ledger</a><a class="button" href="/api/attempts/${encodeURIComponent(id)}/trace" download="trace.jsonl">↓ Trace</a></div></div><div class="identity-strip"><span>Backend <strong>${esc(sentence(ledger.backend))}</strong></span><span>Method <strong>${esc(sentence(ledger.measurementMethod))}</strong></span><span>Enforcement <strong>${esc(sentence(ledger.enforcement))}</strong></span><span>Workspace <strong>${esc(sentence(ledger.workspace))}</strong></span><span>Workspace backend <strong>${esc(sentence(ledger.workspaceBackend))}</strong></span></div><div class="metric-list detail-metrics">${field('Wall time', ms(ledger.wallTimeMs))}${field('CPU time', formatCpu(ledger.cpuTimeNs))}${field('Peak memory', formatBytes(ledger.peakMemoryBytes))}${field('Anonymous memory', formatBytes(ledger.anonMemoryBytes))}${field('I/O read', formatBytes(ledger.ioReadBytes))}${field('I/O write', formatBytes(ledger.ioWriteBytes))}${field('Peak PIDs', fmt(ledger.peakPids))}${field('Sample gaps', fmt(ledger.observability?.droppedSamples))}${field('Leftovers', fmt(ledger.leftoverCount))}</div></section><div class="twocol"><section class="panel"><div class="panel-head"><h2>Memory timeline</h2></div>${notice ? `<div class="callout">${esc(notice)}</div>` : ''}${chart(memorySeries(trace), [], 'bytes', 'Memory current')}<div class="legend"><span><i class="swatch"></i>Measured memory</span></div></section><section class="panel"><div class="panel-head"><h2>CPU timeline</h2></div>${chart(cpuSeries(trace), [], 'cpu', 'Cumulative CPU')}<div class="legend"><span><i class="swatch cpu"></i>Measured CPU</span></div></section></div><section class="panel"><div class="panel-head"><div><span class="eyebrow">TIME ORDER</span><h2>Process and lifecycle events</h2></div></div><div class="event-list">${eventRows(trace)}</div></section>`;
}

async function compare() {
  const list = await api('/attempts');
  if (list.length < 2) { content.innerHTML = `<div class="state empty"><span class="state-icon">⇄</span><h2>Two attempts required</h2><p>Record at least two attempts before comparing ledgers.</p>${link('new', 'New run →', null, 'button primary')}</div>`; return; }
  const options = list.map(item => `<option value="${esc(item.attemptId)}">${esc(item.attemptId)} · ${esc(item.status)}</option>`).join('');
  content.innerHTML = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">COMPARISON</span><h2>Select two attempts</h2></div></div><div class="formgrid"><div class="field"><label for="before">Before</label><select id="before">${options}</select></div><div class="field"><label for="after">After</label><select id="after">${options}</select></div></div><div class="actions"><button class="button primary" id="comparebtn">Compare records →</button></div></section><div id="comparison"></div>`;
  document.querySelector('#after').selectedIndex = 1;
  const runCompare = async () => {
    const box = document.querySelector('#comparison');
    try {
      const beforeId = document.querySelector('#before').value;
      const afterId = document.querySelector('#after').value;
      if (beforeId === afterId) throw new Error('Choose two different attempts');
      const result = await api('/compare', { method: 'POST', body: JSON.stringify({ before: beforeId, after: afterId }) });
      if (result.refusal) { box.innerHTML = `<div class="callout warn">Comparison refused: ${esc(result.refusal)}</div>`; return; }
      const [beforeRaw, afterRaw] = await Promise.all([api(`/attempts/${beforeId}/trace`), api(`/attempts/${afterId}/trace`)]);
      const before = list.find(item => item.attemptId === beforeId);
      const after = list.find(item => item.attemptId === afterId);
      const card = (item, name) => `<section class="panel"><span class="eyebrow">${name}</span><h2><a href="${routeFor('detail', item.attemptId)}" class="mono">${esc(item.attemptId)}</a></h2><div class="compare-facts">${field('Status', sentence(item.status))}${field('Backend', sentence(item.backend))}${field('Method', sentence(item.measurementMethod))}${field('Enforcement', sentence(item.enforcement))}${field('Wall time', ms(item.wallTimeMs))}${field('CPU time', formatCpu(item.cpuTimeNs))}${field('Peak memory', formatBytes(item.peakMemoryBytes))}${field('I/O write', formatBytes(item.ioWriteBytes))}</div></section>`;
      box.innerHTML = `<div class="twocol">${card(before, 'BEFORE')}${card(after, 'AFTER')}</div><section class="panel"><span class="eyebrow">AFTER MINUS BEFORE</span><h2>Measured deltas</h2><div class="metric-list">${field('Wall time', ms(result.delta.wallTimeMs))}${field('CPU time', formatCpu(result.delta.cpuTimeNs))}${field('Peak memory', formatBytes(result.delta.peakMemoryBytes))}</div></section><section class="panel"><div class="panel-head"><h2>Memory traces</h2></div>${chart(memorySeries(parseTrace(beforeRaw)), memorySeries(parseTrace(afterRaw)), 'bytes', 'Measured memory')}<div class="legend"><span><i class="swatch"></i>Before</span><span><i class="swatch second"></i>After</span></div></section><p class="subtle">Single-run deltas are descriptive; they do not establish statistical significance.</p>`;
    } catch (error) { box.innerHTML = `<div class="callout warn">${esc(error.message)}</div>`; }
  };
  document.querySelector('#comparebtn').onclick = runCompare;
  await runCompare();
}

async function probe() {
  const result = await api('/probe');
  const capabilities = [['Linux', result.linux], ['cgroup v2', result.cgroupV2], ['Writable cgroup', result.cgroupWritable], ['Reflink', result.reflink], ['Overlay', result.overlay], ['Full copy', result.copy], ['memory.peak', result.memoryPeak], ['Memory PSI', result.memoryPsi], ['KVM', result.kvm], ['Firecracker', result.firecracker], ['microVM ready', microvmEnabled(result)]];
  content.innerHTML = `<div class="section-intro"><div><span class="eyebrow">HOST CAPABILITIES</span><p>Live local probe. Unavailable features stay disabled.</p></div></div><section class="panel"><div class="panel-head"><div><span class="eyebrow">CAPABILITY MATRIX</span><h2>This host</h2></div><span class="panel-meta">Last probe ${esc(ms(result.probeDurationMs))}</span></div><div class="probe-grid">${capabilities.map(([name, value]) => `<div class="probe-item"><span class="label">${esc(name)}</span><strong class="pill-${value}"><i class="status-dot"></i>${value ? 'Available' : 'Unavailable'}</strong></div>`).join('')}</div></section><div class="twocol"><div class="callout ${microvmEnabled(result) ? '' : 'warn'}"><span class="eyebrow">MICROVM</span><p>${esc(sentence(result.microvmReason))}</p></div><div class="callout"><span class="eyebrow">DASHBOARD BIND</span><p class="mono">${esc(result.bind)}:${esc(result.port)}</p></div></div>`;
}

window.addEventListener('hashchange', renderRoute);
refresh.onclick = () => renderRoute();
setInterval(() => { document.querySelector('#clock').textContent = new Date().toLocaleString(); }, 1000);
renderRoute();
