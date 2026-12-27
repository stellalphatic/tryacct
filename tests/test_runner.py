import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / 'tryacct'


class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.cwd = Path(self.tmp.name)
        self.env = {**os.environ, 'XDG_STATE_HOME': str(self.cwd / 'state')}

    def call(self, *args, timeout=15):
        return subprocess.run([str(BIN), *map(str, args)], cwd=self.cwd,
                              env=self.env, text=True, capture_output=True,
                              timeout=timeout)

    def ledger(self):
        return json.loads((self.cwd / 'tryacct-ledger.json').read_text())

    def test_probe(self):
        p = self.call('probe')
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn('microvmAvailable', json.loads(p.stdout))

    def test_process_ledger_trace_and_exit(self):
        p = self.call('run', '--', '/bin/true')
        self.assertEqual(p.returncode, 0, p.stderr)
        a = self.ledger()
        self.assertEqual(a['status'], 'ok')
        self.assertIn(a['measurementMethod'], ['proc-rusage', 'cgroup-v2'])
        trace = [json.loads(x) for x in (self.cwd / 'tryacct-trace.jsonl').read_text().splitlines()]
        self.assertEqual(trace[0]['type'], 'header')
        self.assertTrue(any(x['type'] in ('sample', 'event') for x in trace[1:]))
        p = self.call('run', '--', '/bin/false')
        self.assertEqual(p.returncode, 1)
        self.assertEqual(self.ledger()['status'], 'command-failed')

    def test_timeout(self):
        p = self.call('run', '--timeout', '1', '--', '/bin/sleep', '5')
        self.assertEqual(p.returncode, 124, p.stderr)
        self.assertEqual(self.ledger()['status'], 'timeout')

    def test_microvm_never_executes_on_host(self):
        marker = self.cwd / 'marker'
        p = self.call('run', '--backend', 'microvm', '--', '/usr/bin/touch', marker)
        self.assertNotEqual(p.returncode, 0)
        self.assertFalse(marker.exists())
        self.assertEqual(self.ledger()['backend'], 'microvm')
        self.assertEqual(self.ledger()['status'], 'infra-error')

    def test_workspace_source_unchanged(self):
        src = self.cwd / 'source'
        src.mkdir()
        (src / 'data').write_text('original')
        p = self.call('fork', src, '--name', 'trial')
        self.assertEqual(p.returncode, 0, p.stderr)
        workspace = self.cwd / 'state' / 'tryacct' / 'workspaces' / 'trial'
        (workspace / 'data').write_text('changed')
        self.assertEqual((src / 'data').read_text(), 'original')
        self.assertEqual(self.call('drop', 'trial').returncode, 0)
        self.assertTrue(src.exists())
        self.assertNotEqual(self.call('fork', src, '--name', '../bad').returncode, 0)

    def test_compare_refuses_mixed_backends(self):
        self.call('run', '--', '/bin/true')
        first = self.cwd / 'first.json'
        first.write_text((self.cwd / 'tryacct-ledger.json').read_text())
        self.call('run', '--backend', 'microvm', '--', '/bin/true')
        p = self.call('compare', first, self.cwd / 'tryacct-ledger.json')
        self.assertEqual(p.returncode, 2)
        self.assertIn('different', p.stderr)

    def test_orphan_reap(self):
        p = self.call('run', '--', ROOT / 'fixtures/orphan-server.sh')
        self.assertEqual(p.returncode, 6, p.stderr)
        self.assertGreater(self.ledger()['leftoverCount'], 0)

    def test_detached_orphan_reap(self):
        p = self.call('run', '--', ROOT / 'fixtures/orphan-detached.sh')
        self.assertEqual(p.returncode, 6, p.stderr)
        self.assertGreater(self.ledger()['leftoverCount'], 0)


if __name__ == '__main__':
    unittest.main()
