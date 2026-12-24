#!/usr/bin/env python3
"""Opt-in Android API-26+ installation/lifecycle smoke; fail closed on no device.

Requires a *real* adb-connected device or explicitly selected emulator.
Does not uninstall, clear user data, grant permissions, or modify global logs.
Only isolated Gap14 QA application IDs may be installed by this harness.
This is launch/activity/lifecycle evidence, NOT physical GPU/thermal/UI acceptance.
"""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--apk', required=True, type=Path)
p.add_argument('--serial', required=True, help='Explicit adb device serial from adb devices')
p.add_argument('--adb', default=os.environ.get('ADB','adb'))
p.add_argument('--aapt', default=os.environ.get('AAPT','aapt'))
p.add_argument('--apksigner', default=os.environ.get('APKSIGNER','apksigner'))
p.add_argument('--output', required=True, type=Path)
p.add_argument('--allow-install', action='store_true', help='Install/update this exact isolated QA APK; necessary for testing')
args = p.parse_args()
if not args.allow_install: p.error('--allow-install is required; this test installs an isolated QA application')
out=args.output
out.mkdir(parents=True,exist_ok=False)
report={'status':'failed','serial':args.serial,'apkSha256':None,'checks':[],'scope':'ADB activity lifecycle only'}
def run(cmd, timeout=90, binary=False):
    proc=subprocess.run([str(x) for x in cmd],capture_output=True,timeout=timeout)
    if proc.returncode:
        raise RuntimeError(f'{Path(str(cmd[0])).name} exited {proc.returncode}: '+proc.stderr.decode(errors='replace')[-1200:])
    return proc.stdout if binary else proc.stdout.decode(errors='replace').strip()
def adb(*cmd, **kw): return run([args.adb,'-s',args.serial,*cmd],**kw)
def mark(name, **details): report['checks'].append({'check':name,**details})
def active():
    state=adb('shell','dumpsys','activity','activities')
    return any(pkg in row and ('mResumedActivity' in row or 'topResumedActivity' in row) for row in state.splitlines())
def wait_until(predicate,label,seconds=45):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        if predicate(): return
        time.sleep(1)
    raise RuntimeError(label+' unavailable before timeout')
def screen(name):
    data=adb('exec-out','screencap','-p',binary=True)
    if not data.startswith(b'\x89PNG\r\n\x1a\n'): raise RuntimeError('Screenshot did not return PNG')
    (out/(name+'.png')).write_bytes(data)
def launch():
    start=time.monotonic()
    launch_text=adb('shell','am','start','-W','-n',pkg+'/'+activity,timeout=60)
    if 'Error:' in launch_text: raise RuntimeError(launch_text)
    wait_until(active,'Resumed activity')
    pid=adb('shell','pidof',pkg)
    if not pid.strip(): raise RuntimeError('App process not found')
    return {'elapsedMs':round((time.monotonic()-start)*1000),'pid':pid,'amStart':launch_text}
try:
    for binary in [args.adb,args.aapt,args.apksigner]:
        if not shutil.which(binary): raise RuntimeError('Missing Android tool: '+binary)
    if not args.apk.is_file(): raise RuntimeError('APK missing')
    report['apkSha256']=hashlib.file_digest(args.apk.open('rb'),'sha256').hexdigest()
    run([args.apksigner,'verify','--verbose',args.apk])
    badging=run([args.aapt,'dump','badging',args.apk])
    p_name=re.search(r"package: name='([^']+)'",badging)
    p_act=re.search(r"launchable-activity: name='([^']+)'",badging)
    if not p_name or not p_act: raise RuntimeError('Unable to inspect APK identity/launcher')
    pkg,activity=p_name.group(1),p_act.group(1)
    if not re.fullmatch(r'dev\.sculta\.mobile\.gap14qa(?:[0-9]+)?',pkg): raise RuntimeError('Only isolated Gap 14 QA application IDs may be installed')
    report.update(package=pkg,activity=activity)
    devices=run([args.adb,'devices','-l'])
    if not any(row.split()[:2]==[args.serial,'device'] for row in devices.splitlines()):
        report['status']='blocked-no-authorized-device';raise RuntimeError('Selected ADB device is absent, offline or unauthorized')
    emulator=adb('shell','getprop','ro.kernel.qemu')=='1'
    report['device']={'type':'emulator' if emulator else 'physical-device-reported-by-adb','model':adb('shell','getprop','ro.product.model'),'api':adb('shell','getprop','ro.build.version.sdk'),'abi':adb('shell','getprop','ro.product.cpu.abi')}
    if int(report['device']['api'])<26: raise RuntimeError('Android API 26+ required')
    mark('signed-isolated-apk')
    if 'Success' not in adb('install','-r',str(args.apk),timeout=180): raise RuntimeError('ADB install/update not confirmed')
    mark('installed')
    # Cold launch, then home/resume, rotation through activity-level UI is recorded
    # manually because changing system rotation settings may surprise the owner.
    adb('shell','am','force-stop',pkg)
    cold=launch();mark('cold-launch',**cold);screen('cold-launch')
    adb('shell','input','keyevent','KEYCODE_HOME')
    wait_until(lambda:not active(),'Backgrounded activity')
    mark('backgrounded')
    mark('resume',**launch());screen('resume')
    # Restrict logs to this application process, never clear system/user logs.
    logs=adb('logcat','-d','-t','200','--pid',adb('shell','pidof',pkg).split()[0])
    (out/'app-process-log.txt').write_text(logs)
    if 'FATAL EXCEPTION' in logs or re.search(r'ANR in '+re.escape(pkg),logs): raise RuntimeError('Fatal exception/ANR in captured process log')
    mem=adb('shell','dumpsys','meminfo',pkg)
    (out/'app-meminfo.txt').write_text(mem)
    mark('process-survived-resume')
    report['status']='passed-adb-launch-lifecycle'
    report['notVerified']=['Actual modeling/animation editor workflow','Physical GPU performance or thermals','Stylus and multitouch','File-picker save/reopen','Roblox Studio interoperability']
except Exception as exc:
    report['error']=str(exc)
    print(report['error'], file=sys.stderr)
finally:
    (out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
    print(str(out/'report.json'))
sys.exit(0 if report['status']=='passed-adb-launch-lifecycle' else 2)
