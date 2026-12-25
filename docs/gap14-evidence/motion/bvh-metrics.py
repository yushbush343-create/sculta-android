import re,math,sys
def R(ax,a):
    c,s=math.cos(a),math.sin(a)
    return {'X':[[1,0,0],[0,c,-s],[0,s,c]],'Y':[[c,0,s],[0,1,0],[-s,0,c]],'Z':[[c,-s,0],[s,c,0],[0,0,1]]}[ax]
mm=lambda A,B:[[sum(A[i][k]*B[k][j] for k in range(3)) for j in range(3)] for i in range(3)]
mv=lambda A,v:[sum(A[i][k]*v[k] for k in range(3)) for i in range(3)]
def load(f):
    h,m=open(f).read().split('MOTION');J=[];st=[];cur=None
    tok=h.split();i=0
    while i<len(tok):
        t=tok[i]
        if t in('ROOT','JOINT'):J.append({'n':tok[i+1],'p':st[-1] if st else None});cur=len(J)-1;i+=2;continue
        if t=='End':J.append({'n':'end','p':st[-1],'ch':[]});cur=len(J)-1;i+=2;continue
        if t=='{':st.append(cur)
        elif t=='}':st.pop()
        elif t=='OFFSET':J[st[-1]]['o']=[float(x)/100 for x in tok[i+1:i+4]];i+=4;continue
        elif t=='CHANNELS':n=int(tok[i+1]);J[st[-1]]['ch']=tok[i+2:i+2+n];i+=2+n;continue
        i+=1
    lines=m.strip().split('\n')[2:];F=[]
    for l in lines:
        v=iter(map(float,l.split()));W=[];P={}
        for j in J:
            pos=list(j['o']);M=[[1,0,0],[0,1,0],[0,0,1]]
            for c in j.get('ch',[]):
                x=next(v)
                if c.endswith('position'):pos['XYZ'.index(c[0])]=x/100
                else:M=mm(M,R(c[0],math.radians(x)))
            if j['p'] is not None:
                pr,pp=W[j['p']];pos=[a+b for a,b in zip(pp,mv(pr,pos))];M=mm(pr,M)
            W.append((M,pos));P[j['n']]=pos
        F.append(P)
    return F
sub=lambda a,b:[x-y for x,y in zip(a,b)]
def bend(P,a,b,c):
    u,v=sub(P[b],P[a]),sub(P[c],P[b]);return math.degrees(math.acos(max(-1,min(1,sum(x*y for x,y in zip(u,v))/math.hypot(*u)/math.hypot(*v)))))
for n in ['walk','walk_s2','wave','jump','sit']:
    F=load(f'out/{n}.bvh');fl=min(P[k][1] for P in F for k in('l_foot','r_foot'))
    sl=[math.hypot(F[i+1][k][0]-F[i][k][0],F[i+1][k][2]-F[i][k][2])*20 for k in('l_foot','r_foot') for i in range(len(F)-1) if max(F[i][k][1],F[i+1][k][1])-fl<.05]
    knee=max(bend(P,s+'_hip',s+'_knee',s+'_ankle') for P in F for s in'lr');elb=max(bend(P,s+'_shoulder',s+'_elbow',s+'_wrist') for P in F for s in'lr')
    seam=sum(math.dist(sub(F[0][k],F[0]['pelvis']),sub(F[-1][k],F[-1]['pelvis'])) for k in F[0])/len(F[0])
    d=sub(F[-1]['pelvis'],F[0]['pelvis'])
    print(f"{n}: frames {len(F)} travel dx {d[0]:.2f} dz {d[2]:.2f} pelvisY {min(P['pelvis'][1] for P in F):.2f}..{max(P['pelvis'][1] for P in F):.2f} contactSamples {len(sl)} footSpeed mean {sum(sl)/max(1,len(sl)):.3f} max {max(sl,default=0):.2f} m/s maxKnee {knee:.0f} maxElbow {elb:.0f} seam {seam:.2f} m  wristY L {max(P['l_wrist'][1] for P in F):.2f} R {max(P['r_wrist'][1] for P in F):.2f}")
