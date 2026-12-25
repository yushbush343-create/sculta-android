import subprocess,re,collections
pats={'private-key':rb'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----\s*\n[A-Za-z0-9+/=]{20}','github-token':rb'gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60}','aws-key':rb'AKIA[0-9A-Z]{16}','google-key':rb'AIza[0-9A-Za-z_-]{35}','hf-token':rb'hf_[A-Za-z0-9]{34}','sk-key':rb'\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}','slack':rb'xox[baprs]-[A-Za-z0-9-]{20,}'}
objs=subprocess.run(['git','rev-list','--all','--objects'],capture_output=True,check=True).stdout.splitlines()
names={l.split(b' ',1)[0]:(l.split(b' ',1)[1] if b' ' in l else b'') for l in objs}
p=subprocess.Popen(['git','cat-file','--batch'],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
hits=set();blobs=0
for sha,name in names.items():
    p.stdin.write(sha+b'\n');p.stdin.flush();h=p.stdout.readline().split();data=p.stdout.read(int(h[2]));p.stdout.read(1)
    if h[1]!=b'blob':continue
    blobs+=1
    for k,r in pats.items():
        if re.search(r,data):hits.add((k,name.decode()))
    if re.search(rb'(?i)\.(keystore|jks|p12|pfx)$|(^|/)\.env$',name):hits.add(('secret-file',name.decode()))
print('blobs',blobs,'hits',len(hits))
for h in sorted(hits):print(*h)
