"""Optional private same-origin HTTPS editor + fixed loopback worker proxy.

No dynamic targets, redirects, cookies, credentials in config, or CORS.
Use a dedicated host and trusted certificate. No deployment occurs automatically.
"""
import argparse, http.client, json, mimetypes, pathlib, re, shutil, ssl
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote,urlsplit
from server import LimitedHttpServer, MAX_TRANSFER

ID=r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}'
PROJECT=r'\?project='+ID
JOB=r'/v1/jobs/'+ID
UPLOAD=r'/v1/files/[a-f0-9]{64}'+PROJECT
ROUTES={
 'GET':(r'/v1/health',r'/v1/jobs'+PROJECT,JOB+PROJECT,JOB+r'/files/'+ID+PROJECT),
 'POST':(r'/v1/jobs',JOB+r'/(?:cancel|resume)'+PROJECT),
 'HEAD':(UPLOAD,), 'PUT':(UPLOAD,)
}
REQUEST_HEADERS=('Authorization','Content-Type','Content-Range','Range')
RESPONSE_HEADERS=('Content-Type','Content-Range','Accept-Ranges','X-Received-Bytes','X-Upload-Complete')
CSP="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"

class ProxyHandler(BaseHTTPRequestHandler):
    protocol_version='HTTP/1.0'
    def setup(self):
        super().setup();self.connection.settimeout(20)
    def log_message(self,*args):pass
    def do_GET(self):self.route()
    def do_HEAD(self):self.route()
    def do_POST(self):self.route()
    def do_PUT(self):self.route()
    def response(self,status,length,headers=None):
        self.send_response(status)
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy',CSP)
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Content-Length',str(length))
        for k,v in (headers or {}).items():self.send_header(k,v)
        self.end_headers()
    def error(self,status,message):
        data=json.dumps({'error':{'code':str(status),'message':message}}).encode()
        self.response(status,len(data),{'Content-Type':'application/json'})
        if self.command!='HEAD':self.wfile.write(data)
    def route(self):
        try:
            if len(self.path)>512 or not self.path.startswith('/') or self.path.startswith('//'):
                return self.error(400,'Invalid route.')
            if self.path.startswith('/ai-worker/'):return self.forward(self.path[len('/ai-worker'):])
            # Native Android uses the same trusted origin but direct /v1 routes.
            if self.path.startswith('/v1/'):return self.forward(self.path)
            if self.command not in ('GET','HEAD'):return self.error(404,'Unknown route.')
            if self.headers.get('Authorization'):return self.error(400,'Authorization is only accepted on worker routes.')
            return self.static()
        except (BrokenPipeError,ConnectionResetError,TimeoutError):pass
        except (OSError,http.client.HTTPException):self.error(503,'Worker or asset unavailable.')
        except ValueError:self.error(400,'Invalid request.')
    def forward(self,target):
        if '..' in target or not any(re.fullmatch(pattern,target) for pattern in ROUTES.get(self.command,())):
            return self.error(404,'Unknown worker route.')
        auths=self.headers.get_all('Authorization',[])
        if len(auths)!=1 or not re.fullmatch(r'Bearer [!-~]{32,512}',auths[0]):
            return self.error(401,'Worker authentication required.')
        if self.headers.get('Origin') not in (None,'https://'+self.headers.get('Host','')) or self.headers.get('Sec-Fetch-Site')=='cross-site':
            return self.error(403,'Cross-origin worker requests are blocked.')
        lengths=self.headers.get_all('Content-Length',[])
        if len(lengths)>1 or self.headers.get('Transfer-Encoding'):return self.error(400,'Ambiguous request body.')
        n=int(lengths[0] if lengths else '0')
        if not 0<=n<=MAX_TRANSFER:return self.error(413,'Transfer exceeds 1 MiB.')
        if self.command in ('GET','HEAD') and n:return self.error(400,'Unexpected request body.')
        data=self.rfile.read(n) if n else b''
        if len(data)!=n:return self.error(400,'Incomplete request body.')
        headers={}
        for name in REQUEST_HEADERS:
            values=self.headers.get_all(name,[])
            if len(values)>1:return self.error(400,'Ambiguous request header.')
            if values:
                if len(values[0])>2048:return self.error(400,'Request header too long.')
                headers[name]=values[0]
        # Fixed loopback upstream. Neither forwarded host nor caller input can choose the destination.
        c=http.client.HTTPConnection('127.0.0.1',self.server.worker_port,timeout=15)
        try:
            c.request(self.command,target,body=data,headers=headers)
            r=c.getresponse()
            if 300<=r.status<400:return self.error(502,'Worker redirects are blocked.')
            length=int(r.getheader('Content-Length','0'))
            if length<0 or length>2*MAX_TRANSFER:return self.error(502,'Worker response exceeds proxy limit.')
            body=r.read(2*MAX_TRANSFER+1) if self.command!='HEAD' else b''
            if len(body)>2*MAX_TRANSFER or (self.command!='HEAD' and len(body)!=length):return self.error(502,'Invalid worker response length.')
            # Do not forward cookies, Location, authentication challenges or arbitrary headers.
            self.response(r.status,length,{k:r.getheader(k) for k in RESPONSE_HEADERS if r.getheader(k) is not None})
            if body:self.wfile.write(body)
        finally:c.close()
    def static(self):
        u=urlsplit(self.path);raw=unquote(u.path)
        if u.netloc or u.scheme or u.fragment or '\\' in raw or '\0' in raw:return self.error(404,'Asset not found.')
        parts=raw.strip('/').split('/') if raw!='/' else ['index.html']
        if any(part.startswith('.') or not part for part in parts):return self.error(404,'Asset not found.')
        path=self.server.assets
        for part in parts:
            path=path/part
            if path.is_symlink():return self.error(404,'Asset not found.')
        if not path.is_file():return self.error(404,'Asset not found.')
        kind={'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm'}.get(path.suffix,mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
        self.response(200,path.stat().st_size,{'Content-Type':kind})
        if self.command!='HEAD':
            with path.open('rb') as stream:shutil.copyfileobj(stream,self.wfile)

def make_proxy(assets,worker_port,host,port,cert,key):
    root=pathlib.Path(assets).resolve(strict=True)
    if not (root/'index.html').is_file() or not 1<=int(worker_port)<=65535:raise ValueError('Invalid editor root or worker port.')
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.minimum_version=ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(cert,key)
    class TlsServer(LimitedHttpServer):
        def get_request(self):
            sock,address=super().get_request();sock.settimeout(5)
            # Handshake in the handler thread: a silent peer must not stall accept().
            try:return context.wrap_socket(sock,server_side=True,do_handshake_on_connect=False),address
            except BaseException:sock.close();raise
    server=TlsServer((host,port),ProxyHandler);server.assets=root;server.worker_port=int(worker_port);return server

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--assets',required=True);ap.add_argument('--worker-port',type=int,default=8765)
    ap.add_argument('--host',default='127.0.0.1');ap.add_argument('--port',type=int,default=8443);ap.add_argument('--cert',required=True);ap.add_argument('--key',required=True)
    args=ap.parse_args();server=make_proxy(args.assets,args.worker_port,args.host,args.port,args.cert,args.key)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
