import test from 'node:test';
import assert from 'node:assert/strict';
import { lineChart, ledgerTrend, metricBars, series } from '../dist/charts.js';

test('charts omit null samples and keep a zero series labeled', () => {
  const points = series([
    { type: 'sample', timeMs: 10, memoryCurrentBytes: null },
    { type: 'sample', timeMs: 20, memoryCurrentBytes: 0 },
    { type: 'sample', timeMs: 30, memoryCurrentBytes: 0 }
  ], 'memoryCurrentBytes');
  assert.deepEqual(points, [
    { x: 10, y: null },
    { x: 20, y: 0 },
    { x: 30, y: 0 }
  ]);
  const html = lineChart([{ name: 'Memory', points }], 'bytes', { label: 'Memory' });
  assert.match(html, /All recorded samples are 0/);
  assert.doesNotMatch(html, /class="area/);
  assert.doesNotMatch(html, /polyline[^>]*points=""/);
});

test('ledger trend and bars skip unknown measurements', () => {
  const list = [
    { attemptId: '2-1', wallTimeMs: 200, peakMemoryBytes: null, cpuTimeNs: 1000 },
    { attemptId: '1-1', wallTimeMs: 100, peakMemoryBytes: 2048, cpuTimeNs: null }
  ];
  assert.deepEqual(ledgerTrend(list, 'peakMemoryBytes'), [{ x: 0, y: 2048 }]);
  assert.match(metricBars(list, 'peakMemoryBytes', value => `${value}`), /1-1/);
  assert.doesNotMatch(metricBars(list, 'peakMemoryBytes', value => `${value}`), /2-1/);
});
