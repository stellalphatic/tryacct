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
        self.assertEqual(a['command'], ['/bin/true'])
        self.assertIsNone(a['memoryLimitBytes'])
        self.assertIn(a['measurementMethod'], ['proc-rusage', 'cgroup-v2'])
        if a['measurementMethod'] == 'proc-rusage':
            self.assertGreater(a['peakMemoryBytes'], 0)
        trace = [json.loads(x) for x in (self.cwd / 'tryacct-trace.jsonl').read_text().splitlines()]
        self.assertEqual(trace[0]['type'], 'header')
        self.assertTrue(any(x['type'] in ('sample', 'event') for x in trace[1:]))
        for sample in (x for x in trace if x['type'] == 'sample'):
            self.assertIn('ioReadBytes', sample)
            self.assertIn('ioWriteBytes', sample)
            self.assertEqual(sample['pidsSource'], 'proc')
            self.assertIn(sample['ioSource'], ('proc', 'cgroup-v2'))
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

    def test_microvm_rejects_bad_image_pin(self):
        fake = self.cwd / 'fake'
        fake.write_bytes(b'not a guest image')
        manifest = self.cwd / 'microvm.json'
        manifest.write_text(json.dumps({key: {'path': str(fake), 'sha256': '0' * 64}
                                        for key in ('firecracker', 'kernel', 'rootfs')}))
        self.env['TRYACCT_MICROVM_CONFIG'] = str(manifest)
        p = self.call('probe')
        self.assertFalse(json.loads(p.stdout)['microvmAvailable'])
        self.assertIn('sha256 mismatch', json.loads(p.stdout)['microvmReason'])
        p = self.call('run', '--backend', 'microvm', '--workspace', 'trial', '--', '/bin/true')
        self.assertEqual(p.returncode, 4)
        self.assertEqual(self.ledger()['status'], 'infra-error')

    def test_proc_io_accounting(self):
        p = self.call('run', '--', '/bin/sh', '-c',
                      'dd if=/dev/zero of=data bs=1048576 count=4 2>/dev/null; sleep 0.4')
        self.assertEqual(p.returncode, 0, p.stderr)
        trace = [json.loads(x) for x in (self.cwd / 'tryacct-trace.jsonl').read_text().splitlines()]
        self.assertTrue(any(x['type'] == 'sample' and isinstance(x['ioWriteBytes'], int)
                            for x in trace))
        self.assertIsInstance(self.ledger()['ioWriteBytes'], int)

    def test_cgroup_io_and_known_oom_parsers(self):
        (self.cwd / 'io.stat').write_text(
            '8:0 rbytes=4096 wbytes=8192 rios=1 wios=2\n'
            '8:16 rbytes=100 wbytes=200 rios=1 wios=1\n')
        (self.cwd / 'memory.events').write_text(
            'low 0\nhigh 0\nmax 0\noom 2\noom_kill 2\n')
        helper = self.cwd / 'metrics-test'
        build = subprocess.run(['cc', '-I' + str(ROOT / 'include'), '-O2',
                                '-std=c11', '-Wall', '-Wextra', '-Werror',
                                str(ROOT / 'tests/test_metrics.c'), '-o', str(helper)],
                               capture_output=True, text=True)
        self.assertEqual(build.returncode, 0, build.stderr)
        result = subprocess.run([str(helper), str(self.cwd)],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), '4196 8392 2')

    def test_workspace_source_unchanged(self):
        src = self.cwd / 'source'
        src.mkdir()
        (src / 'data').write_text('original')
        p = self.call('fork', src, '--name', 'trial')
        self.assertEqual(p.returncode, 0, p.stderr)
        backend = p.stdout.strip().rsplit('(', 1)[-1].rstrip(')')
        self.assertIn(backend, ('reflink', 'overlay', 'copy'))
        workspace = self.cwd / 'state' / 'tryacct' / 'workspaces' / 'trial'
        p = self.call('run', '--workspace', 'trial', '--', '/bin/sh', '-c',
                      'printf changed > data')
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual((workspace / 'data').read_text(), 'changed')
        self.assertEqual(self.ledger()['workspaceBackend'], backend)
        self.assertEqual((src / 'data').read_text(), 'original')
        self.assertEqual(self.call('drop', 'trial').returncode, 0)
        self.assertTrue(src.exists())
        self.assertNotEqual(self.call('fork', src, '--name', '../bad').returncode, 0)

    def test_empty_workspace_does_not_claim_reflink(self):
        src = self.cwd / 'empty-source'
        src.mkdir()
        p = self.call('fork', src, '--name', 'empty-trial')
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn('(copy)', p.stdout)
        workspace = self.cwd / 'state' / 'tryacct' / 'workspaces' / 'empty-trial'
        metadata = json.loads((workspace / '.tryacct-workspace.json').read_text())
        self.assertEqual(metadata['backend'], 'copy')
        self.assertEqual(self.call('drop', 'empty-trial').returncode, 0)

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
