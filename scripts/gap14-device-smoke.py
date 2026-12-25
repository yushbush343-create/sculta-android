#!/usr/bin/env python3
"""Opt-in Android API-26+ installation/lifecycle smoke; fail closed on no device.

Requires a *real* adb-connected device or explicitly selected emulator.
Does not uninstall, clear user data, grant permissions, or modify global logs.
Only isolated Gap14 QA application IDs may be installed by this harness.
This is launch/activity/lifecycle evidence, NOT physical GPU/thermal/UI acceptance.
"""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, time
from xml.etree import ElementTree
from pathlib import Path

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--apk', required=True, type=Path)
p.add_argument('--serial', required=True, help='Explicit adb device serial from adb devices')
p.add_argument('--adb', default=os.environ.get('ADB','adb'))
p.add_argument('--aapt', default=os.environ.get('AAPT','aapt'))
p.add_argument('--apksigner', default=os.environ.get('APKSIGNER','apksigner'))
p.add_argument('--output', required=True, type=Path)
p.add_argument('--interact', action='store_true', help='Scripted touch, rotation, process-death and memory checks. Types into the QA app draft and temporarily changes rotation settings')
p.add_argument('--minutes', type=float, default=3, help='Memory/thermal sampling duration for --interact')
p.add_argument('--allow-install', action='store_true', help='Install/update this exact isolated QA APK; necessary for testing')
args = p.parse_args()
if not args.allow_install: p.error('--allow-install is required; this test installs an isolated QA application')
out=args.output
out.mkdir(parents=True,exist_ok=False)
report={'status':'failed','serial':args.serial,'apkSha256':None,'checks':[],'scope':'ADB activity lifecycle only' if not args.interact else 'ADB lifecycle plus scripted touch, rotation, process death and memory'}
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
def raw_screen():
    data=adb('exec-out','screencap',binary=True)
    w,h=int.from_bytes(data[:4],'little'),int.from_bytes(data[4:8],'little')
    return w,h,data[len(data)-w*h*4:]
def changed(a,b,box=None):
    # Fraction of sampled pixels that differ inside box (left, top, right, bottom).
    if a[:2]!=b[:2]: return 1.0
    w,h=a[:2]; l,t,r,bt=box or (0,0,w,h)
    pts=[(y*w+x)*4 for y in range(max(t,0),min(bt,h),4) for x in range(max(l,0),min(r,w),4)]
    return sum(a[2][i:i+3]!=b[2][i:i+3] for i in pts)/max(len(pts),1)
def nodes(name=None):
    adb('shell','uiautomator','dump','/sdcard/gap14-ui.xml',timeout=120)
    xml=adb('exec-out','cat','/sdcard/gap14-ui.xml')
    if name: (out/(name+'.xml')).write_text(xml)
    return [n.attrib for n in ElementTree.fromstring(xml).iter('node')]
def box(node): return tuple(map(int,re.findall(r'-?\d+',node['bounds'])))
def match(rows,key):
    for n in rows:
        if key in (n.get('resource-id'),n.get('text'),n.get('content-desc')):
            l,t,r,b=box(n)
            if r-l>2 and b-t>2: return n
def fling(dy,duration):
    # Swipes stay inside the tool sheet, below its header and above the bottom bar.
    w,h=raw_screen()[:2];y=int(h*(.66 if dy>0 else .88))
    adb('shell','input','swipe',str(w-12),str(y),str(w-12),str(y+int(dy*h*.22)),str(duration))
def find(key,scrolls=50):
    # Use it where it is, else fling to the top of the tool sheet and walk down.
    h=raw_screen()[1]
    for attempt in range(scrolls+1):
        node=match(nodes(),key)
        if node:
            l,t,r,b=box(node)
            if key in ('viewport-canvas','project-toggle') or t>h*0.08 and b<h*0.94: return node  # those two never scroll
        if attempt==0:
            for _ in range(15): fling(1,80)
        else: fling(1 if node and box(node)[1]<=h*0.08 else -1,600)
        time.sleep(1)
    raise RuntimeError('UI node not found on screen: '+key)
def center(node):
    l,t,r,b=box(node); return (l+r)//2,(t+b)//2
def tap(key):
    x,y=center(find(key));adb('shell','input','tap',str(x),str(y));time.sleep(2)
def ready(): return any('Local engine ready' in (n.get('text','')+n.get('content-desc','')) for n in nodes())
def parse_pss(rows,pkg):
    block=rows.split('Total PSS by process:',1)[-1].split('Total PSS by OOM',1)[0]
    hits=re.findall(r'([\d,]+)K: (\S+)',block)
    app=sum(int(k.replace(',','')) for k,n in hits if n==pkg)
    web=sum(int(k.replace(',','')) for k,n in hits if 'sandboxed_process' in n)
    return {'appPssKb':app,'webviewRendererPssKb':web}
def pss(): return parse_pss(adb('shell','dumpsys','meminfo',timeout=180),pkg)
def thermal():
    temp=re.search(r'temperature: (\d+)',adb('shell','dumpsys','battery'))
    state=re.search(r'Thermal Status: (\d+)',adb('shell','dumpsys','thermalservice'))
    return {'batteryTempC':int(temp.group(1))/10 if temp else None,'thermalStatus':int(state.group(1)) if state else None}
def interact():
    wait_until(ready,'Editor engine ready',180);screen('editor-ready');nodes('editor-ready');mark('editor-interactive')
    canvas=find('viewport-canvas');l,t,r,b=box(canvas);cx,cy=center(canvas);time.sleep(5)
    before=raw_screen();screen('viewport-before')
    adb('shell','input','swipe',str(cx-(r-l)//4),str(cy),str(cx+(r-l)//4),str(cy+(b-t)//5),'700');time.sleep(3)
    after=raw_screen();screen('viewport-after-swipe')
    ratio=changed(before,after,(l,t,r,b))
    if ratio<0.01: raise RuntimeError(f'Touch drag did not change the viewport ({ratio:.4f})')
    mark('touch-orbit',changedPixelRatio=round(ratio,4))
    adb('shell','input','tap',str(cx),str(cy));time.sleep(2);screen('viewport-after-tap');mark('touch-tap-viewport')
    tool=find('Top');before=raw_screen();screen('tool-before')
    x,y=center(tool);adb('shell','input','tap',str(x),str(y));time.sleep(3);screen('tool-after')
    ratio=changed(before,raw_screen())
    if ratio<0.01: raise RuntimeError(f'Top view button did not change the screen ({ratio:.4f})')
    mark('touch-tool-button',button='Top',changedPixelRatio=round(ratio,4))
    marker=f'qa{int(time.time())}'
    tap('gap17-script');adb('shell','input','keyevent','KEYCODE_MOVE_END');adb('shell','input','text',f"'#{marker}'");time.sleep(2)
    if 'mInputShown=true' in adb('shell','dumpsys','input_method'): adb('shell','input','keyevent','KEYCODE_BACK');time.sleep(2)
    # The script panel may be closed after a relaunch; the hidden textarea still reports its text.
    has_marker=lambda: any(n.get('resource-id')=='code-editor' and marker in n.get('text','') for n in nodes())
    if not has_marker(): raise RuntimeError('Typed text did not reach the model code editor')
    screen('edited');tap('project-toggle');tap('checkpoint-save');tap('project-toggle');mark('edit-typed-and-saved',marker=marker)
    pid=adb('shell','pidof',pkg)
    keys=('accelerometer_rotation','user_rotation')
    saved={k:adb('shell','settings','get','system',k) for k in keys}
    try:
        adb('shell','settings','put','system','accelerometer_rotation','0')
        for name,value in (('rotated-landscape','1'),('rotated-portrait','0')):
            adb('shell','settings','put','system','user_rotation',value);time.sleep(6)
            w,h=raw_screen()[:2];screen(name)
            if (w>h)!=(value=='1'): raise RuntimeError('Display did not rotate: '+name)
            if adb('shell','pidof',pkg)!=pid or not active(): raise RuntimeError('App restarted or left foreground on rotation')
            if not has_marker(): raise RuntimeError('Edit lost after rotation')
    finally:
        for k,v in saved.items():
            if v!='null': adb('shell','settings','put','system',k,v)
    mark('rotation-kept-process-and-edit')
    adb('shell','input','keyevent','KEYCODE_HOME');wait_until(lambda:not active(),'Backgrounded activity')
    time.sleep(10);resumed=launch()
    if not has_marker(): raise RuntimeError('Edit lost after home/resume')
    screen('resume-with-edit');mark('home-resume-kept-edit',samePid=resumed['pid']==pid)
    adb('shell','input','keyevent','KEYCODE_HOME');wait_until(lambda:not active(),'Backgrounded activity');time.sleep(5)
    def killed():
        adb('shell','am','kill',pkg)
        return not adb('shell',f'pidof {pkg} || true')
    wait_until(killed,'Background process death',60)
    again=launch()
    if again['pid']==pid: raise RuntimeError('Process was not replaced')
    wait_until(ready,'Editor engine ready after process death',180)
    if not has_marker(): raise RuntimeError('Project draft not recovered after process death')
    wait_until(lambda:any(n.get('text','').lower()=='build success' for n in nodes()),'Recovered script did not build',60)
    screen('recovered-after-process-death');mark('process-death-recovery',oldPid=pid,newPid=again['pid'])
    find('viewport-canvas')
    samples=[];start=time.monotonic();adb('shell','dumpsys','gfxinfo',pkg,'reset')
    while True:
        l,t,r,b=box(find('viewport-canvas'));cx,cy=(l+r)//2,(t+b)//2
        for dx in (1,-1)*5: adb('shell','input','swipe',str(cx-dx*(r-l)//4),str(cy),str(cx+dx*(r-l)//4),str(cy),'500')
        samples.append({'seconds':round(time.monotonic()-start),**pss(),**thermal()})
        if time.monotonic()-start>=args.minutes*60: break
    (out/'samples.json').write_text(json.dumps(samples,indent=2)+'\n')
    (out/'gfxinfo.txt').write_text(adb('shell','dumpsys','gfxinfo',pkg))
    screen('after-sustained-use')
    if adb('shell','pidof',pkg)!=again['pid']: raise RuntimeError('App process died during sustained use')
    mark('sustained-use',samples=len(samples),first=samples[0],last=samples[-1])
def bad_rows(logs,pkg):
    return [row for row in logs.splitlines() if re.search(r'ANR in '+re.escape(pkg)+r'|Process: '+re.escape(pkg)+r'\b|Fatal signal .*sculta|[Rr]ender(er)? process.*(gone|crash)|Uncaught .*/assets/',row)]
def scan_logs():
    logs=adb('logcat','-d',timeout=180)
    (out/'logcat.txt').write_text(logs)
    bad=bad_rows(logs,pkg)
    if bad: raise RuntimeError('Crash/ANR/uncaught error in logcat: '+' | '.join(bad[:5]))
    mark('logcat-clean')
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
    if args.interact: interact();scan_logs()
    report['status']='passed-adb-launch-lifecycle'
    report['notVerified']=['Full modeling/animation editor workflow','Physical GPU performance or thermals','Stylus and multitouch','File-picker save/reopen','Roblox Studio interoperability']
except Exception as exc:
    report['error']=str(exc)
    print(report['error'], file=sys.stderr)
    if args.interact and report.get('device'):
        try: screen('failure');nodes('failure');(out/'logcat.txt').write_text(adb('logcat','-d',timeout=180));(out/'last-anr.txt').write_text(adb('shell','dumpsys','activity','lastanr',timeout=120))
        except Exception as more: report['errorCapture']=str(more)
        try:
            # ANR thread stacks need root, which only an emulator image offers.
            if report['device']['type']=='emulator':
                adb('root');adb('wait-for-device');(out/'anr-traces.txt').write_text(adb('shell','cat /data/anr/* 2>/dev/null || true',timeout=120))
        except Exception as more: report['errorCapture']=str(more)
finally:
    (out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
    print(str(out/'report.json'))
sys.exit(0 if report['status']=='passed-adb-launch-lifecycle' else 2)
