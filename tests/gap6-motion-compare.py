"""Numerical independent comparison of actual baked editor tracks.
Usage: python tests/gap6-motion-compare.py BEFORE [AFTER]
Metric diagnostics, not production quality acceptance thresholds.
"""
import json,math,sys,statistics
from pathlib import Path

def dist(a,b):return math.dist(a,b)
def sub(a,b):return [x-y for x,y in zip(a,b)]
def dot(a,b):return sum(x*y for x,y in zip(a,b))
def angle(a,b):
    den=math.hypot(*a)*math.hypot(*b)
    return math.degrees(math.acos(max(-1,min(1,dot(a,b)/den)))) if den else 0
def magnitude(x):return math.hypot(*x)
def rms(x): return math.sqrt(sum(v*v for v in x)/len(x)) if x else 0
def wrap(a):return (a+180)%360-180
def stats(data):
    poses=data['poseSamples'];fps=data['fps'];r=data['report'];legs=r['legs'];first=poses[0]
    def p(fr,b):return fr[b]['p']
    def qangle(q1,q2):return math.degrees(2*math.acos(max(0,min(1,abs(dot(q1,q2))))))
    def normangle(a,b,c):return angle(sub(a,b),sub(c,b))
    ids=list(first);root=next(i for i in ids if data['boneParent'][i] is None)
    head=next((i for i in ids if i.lower()=='head'),None)
    hips=next((i for i in ids if i.lower()=='hips'),root)
    def yaw(fr):
        # Both rigs use a forward +Z root in world / local axes.
        f=fr[root]['front'];return math.degrees(math.atan2(f[0],f[2]))
    def body_pitch(fr):
        # Rotation relative to heading (world-space root->head line). For creatures
        # already horizontal, compare excursion rather than absolute pitch.
        a=sub(p(fr,head),p(fr,hips));heading=math.radians(yaw(fr))
        z=a[0]*math.sin(heading)+a[2]*math.cos(heading)
        return math.degrees(math.atan2(z,a[1]))
    lo=math.ceil(3.75*fps);hi=min(len(poses),math.ceil(7.75*fps))
    sprint=poses[lo:hi];pitch=[body_pitch(f) for f in sprint] if head else []
    turn=poses[math.ceil(11.5*fps):math.ceil(12.75*fps)]
    # Absolute root motion and per-frame finite differences, preserving hard-corner timing.
    peaks={}
    for label,which in [('knee',[l[1] for l in legs]),('feet',[l[-1] for l in legs]),('all',ids)]:
        vs=[]
        for i in range(1,len(poses)-1):
            for b in which:
                x,y,z=[p(f,b) for f in poses[i-1:i+2]]
                a=magnitude([u-2*v+w for u,v,w in zip(x,y,z)])
                vs.append((a,i/fps,b))
        if vs:
            a,t,b=max(vs);peaks[label]={'d2_m':round(a,5),'time_s':round(t,4),'bone':b,'rms':round(rms([a for a,_,_ in vs]),5)}
    # Within sprint segment, body pitch and knee extension in actual FK.
    bends=[normangle(p(f,l[0]),p(f,l[1]),p(f,l[-1])) for f in sprint for l in legs]
    fingers=[i for i in ids if i.lower().startswith(('index1','middle1','ring1','pinky1'))]
    finger_moves=[qangle(first[i]['q'],f[i]['q']) for i in fingers for f in sprint]
    spine=[i for i in ids if i.lower().startswith(('spine','chest')) or i.lower()=='neck']
    # Adjacent-frame local quaternion change measures articulated spine/neck motion (not rigid root turns).
    spine_speed=[qangle(a[i]['q'],b[i]['q']) for a,b in zip(sprint,sprint[1:]) for i in spine]
    return {
      'steps':r['steps'],'minPlanted':r['minPlanted'],'legHeight':round(r['legHeight'],5),
      'short_m':round(r['short'],5),'contact_drift_m':round(data['worstContact'],6),'contactAt':data['contactAt'],
      'maxDrop_m':round(r['maxDrop'],5),'joint_d2':peaks,
      'sprint_body_pitch_mean_deg':round(statistics.mean(pitch),2) if pitch else None,
      'sprint_body_pitch_range_deg':[round(min(pitch),2),round(max(pitch),2)] if pitch else None,
      'sprint_min_knee_angle_deg':round(min(bends),2) if bends else None,
      'sprint_mean_knee_angle_deg':round(statistics.mean(bends),2) if bends else None,
      'sprint_max_finger_curl_delta_deg':round(max(finger_moves),2) if finger_moves else None,
      'sprint_spine_motion_rms_deg':round(rms(spine_speed),2),
      'turn_root_yaw_deg':[round(yaw(turn[0]),2),round(yaw(turn[-1]),2)] if turn else None,
    }
if __name__=='__main__':
    roots=[Path(x) for x in sys.argv[1:]]
    for kind in ['Human','Hound','Demon','Spider','Crawler']:
        for i,r in enumerate(roots):
            f=r/kind/'trace.json'
            if not f.exists():continue
            print(kind,('baseline' if i==0 else 'candidate'),json.dumps(stats(json.loads(f.read_text()))))
