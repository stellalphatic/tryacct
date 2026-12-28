import { display, microvmEnabled, guestSampleNotice, formatBytes, formatCpu, formatMs, formatDelta, parseRoute, routePath, mibToBytes, slug, commandText, median, recordedDelta } from './logic.js';
import { series, lineChart, bindCharts, statusMix, wallBars, metricBars, ledgerTrend } from './charts.js';
import { verdict, claims, timeline, processForest } from './story.js';

const content = document.querySelector('#content');
const title = document.querySelector('#title');
const refresh = document.querySelector('#refresh');
const titles = { overview: 'Overview', proofs: 'Proofs', history: 'History', new: 'New run', compare: 'Compare', probe: 'Host probe', docs: 'Docs', detail: 'Attempt', live: 'Live run', missing: 'Not found' };
let timer = null;
let generation = 0;
let authToken = '';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const badge = status => `<span class="badge ${esc(status)}">${esc(status)}</span>`;

async function api(path, options = {}) {
  const request = () => fetch(`/api${path}`, { ...options, headers: { 'content-type': 'application/json', ...(authToken ? { authorization: `Bearer ${authToken}` } : {}) } });
  let response = await request();
  if (response.status === 401) {
    authToken = window.prompt('Local TryAcct access token') || '';
    if (authToken) response = await request();
  }
  if (!response.ok) {
    let detail = {};
    try { detail = await response.json(); } catch { detail = {}; }
    throw new Error(detail.error || `HTTP ${response.status}`);
  }
  const type = response.headers.get('content-type')?.split(';', 1)[0];
  return type === 'application/json' || type?.endsWith('+json') ? response.json() : response.text();
}

function skeleton() {
  content.innerHTML = '<div class="skeleton" aria-label="Loading records"><div></div><div></div><div></div></div>';
}
function showError(error) {
  content.innerHTML = `<div class="error"><h2>Could not load this view</h2><p>${esc(error.message)}</p><button class="button" id="retry" type="button">Retry</button></div>`;
  document.querySelector('#retry').onclick = () => render(parseRoute(location.pathname));
}
function parseTrace(text) {
  return String(text || '').split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
}
function eventsHtml(rows) {
  if (!rows.length) return '<p class="hint">No events recorded yet.</p>';
  return `<div class="events">${rows.map(row => `<div class="event"><span class="label">${esc(row.type === 'process' ? 'process' : row.event)}</span><span>${esc(row.type === 'process' ? `PID ${row.pid} · ${row.comm}` : (row.reason || 'Lifecycle'))}</span><time>${esc(new Date(row.timeMs).toLocaleTimeString())}</time></div>`).join('')}</div>`;
}
function latestProcesses(trace) {
  const rows = trace.filter(row => row.type === 'process');
  if (!rows.length) return [];
  const latest = Math.max(...rows.map(row => row.timeMs));
  return rows.filter(row => row.timeMs === latest);
}
function timelineHtml(trace) {
  const steps = timeline(trace);
  if (!steps.length) return '<p class="hint">No lifecycle events recorded yet.</p>';
  return `<ol class="timeline">${steps.map(step => `<li class="${esc(step.event)}"><strong>${esc(step.label)}</strong><time>${esc(new Date(step.timeMs).toLocaleTimeString())}</time>${step.reason ? `<span>${esc(step.reason)}</span>` : ''}</li>`).join('')}</ol>`;
}
function treeHtml(rows) {
  if (!rows.length) return '<p class="hint">No process snapshot was recorded for this attempt.</p>';
  const forest = processForest(rows);
  const branch = (row, depth) => {
    const children = forest.byParent[String(row.pid)] || [];
    return `<li><div class="node" style="--depth:${depth}"><span class="mono">${esc(row.comm)}</span><span>PID ${esc(row.pid)}</span><span>${esc(formatBytes(row.rssBytes ?? row.rss))}</span></div>${children.length ? `<ul>${children.map(child => branch(child, depth + 1)).join('')}</ul>` : ''}</li>`;
  };
  return `<ul class="tree">${forest.roots.map(row => branch(row, 0)).join('')}</ul>`;
}
function verdictHtml(ledger) {
  const story = verdict(ledger);
  return `<section class="verdict ${esc(story.tone)}"><p class="kicker">What this attempt shows</p><h2>${esc(story.title)}</h2><p>${esc(story.body)}</p><ul class="claims">${claims(ledger).map(item => `<li class="${item.allowed ? 'yes' : 'no'}">${esc(item.text)}</li>`).join('')}</ul></section>`;
}
async function startProof(argv) {
  const run = await api('/run', { method: 'POST', body: JSON.stringify({ argv, backend: 'process', timeout: 15 }) });
  go('live', run.id);
}
function paint(html) {
  content.innerHTML = html;
  bindCharts(content);
}

function go(view, id, replace = false) {
  const path = routePath(view, id);
  if (replace) history.replaceState({ view, id }, '', path);
  else history.pushState({ view, id }, '', path);
  render({ view, id }).catch(showError);
}

async function render(route) {
  clearTimeout(timer);
  timer = null;
  const current = ++generation;
  title.textContent = titles[route.view] || 'Overview';
  document.querySelectorAll('nav a').forEach(link => {
    const active = link.dataset.view === route.view || (route.view === 'detail' && link.dataset.view === 'overview') || (route.view === 'live' && link.dataset.view === 'new');
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  skeleton();
  try {
    if (route.view === 'overview') await overview(current);
    else if (route.view === 'proofs') await proofs(current);
    else if (route.view === 'history') await historyView(current);
    else if (route.view === 'new') await newRun(current);
    else if (route.view === 'compare') await compare(current);
    else if (route.view === 'probe') await probe(current);
    else if (route.view === 'docs') await docs(current);
    else if (route.view === 'detail') await detail(route.id, current);
    else if (route.view === 'live') await live(route.id, true, current);
    else {
      paint('<div class="panel empty"><h2>This view is not available</h2><p class="lede">The address does not match a dashboard page. Open Overview to return to the attempt list.</p><button class="button primary" id="home" type="button">Overview</button></div>');
      document.querySelector('#home').onclick = () => go('overview');
    }
  } catch (error) {
    if (current === generation) showError(error);
  }
}

function rowHtml(item) {
  return `<tr data-status="${esc(item.status)}" data-backend="${esc(item.backend)}" data-leftovers="${item.leftoverCount > 0 ? '1' : '0'}" data-text="${esc(`${item.attemptId} ${commandText(item.command)} ${item.status} ${item.backend} ${item.measurementMethod}`)}"><td><a href="/attempts/${esc(item.attemptId)}" data-attempt="${esc(item.attemptId)}">${esc(item.attemptId)}</a></td><td class="mono">${esc(commandText(item.command))}</td><td>${badge(item.status)}</td><td>${esc(item.backend)}</td><td>${esc(item.measurementMethod)}</td><td>${esc(item.enforcement)}</td><td>${esc(formatMs(item.wallTimeMs))}</td><td>${esc(formatCpu(item.cpuTimeNs))}</td><td>${esc(formatBytes(item.peakMemoryBytes))}</td><td>${esc(formatBytes(item.ioWriteBytes))}</td><td>${esc(display(item.leftoverCount))}</td></tr>`;
}
function historyRow(item) {
  const samples = item.observability || {};
  return `<tr data-status="${esc(item.status)}" data-backend="${esc(item.backend)}" data-text="${esc(`${item.attemptId} ${commandText(item.command)} ${item.status} ${item.backend} ${item.measurementMethod} ${item.workspace || ''}`)}"><td><a href="/attempts/${esc(item.attemptId)}" data-attempt="${esc(item.attemptId)}">${esc(item.attemptId)}</a></td><td class="mono">${esc(commandText(item.command))}</td><td>${badge(item.status)}</td><td>${esc(display(item.exitCode))}</td><td>${esc(item.backend)}</td><td>${esc(item.measurementMethod)}</td><td>${esc(item.enforcement)}</td><td>${esc(formatMs(item.wallTimeMs))}</td><td>${esc(formatCpu(item.cpuTimeNs))}</td><td>${esc(formatBytes(item.peakMemoryBytes))}</td><td>${esc(formatBytes(item.anonMemoryBytes))}</td><td>${esc(formatBytes(item.ioReadBytes))}</td><td>${esc(formatBytes(item.ioWriteBytes))}</td><td>${esc(display(item.peakPids))}</td><td>${esc(display(item.leftoverCount))}</td><td>${esc(display(samples.sampleCount))}</td><td>${esc(display(samples.droppedSamples))}</td><td>${esc(item.workspace || 'none')}</td><td>${esc(item.workspaceBackend || 'unknown')}</td></tr>`;
}
function sampleRows(trace) {
  const samples = trace.filter(row => row.type === 'sample');
  if (!samples.length) return '<p class="hint">No samples were recorded for this attempt.</p>';
  return `<div class="tablewrap"><table><thead><tr><th>Time</th><th>CPU</th><th>Memory</th><th>Memory peak</th><th>PIDs</th><th>I/O read</th><th>I/O write</th><th>CPU source</th><th>Memory source</th><th>I/O source</th></tr></thead><tbody>${samples.map(row => `<tr><td>${esc(new Date(row.timeMs).toLocaleTimeString())}</td><td>${esc(formatCpu(row.cpuUsageNs))}</td><td>${esc(formatBytes(row.memoryCurrentBytes))}</td><td>${esc(formatBytes(row.memoryPeakBytes))}</td><td>${esc(display(row.pids))}</td><td>${esc(formatBytes(row.ioReadBytes))}</td><td>${esc(formatBytes(row.ioWriteBytes))}</td><td>${esc(display(row.cpuSource))}</td><td>${esc(display(row.memorySource))}</td><td>${esc(display(row.ioSource))}</td></tr>`).join('')}</tbody></table></div>`;
}
function downloadHistory(list) {
  const header = ['attemptId', 'command', 'status', 'exitCode', 'backend', 'measurementMethod', 'enforcement', 'wallTimeMs', 'cpuTimeNs', 'peakMemoryBytes', 'anonMemoryBytes', 'ioReadBytes', 'ioWriteBytes', 'peakPids', 'leftoverCount', 'sampleCount', 'droppedSamples', 'workspace', 'workspaceBackend'];
  const lines = [header.join(',')].concat(list.map(item => header.map(key => {
    const value = key === 'command' ? commandText(item.command) : key === 'sampleCount' || key === 'droppedSamples' ? item.observability?.[key] : item[key];
    const text = value == null ? '' : String(value);
    return `"${text.replace(/"/g, '""')}"`;
  }).join(',')));
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'tryacct-history.csv';
  link.click();
  URL.revokeObjectURL(link.href);
}
function bindAttemptLinks() {
  content.querySelectorAll('[data-attempt]').forEach(link => link.onclick = event => { event.preventDefault(); go('detail', link.dataset.attempt); });
}

async function overview(current) {
  const list = await api('/attempts');
  if (current !== generation) return;
  if (!list.length) {
    paint(`<div class="panel empty"><p class="kicker">No attempts recorded</p><h2>Start with a measured command</h2><p class="lede">Run a command from New run, or use the CLI. Every finished attempt keeps a ledger and a trace.</p><button class="button primary" id="first" type="button">New run</button></div>`);
    document.querySelector('#first').onclick = () => go('new');
    return;
  }
  const ok = list.filter(item => item.status === 'ok').length;
  const leftovers = list.filter(item => item.leftoverCount > 0).length;
  paint(`
    <section class="hero">
      <p class="kicker">The problem</p>
      <h2>An exit code does not say what the command did.</h2>
      <p class="lede">A command can exit 0 and still leave a child running, write into the source tree, or run with no limit applied. TryAcct records one attempt and shows which claims this host can support.</p>
      <div class="actions"><button class="button primary" id="open-proofs" type="button">Run the three proofs</button><button class="button" id="open-probe" type="button">Check this host</button></div>
    </section>
    <div class="proof-grid">
      <article class="proof"><p class="kicker">Proof 1</p><h2>Clean command</h2><p>Run <span class="mono">/bin/sleep 2</span> and watch measured samples arrive.</p></article>
      <article class="proof"><p class="kicker">Proof 2</p><h2>Leftover child</h2><p>The fixture exits while a child is still alive. TryAcct should record leftovers, not a clean success.</p></article>
      <article class="proof"><p class="kicker">Proof 3</p><h2>Source stays original</h2><p>A workspace run may edit its copy. The source file should still read <span class="mono">original</span>.</p></article>
    </div>
    <div class="metrics">
      <div class="metric"><span class="label">Recorded attempts</span><strong>${list.length}</strong><small>One ledger per finished command</small></div>
      <div class="metric"><span class="label">Completed ok</span><strong>${ok}</strong><small>Command exited cleanly</small></div>
      <div class="metric"><span class="label">Leftover runs</span><strong>${leftovers}</strong><small>A child was still alive after exit</small></div>
      <div class="metric"><span class="label">Latest method</span><strong>${esc(list[0].measurementMethod)}</strong><small>${esc(list[0].enforcement === 'none' ? 'Limits were not applied' : list[0].enforcement + ' enforcement')}</small></div>
    </div>
    <div class="split">
      <section class="panel"><div class="panel-head"><h2>Status mix</h2><span class="hint">${list.length} archived attempts</span></div>${statusMix(list)}</section>
      <section class="panel"><div class="panel-head"><h2>Recent wall time</h2><span class="hint">Measured ledger values</span></div>${wallBars(list)}</section>
    </div>
    <div class="split">
      <section class="panel"><div class="panel-head"><h2>Recent peak memory</h2><span class="hint">Null peaks stay omitted</span></div>${metricBars(list, 'peakMemoryBytes', formatBytes)}</section>
      <section class="panel"><div class="panel-head"><h2>Recent CPU time</h2><span class="hint">Ledger CPU, not sampled CPU</span></div>${metricBars(list, 'cpuTimeNs', formatCpu)}</section>
    </div>
    <section class="panel"><div class="panel-head"><h2>Wall time across attempts</h2><span class="hint">Oldest to newest. Missing wall times stay omitted.</span></div>${lineChart([{ name: 'Wall time', points: ledgerTrend(list, 'wallTimeMs') }], 'ms', { label: 'Wall time across attempts', index: true })}</section>
    <section class="panel">
      <div class="toolbar">
        <div class="chips" id="filters">
          <button class="chip active" data-filter="all" type="button">All</button>
          <button class="chip" data-filter="ok" type="button">Ok</button>
          <button class="chip" data-filter="leftovers" type="button">Leftovers</button>
          <button class="chip" data-filter="timeout" type="button">Timeout</button>
          <button class="chip" data-filter="command-failed" type="button">Failed</button>
          <button class="chip" data-filter="process" type="button">Process</button>
          <button class="chip" data-filter="microvm" type="button">microVM</button>
        </div>
        <label class="field"><span class="label">Search</span><input id="search" type="search" placeholder="Search attempts"></label>
      </div>
      <div class="tablewrap"><table>
        <thead><tr><th>Attempt</th><th>Command</th><th>Result</th><th>Where it ran</th><th>How it was measured</th><th>Limits</th><th>Time</th><th>CPU</th><th>Peak memory</th><th>Bytes written</th><th>Leftovers</th></tr></thead>
        <tbody id="rows">${list.map(rowHtml).join('')}</tbody>
      </table></div>
      <p class="hint">Open an attempt to see its charts. History keeps every recorded counter. Leftovers are child processes still alive after the command exited. unknown means that counter was not measured.</p>
      <div class="actions"><button class="button" id="open-history" type="button">Open full history</button></div>
      <p class="hint" id="filter-empty" hidden>No attempts match this filter.</p>
    </section>`);
  const apply = () => {
    const filter = document.querySelector('#filters .chip.active')?.dataset.filter || 'all';
    const query = document.querySelector('#search').value.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll('#rows tr').forEach(row => {
      const filterOk = filter === 'all' || row.dataset.status === filter || row.dataset.backend === filter || (filter === 'leftovers' && row.dataset.leftovers === '1');
      const searchOk = !query || row.dataset.text.toLowerCase().includes(query);
      row.hidden = !(filterOk && searchOk);
      if (!row.hidden) shown++;
    });
    document.querySelector('#filter-empty').hidden = shown > 0;
  };
  document.querySelectorAll('#filters .chip').forEach(chip => chip.onclick = () => {
    document.querySelectorAll('#filters .chip').forEach(item => item.classList.toggle('active', item === chip));
    apply();
  });
  document.querySelector('#search').oninput = apply;
  document.querySelector('#open-proofs').onclick = () => go('proofs');
  document.querySelector('#open-history').onclick = () => go('history');
  document.querySelector('#open-probe').onclick = () => go('probe');
  bindAttemptLinks();
}

async function historyView(current) {
  const list = await api('/attempts');
  if (current !== generation) return;
  if (!list.length) {
    paint('<div class="panel empty"><h2>No history yet</h2><p class="lede">Finished attempts are archived here with every recorded counter. Run a proof or a new command first.</p></div>');
    return;
  }
  paint(`
    <div class="metrics">
      <div class="metric"><span class="label">Archived attempts</span><strong>${list.length}</strong><small>Complete local history</small></div>
      <div class="metric"><span class="label">Median wall time</span><strong>${esc(formatMs(median(list.map(item => item.wallTimeMs))))}</strong><small>Null wall times omitted</small></div>
      <div class="metric"><span class="label">Median CPU time</span><strong>${esc(formatCpu(median(list.map(item => item.cpuTimeNs))))}</strong><small>Null CPU times omitted</small></div>
      <div class="metric"><span class="label">Median peak memory</span><strong>${esc(formatBytes(median(list.map(item => item.peakMemoryBytes))))}</strong><small>Null peaks omitted</small></div>
    </div>
    <section class="panel">
      <div class="toolbar">
        <div class="chips" id="filters">
          <button class="chip active" data-filter="all" type="button">All</button>
          <button class="chip" data-filter="ok" type="button">Ok</button>
          <button class="chip" data-filter="leftovers" type="button">Leftovers</button>
          <button class="chip" data-filter="timeout" type="button">Timeout</button>
          <button class="chip" data-filter="command-failed" type="button">Failed</button>
          <button class="chip" data-filter="infra-error" type="button">Infra error</button>
          <button class="chip" data-filter="process" type="button">Process</button>
          <button class="chip" data-filter="microvm" type="button">microVM</button>
        </div>
        <label class="field"><span class="label">Search</span><input id="search" type="search" placeholder="Search history"></label>
      </div>
      <div class="actions"><button class="button" id="export-history" type="button">Download history CSV</button></div>
      <div class="tablewrap"><table>
        <thead><tr><th>Attempt</th><th>Command</th><th>Result</th><th>Exit</th><th>Backend</th><th>Method</th><th>Enforcement</th><th>Wall</th><th>CPU</th><th>Peak memory</th><th>Anon memory</th><th>I/O read</th><th>I/O write</th><th>Peak PIDs</th><th>Leftovers</th><th>Samples</th><th>Dropped</th><th>Workspace</th><th>Workspace backend</th></tr></thead>
        <tbody id="rows">${list.map(historyRow).join('')}</tbody>
      </table></div>
      <p class="hint">Scroll sideways to see every recorded counter. Medians use only recorded values. A missing counter stays blank in the CSV and unknown on this page. Older attempts without a stored command show unknown.</p>
      <p class="hint" id="filter-empty" hidden>No attempts match this filter.</p>
    </section>`);
  const apply = () => {
    const filter = document.querySelector('#filters .chip.active')?.dataset.filter || 'all';
    const query = document.querySelector('#search').value.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll('#rows tr').forEach(row => {
      const filterOk = filter === 'all' || row.dataset.status === filter || row.dataset.backend === filter;
      const searchOk = !query || row.dataset.text.toLowerCase().includes(query);
      row.hidden = !(filterOk && searchOk);
      if (!row.hidden) shown++;
    });
    document.querySelector('#filter-empty').hidden = shown > 0;
  };
  document.querySelectorAll('#filters .chip').forEach(chip => chip.onclick = () => {
    document.querySelectorAll('#filters .chip').forEach(item => item.classList.toggle('active', item === chip));
    apply();
  });
  document.querySelector('#search').oninput = apply;
  document.querySelector('#export-history').onclick = () => downloadHistory(list);
  bindAttemptLinks();
}

async function proofs(current) {
  const probe = await api('/probe');
  if (current !== generation) return;
  paint(`
    <section class="hero">
      <p class="kicker">Live proofs</p>
      <h2>Show the failure an exit code hides.</h2>
      <p class="lede">Each button starts a real runner command. The result comes from the ledger and trace. Nothing on this page is a simulated measurement.</p>
    </section>
    <div class="proof-grid">
      <article class="proof">
        <p class="kicker">Proof 1</p>
        <h2>A normal command</h2>
        <p>Starts <span class="mono">/bin/sleep 2</span>. Expect a live timeline, then an archived attempt with status ok if the command exits cleanly.</p>
        <button class="button primary" data-proof="clean" type="button">Run clean command</button>
      </article>
      <article class="proof">
        <p class="kicker">Proof 2</p>
        <h2>A leftover child</h2>
        <p>Starts <span class="mono">fixtures/orphan-server.sh</span>. The script exits while <span class="mono">sleep</span> is still running. Expect status leftovers and a reap event.</p>
        <button class="button primary" data-proof="leftover" type="button">Run leftover fixture</button>
      </article>
      <article class="proof">
        <p class="kicker">Proof 3</p>
        <h2>Workspace isolation</h2>
        <p>Forks a source file that says <span class="mono">original</span>, then writes <span class="mono">changed</span> inside the workspace. The source should stay <span class="mono">original</span>.</p>
        <button class="button primary" data-proof="workspace" type="button">Run workspace proof</button>
        <div id="workspace-result"></div>
      </article>
    </div>
    <section class="panel">
      <div class="panel-head"><h2>What this host may claim</h2><span class="hint">From the current probe</span></div>
      <ul class="claims">
        <li class="${probe.linux ? 'yes' : 'no'}">Linux host: ${probe.linux ? 'available' : 'unavailable'}.</li>
        <li class="${probe.cgroupWritable ? 'yes' : 'no'}">Cgroup limits: ${probe.cgroupWritable ? 'this user can create a child cgroup' : 'not writable, so enforcement stays none'}.</li>
        <li class="${probe.kvm && probe.microvmAvailable ? 'yes' : 'no'}">microVM: ${probe.microvmAvailable ? 'pinned guest is ready' : esc(probe.microvmReason || 'unavailable')}.</li>
        <li class="no">Process supervision is not a security sandbox.</li>
      </ul>
    </section>`);
  content.querySelector('[data-proof="clean"]').onclick = () => startProof(['/bin/sleep', '2']).catch(showError);
  content.querySelector('[data-proof="leftover"]').onclick = () => startProof(['fixtures/orphan-server.sh']).catch(showError);
  content.querySelector('[data-proof="workspace"]').onclick = async event => {
    const button = event.currentTarget;
    const box = document.querySelector('#workspace-result');
    button.disabled = true;
    button.textContent = 'Running workspace proof';
    box.innerHTML = '<p class="hint">Forking a workspace and running the write.</p>';
    try {
      const result = await api('/proofs/workspace', { method: 'POST', body: '{}' });
      box.innerHTML = `<div class="verdict ${result.unchanged ? 'ok' : 'bad'}"><h2>${result.unchanged ? 'The source file stayed original' : 'The source file changed'}</h2><p>Source before: <span class="mono">${esc(result.sourceBefore)}</span>. Source after: <span class="mono">${esc(result.sourceAfter)}</span>.</p><p class="hint">${esc(result.forkNote || result.forkOutput || 'Workspace fork finished.')}</p>${result.attemptId ? `<button class="button" id="open-workspace-attempt" type="button">Open the workspace attempt</button>` : ''}</div>`;
      const open = document.querySelector('#open-workspace-attempt');
      if (open) open.onclick = () => go('detail', result.attemptId);
    } catch (error) {
      box.innerHTML = `<p class="form-error">${esc(error.message)}</p>`;
    } finally {
      button.disabled = false;
      button.textContent = 'Run workspace proof';
    }
  };
}

function parseCommand(raw) {
  const text = raw.trim();
  if (!text) throw new Error('Enter a command');
  if (text.startsWith('[')) {
    let argv;
    try { argv = JSON.parse(text); } catch { throw new Error('Command JSON must be an array of strings'); }
    if (!Array.isArray(argv) || !argv.length || argv.some(item => typeof item !== 'string' || !item)) throw new Error('Command must be a nonempty array of strings');
    return argv;
  }
  return text.split(/\s+/);
}

async function newRun(current) {
  const probe = await api('/probe');
  if (current !== generation) return;
  paint(`
    <div class="split">
      <section class="panel">
        <p class="lede">A run starts only when you submit this form. Arguments go to the runner as an array. No shell expands them.</p>
        <div class="presets">
          <button class="chip" data-preset="/bin/sleep 2" type="button">Sleep 2s</button>
          <button class="chip" data-preset="fixtures/orphan-server.sh" type="button">Orphan fixture</button>
          <button class="chip" data-preset="/bin/true" data-backend="microvm" type="button" ${microvmEnabled(probe) ? '' : 'disabled'}>Guest true</button>
        </div>
        <p class="form-error" id="form-error" hidden></p>
        <form class="form" id="runform">
          <div class="field wide"><label for="command">Command and arguments</label><input id="command" required placeholder="/bin/sleep 2" autocomplete="off"><div class="hint">Whitespace separates arguments. Use a JSON array when an argument contains spaces.</div><div class="hint" id="argv-preview">Parsed arguments appear here.</div></div>
          <div class="field"><label for="backend">Backend</label><select id="backend"><option value="process">Process / cgroup</option><option value="microvm" ${microvmEnabled(probe) ? '' : 'disabled'}>microVM ${microvmEnabled(probe) ? '' : '(unavailable)'}</option></select><div class="hint">${esc(microvmEnabled(probe) ? 'Pinned guest is ready' : probe.microvmReason)}</div></div>
          <div class="field"><label for="workspace">Workspace name</label><input id="workspace" placeholder="required for microVM"><div class="hint">microVM runs need a named workspace created with tryacct fork.</div></div>
          <div class="field"><label for="memory">Memory limit, MiB</label><input id="memory" type="number" min="0" step="1" placeholder="unlimited"></div>
          <div class="field"><label for="cpus">CPU quota, cores</label><input id="cpus" type="number" min="0" step="1" placeholder="unlimited"></div>
          <div class="field"><label for="pids">PID limit</label><input id="pids" type="number" min="0" step="1" placeholder="process backend only"></div>
          <div class="field"><label for="timeout">Timeout, seconds</label><input id="timeout" type="number" min="0" step="1" value="30"></div>
          <div class="field wide actions"><button class="button primary" type="submit">Start measured run</button></div>
        </form>
      </section>
      <aside class="panel">
        <h2>What this run records</h2>
        <p class="lede">The runner writes a ledger and a trace. The browser displays those records. It does not invent CPU, memory, or I/O.</p>
        <p class="callout">Process supervision and optional cgroup limits are resource accounting. They are not a security sandbox.</p>
        <p class="hint">A microVM label appears only after the pinned guest launches. If the guest is unavailable, the run is refused.</p>
      </aside>
    </div>`);
  const preview = () => {
    const box = document.querySelector('#argv-preview');
    try { box.textContent = `Arguments: ${parseCommand(document.querySelector('#command').value).map(item => JSON.stringify(item)).join(' ')}`; }
    catch { box.textContent = 'Parsed arguments appear here.'; }
  };
  document.querySelector('#command').oninput = preview;
  preview();
  document.querySelectorAll('[data-preset]').forEach(button => button.onclick = () => {
    document.querySelector('#command').value = button.dataset.preset;
    if (button.dataset.backend) document.querySelector('#backend').value = button.dataset.backend;
    preview();
  });
  document.querySelector('#runform').onsubmit = async event => {
    event.preventDefault();
    const submit = event.target.querySelector('button[type=submit]');
    const errorBox = document.querySelector('#form-error');
    errorBox.hidden = true;
    try {
      const argv = parseCommand(document.querySelector('#command').value);
      const backend = document.querySelector('#backend').value;
      const workspace = document.querySelector('#workspace').value.trim();
      if (backend === 'microvm' && !workspace) throw new Error('microVM requires a named workspace');
      const body = { argv, backend, workspace };
      const memory = mibToBytes(document.querySelector('#memory').value);
      if (memory) body.memory = memory;
      for (const key of ['cpus', 'pids', 'timeout']) {
        const value = document.querySelector(`#${key}`).value;
        if (value) body[key] = Number(value);
      }
      submit.disabled = true;
      submit.textContent = 'Starting run';
      const run = await api('/run', { method: 'POST', body: JSON.stringify(body) });
      go('live', run.id);
    } catch (error) {
      submit.disabled = false;
      submit.textContent = 'Start measured run';
      errorBox.hidden = false;
      errorBox.textContent = error.message;
    }
  };
}

function traceCharts(trace, relativeTime = false) {
  return `<div class="split">
    <section class="panel"><div class="panel-head"><h2>Memory</h2></div>${lineChart([{ name: 'Memory', points: series(trace, 'memoryCurrentBytes') }], 'bytes', { label: 'Memory over time', relative: relativeTime })}</section>
    <section class="panel"><div class="panel-head"><h2>CPU</h2></div>${lineChart([{ name: 'CPU', points: series(trace, 'cpuUsageNs') }], 'cpu', { label: 'CPU over time', relative: relativeTime })}</section>
    <section class="panel"><div class="panel-head"><h2>Process count</h2></div>${lineChart([{ name: 'PIDs', points: series(trace, 'pids') }], 'count', { label: 'Process count over time', relative: relativeTime })}</section>
    <section class="panel"><div class="panel-head"><h2>I/O</h2></div>${lineChart([{ name: 'Read', points: series(trace, 'ioReadBytes') }, { name: 'Write', tone: 'secondary', points: series(trace, 'ioWriteBytes') }], 'bytes', { label: 'I/O over time', relative: relativeTime })}</section>
  </div>`;
}

async function live(id, fresh, current) {
  if (!id) return go('overview', null, true);
  const run = await api(`/runs/${id}`);
  if (current !== generation) return;
  let trace = [];
  try { trace = parseTrace(await api(`/runs/${id}/trace`)); } catch { trace = []; }
  const samples = trace.filter(row => row.type === 'sample');
  const latest = samples.at(-1);
  const notice = guestSampleNotice(run.backend, trace);
  const events = trace.filter(row => row.type === 'event');
  const elapsed = Math.max(0, ((run.finished || run.serverNow || Date.now()) - run.started) / 1000);
  if (fresh || !document.querySelector('#live-charts')) {
    paint(`
      <section class="panel">
        <div class="panel-head"><div><p class="mono">${esc((run.argv || []).join(' '))}</p><p class="hint">${esc(run.backend)} backend. Charts use trace samples. Sampled CPU can stay 0 until the process accumulates a clock tick.</p></div><span id="live-status">${badge(run.status)}</span></div>
        <div class="readout">
          <div class="metric"><span class="label">Elapsed</span><b id="live-elapsed">${elapsed.toFixed(1)} s</b></div>
          <div class="metric"><span class="label">Latest memory</span><b id="live-memory">${esc(formatBytes(latest?.memoryCurrentBytes))}</b></div>
          <div class="metric"><span class="label">Latest sampled CPU</span><b id="live-cpu">${esc(formatCpu(latest?.cpuUsageNs))}</b></div>
          <div class="metric"><span class="label">Samples</span><b id="live-samples">${samples.length}</b></div>
        </div>
        <div id="live-notice">${notice ? `<p class="callout">${esc(notice)}</p>` : ''}</div>
      </section>
      <div id="live-charts">${traceCharts(trace)}</div>
      <section class="panel"><div class="panel-head"><h2>Timeline</h2></div><div id="live-timeline">${timelineHtml(trace)}</div></section>
      <section class="panel"><div class="panel-head"><h2>Processes seen</h2></div><div id="live-tree">${treeHtml(latestProcesses(trace))}</div></section>
      <section class="panel"><div class="panel-head"><h2>Lifecycle</h2></div><div id="live-events">${eventsHtml(events)}</div></section>
      <div id="live-stderr">${run.stderr ? `<section class="panel"><pre>${esc(run.stderr)}</pre></section>` : ''}</div>
      <div id="live-archive"></div>`);
  } else {
    document.querySelector('#live-status').innerHTML = badge(run.status);
    document.querySelector('#live-elapsed').textContent = `${elapsed.toFixed(1)} s`;
    document.querySelector('#live-memory').textContent = formatBytes(latest?.memoryCurrentBytes);
    document.querySelector('#live-cpu').textContent = formatCpu(latest?.cpuUsageNs);
    document.querySelector('#live-samples').textContent = String(samples.length);
    document.querySelector('#live-notice').innerHTML = notice ? `<p class="callout">${esc(notice)}</p>` : '';
    document.querySelector('#live-charts').innerHTML = traceCharts(trace);
    bindCharts(document.querySelector('#live-charts'));
    document.querySelector('#live-timeline').innerHTML = timelineHtml(trace);
    document.querySelector('#live-tree').innerHTML = treeHtml(latestProcesses(trace));
    document.querySelector('#live-events').innerHTML = eventsHtml(events);
    document.querySelector('#live-stderr').innerHTML = run.stderr ? `<section class="panel"><pre>${esc(run.stderr)}</pre></section>` : '';
  }
  if (run.status === 'running') timer = setTimeout(() => live(id, false, current).catch(error => { if (current === generation) showError(error); }), 200);
  else if (run.attemptId) {
    document.querySelector('#live-archive').innerHTML = `<p class="hint">Runner exit code ${esc(display(run.exitCode))}.</p><button class="button primary" id="records" type="button">Open archived ledger and trace</button>`;
    document.querySelector('#records').onclick = () => go('detail', run.attemptId);
  } else if (run.status === 'failed') {
    document.querySelector('#live-archive').innerHTML = `<p class="form-error">The run finished without an archived ledger. ${esc(run.stderr || '')}</p>`;
  }
}

async function detail(id, current) {
  const ledger = await api(`/attempts/${id}/ledger`);
  const trace = parseTrace(await api(`/attempts/${id}/trace`));
  if (current !== generation) return;
  const notice = guestSampleNotice(ledger.backend, trace);
  const events = trace.filter(row => row.type === 'event' || row.type === 'process');
  const processes = latestProcesses(trace);
  const samples = ledger.observability || {};
  paint(`
    ${verdictHtml(ledger)}
    <section class="panel">
      <div class="panel-head"><div>${badge(ledger.status)} <span class="mono">${esc(ledger.attemptId)}</span><p class="hint"><span class="mono">${esc(commandText(ledger.command))}</span> · ${esc(ledger.backend)} · ${esc(ledger.measurementMethod)} · ${esc(ledger.enforcement)} enforcement · exit ${esc(display(ledger.exitCode))} · workspace ${esc(ledger.workspace || 'none')} (${esc(ledger.workspaceBackend)})</p></div></div>
      <div class="readout">
        <div class="metric"><span class="label">Wall time</span><b>${esc(formatMs(ledger.wallTimeMs))}</b></div>
        <div class="metric"><span class="label">CPU time</span><b>${esc(formatCpu(ledger.cpuTimeNs))}</b></div>
        <div class="metric"><span class="label">Peak memory</span><b>${esc(formatBytes(ledger.peakMemoryBytes))}</b></div>
        <div class="metric"><span class="label">Anonymous memory</span><b>${esc(formatBytes(ledger.anonMemoryBytes))}</b></div>
        <div class="metric"><span class="label">I/O read</span><b>${esc(formatBytes(ledger.ioReadBytes))}</b></div>
        <div class="metric"><span class="label">I/O write</span><b>${esc(formatBytes(ledger.ioWriteBytes))}</b></div>
        <div class="metric"><span class="label">Peak PIDs</span><b>${esc(display(ledger.peakPids))}</b></div>
        <div class="metric"><span class="label">Leftovers</span><b>${esc(display(ledger.leftoverCount))}</b></div>
        <div class="metric"><span class="label">Exit code</span><b>${esc(display(ledger.exitCode))}</b></div>
        <div class="metric"><span class="label">Samples</span><b>${esc(display(samples.sampleCount))}</b></div>
        <div class="metric"><span class="label">Dropped samples</span><b>${esc(display(samples.droppedSamples))}</b></div>
        <div class="metric"><span class="label">Sample interval</span><b>${esc(formatMs(ledger.sampleIntervalMs))}</b></div>
        <div class="metric"><span class="label">Memory limit</span><b>${esc(formatBytes(ledger.memoryLimitBytes))}</b></div>
        <div class="metric"><span class="label">CPU limit</span><b>${esc(display(ledger.cpuLimit))}</b></div>
        <div class="metric"><span class="label">PID limit</span><b>${esc(display(ledger.pidsLimit))}</b></div>
        <div class="metric"><span class="label">Timeout</span><b>${ledger.timeoutSeconds == null ? 'unknown' : esc(ledger.timeoutSeconds) + ' s'}</b></div>
      </div>
      <p class="hint">${esc(display(samples.sampleCount))} ${samples.sampleCount === 1 ? 'sample' : 'samples'}, ${esc(display(samples.droppedSamples))} dropped, interval ${esc(display(ledger.sampleIntervalMs))} ms.</p>
      <div class="actions">
        <a class="button" href="/api/attempts/${encodeURIComponent(id)}/ledger" download="ledger.json">Download ledger</a>
        <a class="button" href="/api/attempts/${encodeURIComponent(id)}/trace" download="trace.jsonl">Download trace</a>
        <button class="button" id="again" type="button">Compare from here</button>
      </div>
      ${notice ? `<p class="callout">${esc(notice)}</p>` : ''}
    </section>
    <section class="panel"><div class="panel-head"><h2>Timeline</h2></div>${timelineHtml(trace)}</section>
    ${traceCharts(trace)}
    <section class="panel"><div class="panel-head"><h2>Sample history</h2></div>${ledger.backend === 'process' ? '<p class="hint">Sampled CPU can stay 0 until the process accumulates a clock tick. The ledger CPU time above is the final recorded value.</p>' : ''}${sampleRows(trace)}</section>
    <section class="panel"><div class="panel-head"><h2>Process tree</h2></div>${treeHtml(processes)}</section>
    <section class="panel"><div class="panel-head"><h2>Process history</h2></div>${events.filter(row => row.type === 'process').length ? `<div class="tablewrap"><table><thead><tr><th>Time</th><th>PID</th><th>Parent</th><th>Command</th><th>RSS</th></tr></thead><tbody>${events.filter(row => row.type === 'process').map(row => `<tr><td>${esc(new Date(row.timeMs).toLocaleTimeString())}</td><td>${esc(row.pid)}</td><td>${esc(display(row.ppid))}</td><td>${esc(row.comm)}</td><td>${esc(formatBytes(row.rssBytes ?? row.rss))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">No process snapshot was recorded for this attempt.</p>'}</section>
    <section class="panel"><div class="panel-head"><h2>Events</h2></div>${eventsHtml(events)}</section>`);
  document.querySelector('#again').onclick = () => go('compare');
}

async function compare(current) {
  const list = await api('/attempts');
  if (current !== generation) return;
  if (list.length < 2) {
    paint('<div class="panel empty"><h2>Two attempts required</h2><p class="lede">Record at least two runs before comparing ledgers.</p></div>');
    return;
  }
  const options = list.map(item => `<option value="${esc(item.attemptId)}">${esc(item.attemptId)} · ${esc(item.status)} · ${esc(item.backend)} · ${esc(item.measurementMethod)}</option>`).join('');
  paint(`<section class="panel"><p class="lede">Compare refuses mixed backends, mixed measurement methods, and admission refusals. A delta is the after value minus the before value.</p><form class="form compare" id="compareform"><div class="field"><label for="before">Before</label><select id="before">${options}</select></div><div class="field"><label for="after">After</label><select id="after">${options}</select></div><div class="field wide"><button class="button primary" type="submit">Compare ledgers</button></div></form></section><div id="comparison"></div>`);
  let beforeIndex = Math.min(1, list.length - 1);
  for (let i = 1; i < list.length; i++) {
    if (list[i].backend === list[0].backend && list[i].measurementMethod === list[0].measurementMethod && list[i].status !== 'admission-refused' && list[0].status !== 'admission-refused') { beforeIndex = i; break; }
  }
  document.querySelector('#after').selectedIndex = 0;
  document.querySelector('#before').selectedIndex = beforeIndex;
  document.querySelector('#compareform').onsubmit = async event => {
    event.preventDefault();
    const box = document.querySelector('#comparison');
    try {
      const before = document.querySelector('#before').value;
      const after = document.querySelector('#after').value;
      if (before === after) throw new Error('Choose two different attempts');
      const [left, right, result] = await Promise.all([
        api(`/attempts/${before}/ledger`),
        api(`/attempts/${after}/ledger`),
        api('/compare', { method: 'POST', body: JSON.stringify({ before, after }) })
      ]);
      if (result.refusal) { box.innerHTML = `<p class="callout warn">Comparison refused: ${esc(result.refusal)}</p>`; return; }
      const [beforeTrace, afterTrace] = await Promise.all([api(`/attempts/${before}/trace`), api(`/attempts/${after}/trace`)]);
      const beforeRows = parseTrace(beforeTrace);
      const afterRows = parseTrace(afterTrace);
      box.innerHTML = `<div class="split"><section class="panel"><h2>Before</h2>${side(left)}</section><section class="panel"><h2>After</h2>${side(right)}</section></div>
        <div class="metrics"><div class="metric"><span class="label">Wall delta</span><strong>${esc(formatDelta(result.delta.wallTimeMs, formatMs))}</strong></div><div class="metric"><span class="label">CPU delta</span><strong>${esc(formatDelta(result.delta.cpuTimeNs, formatCpu))}</strong></div><div class="metric"><span class="label">Peak memory delta</span><strong>${esc(formatDelta(result.delta.peakMemoryBytes, formatBytes))}</strong></div><div class="metric"><span class="label">I/O write delta</span><strong>${esc(formatDelta(recordedDelta(left.ioWriteBytes, right.ioWriteBytes), formatBytes))}</strong></div><div class="metric"><span class="label">Leftover delta</span><strong>${esc(formatDelta(recordedDelta(left.leftoverCount, right.leftoverCount), display))}</strong></div><div class="metric"><span class="label">Peak PID delta</span><strong>${esc(formatDelta(recordedDelta(left.peakPids, right.peakPids), display))}</strong></div></div>
        <section class="panel"><div class="panel-head"><h2>Memory traces</h2></div><p class="hint">Each trace is aligned to its own first sample.</p>${lineChart([{ name: 'Before', points: series(beforeRows, 'memoryCurrentBytes') }, { name: 'After', tone: 'secondary', points: series(afterRows, 'memoryCurrentBytes') }], 'bytes', { label: 'Compared memory', relative: true })}</section>
        <section class="panel"><div class="panel-head"><h2>CPU traces</h2></div>${lineChart([{ name: 'Before', points: series(beforeRows, 'cpuUsageNs') }, { name: 'After', tone: 'secondary', points: series(afterRows, 'cpuUsageNs') }], 'cpu', { label: 'Compared CPU', relative: true })}</section>
        <p class="hint">Single-run deltas are descriptive. They are not statistical evidence.</p>`;
      bindCharts(box);
    } catch (error) { box.innerHTML = `<p class="form-error">${esc(error.message)}</p>`; }
  };
  document.querySelector('#compareform').requestSubmit();
}
function side(ledger) {
  return `<p>${badge(ledger.status)} ${esc(ledger.measurementMethod)}</p><p>Wall ${esc(formatMs(ledger.wallTimeMs))}</p><p>CPU ${esc(formatCpu(ledger.cpuTimeNs))}</p><p>Peak ${esc(formatBytes(ledger.peakMemoryBytes))}</p><p>Leftovers ${esc(display(ledger.leftoverCount))}</p>`;
}

async function probe(current) {
  const result = await api('/probe?fresh=1');
  if (current !== generation) return;
  const fields = [
    ['Linux', result.linux, 'The runner and dashboard require a Linux host.'],
    ['cgroup v2', result.cgroupV2, 'Checks for the unified cgroup hierarchy.'],
    ['Writable cgroup', result.cgroupWritable, 'This user must be able to create a child cgroup and read its counters.'],
    ['Reflink', result.reflink, 'Workspace fork tries FICLONE before falling back.'],
    ['Overlay', result.overlay, 'Workspace fork tries an overlay mount before a full copy.'],
    ['Full copy', result.copy, 'Workspace fork can copy files when reflink and overlay are unavailable.'],
    ['memory.peak', result.memoryPeak, 'Root cgroup memory.peak is separate from a run child cgroup.'],
    ['Memory PSI', result.memoryPsi, 'Admission control reads memory pressure when this file exists.'],
    ['KVM', result.kvm, 'The microVM backend needs /dev/kvm.'],
    ['Firecracker', result.firecracker, 'Checks for the pinned Firecracker binary.'],
    ['microVM ready', microvmEnabled(result), 'Requires a validated guest, kernel, rootfs agent, and KVM.']
  ];
  paint(`<section class="panel"><div class="panel-head"><h2>Host capabilities</h2><span class="hint">Probe ${esc(display(result.probeDurationMs))} ms · ${esc(result.bind)}:${esc(result.port)}</span></div><div class="probe">${fields.map(([name, value, note]) => `<article><span class="label">${esc(name)}</span><strong class="${value ? 'yes' : 'no'}">${value ? 'Available' : 'Unavailable'}</strong><p class="hint">${esc(note)}</p></article>`).join('')}</div></section><p class="callout warn">microVM: ${esc(result.microvmReason)}</p>`);
}

async function docs(current) {
  const markdown = await fetch('/learn.md', { credentials: 'same-origin' }).then(response => { if (!response.ok) throw new Error('Docs page unavailable'); return response.text(); });
  if (current !== generation) return;
  const rendered = renderMarkdown(markdown);
  paint(`<article class="panel docs"><nav class="toc" aria-label="On this page">${rendered.toc}</nav>${rendered.html}</article>`);
}
function inline(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
}
function renderMarkdown(markdown) {
  const blocks = String(markdown || '').replace(/\r\n/g, '\n').split(/```/);
  const headings = [];
  const html = blocks.map((block, index) => {
    if (index % 2 === 1) return `<pre><code>${esc(block.replace(/^\w*\n/, ''))}</code></pre>`;
    const lines = block.split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (line.startsWith('### ')) { const text = line.slice(4); out.push(`<h3 id="${esc(slug(text))}">${inline(text)}</h3>`); i++; continue; }
      if (line.startsWith('## ')) { const text = line.slice(3); headings.push(text); out.push(`<h2 id="${esc(slug(text))}">${inline(text)}</h2>`); i++; continue; }
      if (line.startsWith('# ')) { const text = line.slice(2); out.push(`<h2 id="${esc(slug(text))}">${inline(text)}</h2>`); i++; continue; }
      if (line.startsWith('|')) {
        const rows = [];
        while (i < lines.length && lines[i].startsWith('|')) { rows.push(lines[i]); i++; }
        const cells = rows.filter(row => !/^\|\s*-+/.test(row)).map(row => row.split('|').slice(1, -1).map(cell => cell.trim()));
        if (!cells.length) continue;
        const head = cells[0].map(cell => `<th>${inline(cell)}</th>`).join('');
        const body = cells.slice(1).map(row => `<tr>${row.map(cell => `<td>${inline(cell)}</td>`).join('')}</tr>`).join('');
        out.push(`<div class="tablewrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
        continue;
      }
      if (line.startsWith('- ')) {
        const items = [];
        while (i < lines.length && lines[i].startsWith('- ')) { items.push(`<li>${inline(lines[i].slice(2))}</li>`); i++; }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }
      if (/^\d+\. /.test(line)) {
        const items = [];
        while (i < lines.length && /^\d+\. /.test(lines[i])) { items.push(`<li>${inline(lines[i].replace(/^\d+\. /, ''))}</li>`); i++; }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }
      if (!line.trim()) { i++; continue; }
      out.push(`<p>${inline(line)}</p>`);
      i++;
    }
    return out.join('');
  }).join('');
  return { html, toc: headings.map(text => `<a href="#${esc(slug(text))}">${esc(text)}</a>`).join('') };
}

document.querySelectorAll('[data-link]').forEach(link => link.onclick = event => {
  event.preventDefault();
  const route = parseRoute(link.getAttribute('href'));
  go(route.view, route.id);
});
content.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (!link) return;
  event.preventDefault();
  document.querySelector(link.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
refresh.onclick = () => render(parseRoute(location.pathname)).catch(showError);
window.addEventListener('popstate', () => render(parseRoute(location.pathname)).catch(showError));
const tick = () => { document.querySelector('#clock').textContent = new Date().toLocaleTimeString(); };
tick();
setInterval(tick, 1000);
render(parseRoute(location.pathname)).catch(showError);
