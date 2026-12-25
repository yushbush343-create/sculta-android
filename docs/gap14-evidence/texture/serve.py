import pathlib
NODE=pathlib.Path('/path/to/scratch/node/node_modules')
PAGE=b'<!doctype html><script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script><body>ok'
def route(handler):
    """Serve a blank page and three from npm; the Rust engine is not built here, so the app shell is not booted."""
    if handler.path=='/blank.html':
        handler.send_response(200);handler.send_header('Content-Type','text/html');handler.send_header('Content-Length',str(len(PAGE)));handler.end_headers();handler.wfile.write(PAGE);return True
    return False
def translate(path,default):
    if path.startswith('/vendor/three/'):return str(NODE/'three'/path[len('/vendor/three/'):].split('?')[0])
    return default
