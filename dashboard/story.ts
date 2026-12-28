export function verdict(ledger) {
  const count = ledger?.leftoverCount;
  if (ledger?.status === 'leftovers') {
    const named = count == null ? 'an unknown number of child processes' : `${count} child process${count === 1 ? '' : 'es'}`;
    return {
      tone: 'warn',
      title: 'The exit code hid a leftover process',
      body: `The command finished, and TryAcct found ${named} still alive. It reaped the leftover ${count === 1 ? 'process' : 'processes'}. A plain exit code would not have shown that.`
    };
  }
  if (ledger?.status === 'ok') {
    return {
      tone: 'ok',
      title: 'The command finished cleanly',
      body: 'The recorded exit code is 0 and no leftover child was recorded. The counters below are the measurements this host actually captured.'
    };
  }
  if (ledger?.status === 'timeout') {
    return { tone: 'bad', title: 'The command ran past its timeout', body: 'TryAcct stopped the attempt and recorded a timeout. This is not a successful run.' };
  }
  if (ledger?.status === 'infra-error') {
    return { tone: 'bad', title: 'The requested run did not produce a usable result', body: 'An infrastructure error means the backend could not complete the attempt. Do not treat this as a successful isolated run.' };
  }
  if (ledger?.status === 'admission-refused') {
    return { tone: 'warn', title: 'The run was refused before it started', body: 'Admission control refused this attempt. No command result was recorded.' };
  }
  if (ledger?.status === 'command-failed') {
    return { tone: 'bad', title: 'The command itself failed', body: `The recorded exit code is ${ledger.exitCode == null ? 'unknown' : ledger.exitCode}.` };
  }
  return { tone: 'warn', title: 'Read this attempt from its ledger', body: 'The status is not one of the usual outcomes. The recorded fields below are the source of truth.' };
}

export function claims(ledger) {
  const rows = [];
  rows.push({ allowed: true, text: `Measured with ${ledger?.measurementMethod || 'unknown'}.` });
  if (ledger?.enforcement === 'none') rows.push({ allowed: false, text: 'No resource limit was enforced on this run.' });
  else if (ledger?.enforcement) rows.push({ allowed: true, text: `Enforcement recorded as ${ledger.enforcement}.` });
  else rows.push({ allowed: false, text: 'Enforcement is unknown.' });
  rows.push({ allowed: false, text: 'A process or cgroup run is resource accounting, not a security sandbox.' });
  if (ledger?.backend === 'microvm' && ledger?.status !== 'ok') rows.push({ allowed: false, text: 'This microVM attempt did not finish successfully. Do not claim the guest command ran.' });
  if (ledger?.backend === 'microvm' && ledger?.status === 'ok') rows.push({ allowed: true, text: 'The microVM ledger status is ok. Confirm the guest launched before describing isolation.' });
  if (ledger?.anonMemoryBytes == null) rows.push({ allowed: false, text: 'Anonymous memory is unknown. RSS is not private memory.' });
  if (ledger?.workspace && ledger.workspace !== 'none') rows.push({ allowed: true, text: `Workspace ${ledger.workspace} used backend ${ledger.workspaceBackend || 'unknown'}.` });
  return rows;
}

export function timeline(trace) {
  const labels = { start: 'Started', exec: 'Command executed', 'leftover-reap': 'Leftover child reaped', exit: 'Finished', timeout: 'Timed out' };
  return (trace || []).filter(row => row.type === 'event').map(row => ({
    event: row.event,
    timeMs: row.timeMs,
    label: labels[row.event] || row.event,
    reason: row.reason || ''
  }));
}

export function processForest(rows) {
  const list = rows || [];
  const byParent = {};
  for (const row of list) {
    const key = String(row.ppid);
    if (!byParent[key]) byParent[key] = [];
    byParent[key].push(row);
  }
  const ids = new Set(list.map(row => row.pid));
  return { roots: list.filter(row => !ids.has(row.ppid)), byParent };
}
