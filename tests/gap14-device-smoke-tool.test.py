"""Host-side safety checks only. No fake ADB success, no device/emulator claim."""
import json, pathlib, subprocess, sys, tempfile, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
SCRIPT=ROOT/'scripts/gap14-device-smoke.py'
class SmokeToolTest(unittest.TestCase):
    def test_install_requires_explicit_consent(self):
        with tempfile.TemporaryDirectory() as tmp:
            out=pathlib.Path(tmp)/'evidence'
            proc=subprocess.run([sys.executable,str(SCRIPT),'--apk','missing.apk','--serial','explicit','--output',str(out)],capture_output=True,text=True)
            self.assertNotEqual(proc.returncode,0)
            self.assertIn('--allow-install',proc.stderr)
            self.assertFalse(out.exists())
    def test_missing_tool_fails_closed_with_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            out=pathlib.Path(tmp)/'evidence'
            proc=subprocess.run([sys.executable,str(SCRIPT),'--apk','missing.apk','--serial','explicit','--output',str(out),'--allow-install','--adb','/nonexistent/adb'],capture_output=True,text=True)
            self.assertNotEqual(proc.returncode,0)
            report=json.loads((out/'report.json').read_text())
            self.assertEqual(report['status'],'failed')
            self.assertEqual(report['checks'],[])
            self.assertIn('Missing Android tool',report['error'])
if __name__=='__main__': unittest.main()
