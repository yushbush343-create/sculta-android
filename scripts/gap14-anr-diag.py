#!/usr/bin/env python3
"""Temporary emulator-only diagnostic: scroll the editor page until an ANR, then pull the stacks."""
import subprocess, sys, time
from pathlib import Path
mode, apk, out = sys.argv[1], sys.argv[2], Path(sys.argv[3])
out.mkdir(parents=True)
pkg = 'dev.sculta.mobile.gap14qa'
def adb(*c, timeout=180):
    try: return subprocess.run(['adb', *c], capture_output=True, timeout=timeout).stdout.decode(errors='replace')
    except subprocess.TimeoutExpired: return 'TIMEOUT ' + ' '.join(c)
def shell(c, **kw): return adb('shell', c, **kw)
def save(name, text): (out / name).write_text(text)
assert shell('getprop ro.kernel.qemu').strip() == '1', 'emulator only'
adb('root'); adb('wait-for-device'); time.sleep(3)
assert 'Success' in adb('install', '-r', apk)
shell(f'am start -W -n {pkg}/dev.sculta.mobile.MainActivity')
time.sleep(120)
pid = shell(f'pidof {pkg}').strip()
for _ in range(3):
    # The emulator restarts Google services after boot, which takes dependent apps with it.
    time.sleep(60)
    if pid and shell(f'pidof {pkg}').strip() == pid: break
    shell(f'am start -W -n {pkg}/dev.sculta.mobile.MainActivity'); time.sleep(60)
    pid = shell(f'pidof {pkg}').strip()
save('stack-idle.txt', shell(f'debuggerd -b {pid}'))
save('top-idle.txt', shell('top -b -H -n 1 -m 25'))
def anr(): return pkg in shell('logcat -d -b events -s am_anr')
# Same gesture as the harness: right edge, 14 down then 28 up, one third of the screen, 600 ms.
w, h = 1080, 2400
times, hit = [], None
for i in range(126):
    d = 1 if i % 42 < 14 else -1
    start = time.monotonic()
    shell(f'input swipe {w-12} {h//2} {w-12} {h//2 - d*h//3} 600')
    swiped = time.monotonic() - start
    if mode == 'dump':
        shell('uiautomator dump /sdcard/u.xml')
    time.sleep(1)
    times.append(f'{i} swipe={swiped:.1f}s total={time.monotonic()-start:.1f}s')
    if i in (10, 30): save(f'stack-swipe{i}.txt', shell(f'debuggerd -b {pid}')); save(f'top-swipe{i}.txt', shell('top -b -H -n 1 -m 25'))
    if anr(): hit = i; break
    if shell(f'pidof {pkg}').strip() != pid: hit = f'INVALID app process gone at {i}'; break
    if i == 7: time.sleep(10); save('top-offscreen-idle.txt', shell(f'top -b -H -n 1 -p {pid}'))
save('timing.txt', '\n'.join(times))
save('result.txt', f'mode={mode} anr_at_swipe={hit} swipes={len(times)}\n')
time.sleep(30)
save('anr-traces.txt', shell('cat /data/anr/anr_* 2>/dev/null'))
save('lastanr.txt', shell('dumpsys activity lastanr'))
save('dropbox.txt', shell('dumpsys dropbox --print data_app_anr'))
save('gfxinfo.txt', shell(f'dumpsys gfxinfo {pkg}'))
save('logcat.txt', adb('logcat', '-d'))
(out / 'screen.png').write_bytes(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True).stdout)
print((out / 'result.txt').read_text())
