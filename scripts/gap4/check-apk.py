"""Verify locally assembled Android packages against this checkout and SDK 35."""
import hashlib, os, subprocess, zipfile
from pathlib import Path
from xml.etree import ElementTree

tools=Path(os.environ['ANDROID_HOME'])/'build-tools/35.0.0'
assets=[p for p in Path('app/src/main/assets').rglob('*') if p.is_file()]
reports=list(Path('app/build/test-results/testDebugUnitTest').glob('TEST-*.xml'))
assert reports
count=0
for path in reports:
    report=ElementTree.parse(path).getroot()
    assert not any(int(report.attrib[k]) for k in ['skipped','failures','errors'])
    count+=int(report.attrib['tests'])
assert count>0
print(count,'JVM tests passed')
for build,name in [('debug','app-debug.apk'),('release','app-release-unsigned.apk')]:
    apk=Path('app/build/outputs/apk')/build/name
    if build=='debug':
        subprocess.run([tools/'apksigner','verify',apk],check=True)
    subprocess.run([tools/'zipalign','-c','4',apk],check=True)
    info=subprocess.check_output([tools/'aapt','dump','badging',apk],text=True)
    assert "launchable-activity: name='dev.sculta.mobile.MainActivity'" in info
    assert "targetSdkVersion:'34'" in info and "sdkVersion:'26'" in info
    code=os.environ.get('SCULTA_GAP4_QA')
    if build=='debug' and code:
        assert "package: name='dev.sculta.mobile.gap4'" in info
        assert "application-label:'Sculta Materials QA'" in info
        assert "versionCode='"+code+"'" in info and 'gap4-qa'+code in info
    else:
        assert "package: name='dev.sculta.mobile'" in info
        assert "application-label:'Sculta Mobile'" in info
    if build=='release':
        assert "versionCode='7'" in info and 'gap4-qa' not in info
    with zipfile.ZipFile(apk) as z:
        assert z.testzip() is None
        for f in assets:
            assert z.read(str(f.relative_to('app/src/main')))==f.read_bytes(),f
    print(info.splitlines()[0])
    print(name,hashlib.sha256(apk.read_bytes()).hexdigest(),len(assets),'matching assets')
