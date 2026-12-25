"""Host-side safety checks only. No fake ADB success, no device/emulator claim."""
import ast, json, pathlib, re, subprocess, sys, tempfile, unittest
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
def helpers(*names):
    # The harness parses arguments on import, so compile only the named pure functions.
    body=[n for n in ast.parse(SCRIPT.read_text()).body if isinstance(n,ast.FunctionDef) and n.name in names]
    space={'re':re};exec(compile(ast.Module(body,[]),str(SCRIPT),'exec'),space)
    return [space[n] for n in names]
class ParserTest(unittest.TestCase):
    PKG='dev.sculta.mobile.gap14qa'
    def test_meminfo_sums_app_and_webview_renderer_once(self):
        parse,=helpers('parse_pss')
        rows='''Total PSS by process:
     87,292K: dev.sculta.mobile.gap14qa (pid 1 / activities)
    109,647K: com.google.android.webview:sandboxed_process0:org.x:0 (pid 2)
     50,000K: system (pid 3)
Total PSS by OOM adjustment:
     87,292K: dev.sculta.mobile.gap14qa (pid 1 / activities)'''
        self.assertEqual(parse(rows,self.PKG),{'appPssKb':87292,'webviewRendererPssKb':109647})
    def test_log_scan_flags_only_this_app(self):
        bad,=helpers('bad_rows')
        mine=['E ActivityManager: ANR in dev.sculta.mobile.gap14qa (x)','E AndroidRuntime: Process: dev.sculta.mobile.gap14qa, PID: 5',
              'D MainActivity: Uncaught TypeError: x (https://appassets.androidplatform.net/assets/js/app.mjs:1)']
        other=['E ActivityManager: ANR in com.google.android.apps.nexuslauncher','E JavaBinder: *** Uncaught remote exception!','E AndroidRuntime: Process: com.other, PID: 6']
        self.assertEqual(bad('\n'.join(mine+other),self.PKG),mine)
if __name__=='__main__': unittest.main()
