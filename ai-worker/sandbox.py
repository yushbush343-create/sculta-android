"""Fail-closed Linux bubblewrap runner for reviewed learned provider adapters."""
import json, os, pathlib, re, shutil, signal, subprocess, sys, tempfile, time

class SandboxError(RuntimeError): pass

ADAPTERS={'shap-e':'generation_shap_e','triposr':'reconstruction_triposr','sdxl-material':'texture_sdxl','sprong-motion':'motion_sprong'}
PATHS={'shap-e':('SCULTA_SHAPE_E_SNAPSHOT',),'triposr':('SCULTA_TRIPOSR_CODE','SCULTA_TRIPOSR_SNAPSHOT'),'sdxl-material':('SCULTA_SDXL_SNAPSHOT',),'sprong-motion':('SCULTA_SPRONG_DIR',)}
MAX_REPLY=32768
MAX_JOB_BYTES=128*1024**2
MAX_JOB_FILES=72
class Sandbox:
    def __init__(self, private_root=None):
        self.private_root=pathlib.Path(private_root).resolve() if private_root is not None else None
    def private_overlap(self,path):
        return self.private_root is not None and (path.is_relative_to(self.private_root) or self.private_root.is_relative_to(path))
    def environment(self, provider):
        env={'PATH':'/usr/bin:/bin','HOME':'/tmp','TMPDIR':'/tmp','LANG':'C.UTF-8',
             'HF_HUB_OFFLINE':'1','TRANSFORMERS_OFFLINE':'1','HF_DATASETS_OFFLINE':'1',
             'PYTHONNOUSERSITE':'1','PYTHONDONTWRITEBYTECODE':'1','OMP_NUM_THREADS':'4'}
        if provider=='sdxl-material' and os.environ.get('SCULTA_SDXL_LICENSE_ACCEPTED')=='1':
            env['SCULTA_SDXL_LICENSE_ACCEPTED']='1'
        if provider=='sprong-motion' and re.fullmatch(r'[0-9a-f]{64}',os.environ.get('SCULTA_SPRONG_BINARY_SHA256','')):
            env['SCULTA_SPRONG_BINARY_SHA256']=os.environ['SCULTA_SPRONG_BINARY_SHA256']
        if os.environ.get('SCULTA_AI_ALLOW_CPU')=='1':env['SCULTA_AI_ALLOW_CPU']='1'
        return env
    def command(self, provider, mode, control, files, out):
        executable=shutil.which('bwrap')
        if not executable or sys.platform!='linux':raise SandboxError('Linux bubblewrap is required for learned providers.')
        worker=pathlib.Path(__file__).resolve().parent
        # The whole read-only system runtime and reviewed worker package are
        # visible inside the sandbox; forbid private data anywhere beneath them.
        protected_mounts=[worker,*[pathlib.Path(p).resolve() for p in ('/usr','/bin','/lib','/lib64','/sbin','/etc/ld.so.cache') if pathlib.Path(p).exists()]]
        if any(self.private_overlap(p) for p in protected_mounts):raise SandboxError('Private worker storage overlaps a sandbox runtime mount.')
        cmd=[executable,'--unshare-all','--unshare-user','--unshare-net','--disable-userns','--die-with-parent','--new-session','--cap-drop','ALL','--clearenv',
             '--ro-bind','/usr','/usr','--proc','/proc','--dev','/dev','--size',str(512*1024**2),'--tmpfs','/tmp','--dir','/models','--dir','/inputs']
        for path in ('/bin','/lib','/lib64','/sbin','/etc/ld.so.cache'):
            if os.path.exists(path):
                if os.path.islink(path):cmd+=['--symlink',os.readlink(path),path]
                else:cmd+=['--ro-bind',path,path]
        # Explicit interpreter prefixes support standalone Python and reviewed virtualenvs.
        # Reject broad roots that could expose the operator's home, credentials or storage.
        for prefix in sorted({sys.prefix,sys.base_prefix},key=len):
            p=pathlib.Path(prefix).resolve()
            if p.is_relative_to('/usr'):continue
            if str(p) in ('/','/opt','/home','/tmp','/var','/etc','/workspace',str(pathlib.Path.home()),str(pathlib.Path.cwd())) or not p.is_dir() or self.private_overlap(p):
                raise SandboxError('Configure a dedicated Python interpreter directory.')
            cmd+=['--ro-bind',str(p),str(p)]
        # Only reviewed code subdirectory is exposed; not Git metadata or working storage.
        cmd+=['--ro-bind',str(worker),'/worker','--bind',str(control),'/control']
        env=self.environment(provider)
        for index,key in enumerate(PATHS[provider] if mode!='security-test' else ()):
            raw=os.environ.get(key)
            if not raw:continue
            configured=pathlib.Path(raw)
            path=configured.resolve(strict=True)
            if configured.is_symlink() or self.private_overlap(path):raise SandboxError('Unsafe configured model mount.')
            if not path.is_dir() or str(path) in ('/','/home','/tmp','/var','/etc','/usr','/opt','/workspace',str(pathlib.Path.home()),str(pathlib.Path.cwd())):
                raise SandboxError('Model path must identify a dedicated reviewed directory.')
            target=f'/models/{index}';cmd+=['--ro-bind',str(path),target];env[key]=target
        for index,(key,path) in enumerate(files.items()):
            if not path.is_file() or path.is_symlink() or path.stat().st_nlink!=1:
                raise SandboxError('Unsafe input mount.')
            target=f'/inputs/{index}';cmd+=['--ro-bind',str(path),target]
        if out is not None:
            if out.is_symlink() or not out.is_dir() or any(out.iterdir()):
                raise SandboxError('Expected empty private output directory.')
            if self.private_root is not None and not out.resolve().is_relative_to(self.private_root/'jobs'):
                raise SandboxError('Output must be confined to worker job storage.')
            cmd+=['--bind',str(out),'/output']
        # Explicit CUDA device nodes only; no blanket host /dev mount.
        for path in sorted(pathlib.Path('/dev').glob('nvidia*')):
            if path.is_char_device() or (path.name=='nvidia-caps' and path.is_dir()):cmd+=['--dev-bind',str(path),str(path)]
        for key,value in env.items():cmd+=['--setenv',key,value]
        # The root and /dev tmpfs mounts are otherwise writable and unbounded host RAM.
        cmd+=['--size',str(512*1024**2),'--tmpfs','/dev/shm','--remount-ro','/dev','--remount-ro','/']
        return cmd+['--chdir','/worker','--',sys.executable,'-I','/worker/sandbox_child.py',provider,mode]
    @staticmethod
    def namespace_signature():
        return [os.stat('/proc/self/ns/'+n).st_ino for n in ('net','mnt','pid','user')]
    @staticmethod
    def check_live_output(control,out):
        count=total=0
        for folder in (control,out):
            if folder is None:continue
            if folder.is_symlink() or not folder.is_dir():raise SandboxError('Unsafe isolated output directory.')
            for path in folder.iterdir():
                count+=1
                if count>MAX_JOB_FILES:raise SandboxError('Isolated output file quota exceeded.')
                if path.is_symlink() or not path.is_file() or path.stat().st_nlink!=1:
                    raise SandboxError('Isolated output is not a regular private file.')
                total+=path.stat().st_size
                if total>MAX_JOB_BYTES:raise SandboxError('Isolated output byte quota exceeded.')
    def probe(self):
        try:
            result=self.invoke('shap-e','security-test',{'hostNamespaces':self.namespace_signature()},timeout=10)
            if result.get('networkBlocked') is not True or result.get('namespacesIsolated') is not True:raise SandboxError('Network isolation self-test failed.')
            return True,'Linux process and network namespace preflight passed.'
        except (OSError,ValueError,RuntimeError,subprocess.SubprocessError):
            return False,'Linux namespace isolation unavailable; learned inference disabled.'
    def invoke(self,provider,mode,payload,files=None,out=None,cancelled=lambda:False,timeout=None):
        # CPU inference under the operator opt-in is far slower than the CUDA budget.
        timeout=timeout or (3600 if os.environ.get('SCULTA_AI_ALLOW_CPU')=='1' else 900)
        files=files or {}
        with tempfile.TemporaryDirectory(prefix='sculta-sandbox-') as directory:
            control=pathlib.Path(directory)
            request=dict(payload,files={key:f'/inputs/{i}' for i,key in enumerate(files)})
            (control/'request.json').write_text(json.dumps(request,allow_nan=False))
            command=self.command(provider,mode,control,files,out)
            try:
                proc=subprocess.Popen(command,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                                      env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'},start_new_session=True,close_fds=True)
            except OSError as exc:raise SandboxError('Isolated provider launch failed.') from exc
            deadline=time.monotonic()+timeout
            try:
                while proc.poll() is None:
                    if cancelled() or time.monotonic()>=deadline:raise SandboxError('Isolated provider cancelled or timed out.')
                    self.check_live_output(control,out)
                    time.sleep(.05)
                if proc.returncode:raise SandboxError('Isolated provider failed.')
                self.check_live_output(control,out)
                result=control/'result.json'
                # Reject symlinks, hardlinks and oversized metadata before decoding.
                if result.is_symlink() or not result.is_file() or result.stat().st_nlink!=1 or result.stat().st_size>MAX_REPLY:
                    raise SandboxError('Isolated provider returned invalid metadata.')
                reply=json.loads(result.read_text())
                if not isinstance(reply,dict):raise SandboxError('Invalid isolated provider reply.')
                return reply
            finally:
                if proc.poll() is None:
                    try:os.killpg(proc.pid,signal.SIGKILL)
                    except ProcessLookupError:pass
                    proc.wait()
