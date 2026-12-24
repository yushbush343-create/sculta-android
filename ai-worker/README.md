# Sculta Gap 14 worker

The worker runs separately from the Android editor and accepts version 1 job requests. Its core uses Python 3.10+ standard library only. Available providers depend on separately reviewed dependencies and locally installed model weights; consult each provider's license and install documentation. There is no automatic model download.

## Start and connect

Choose a private data directory outside the repository and supply a randomly generated token through the environment (at least 32 characters).

```sh
export SCULTA_AI_TOKEN="$(python -c 'import secrets;print(secrets.token_urlsafe(32))')"
python ai-worker/server.py --root /path/to/private/sculta-worker-data
```

The service defaults to 127.0.0.1:8765. For a phone on another host, route it through a trusted HTTPS reverse proxy that preserves worker paths, authorization, content-range and range headers. Do not expose raw plaintext worker HTTP over a LAN or the internet. The browser test/development server can proxy same-origin `/ai-worker/v1/...`; strip the `/ai-worker` prefix before forwarding, preserve headers, and never forward to arbitrary destinations.

In Sculta, open **AI studio → Worker & automation**, enter the configured trusted endpoint and token, and connect. The browser accepts only `/ai-worker`. Native Android accepts HTTPS origins or HTTP 127.0.0.1 for local debugging. The URL may be remembered locally; the token is held in memory only and must be entered again after restart. Explicit processing consent applies to the exact configured connection/current project. The job itself requires consent as well.

## Contracts and isolation

- JSON requests, manifests, structured errors and SHA-256-addressed uploads. Uploads and downloads use bounded 1 MiB transfer chunks; verify downloaded bytes against the signed-in worker's manifest SHA-256.
- All requests require bearer authorization, including health. One worker token is the authority for **one owner**, not a multitenant authentication system. Within that owner, project identifiers namespace listings, job status, job controls, upload hashes and download assets. A token holder can choose its own project identifier: deploy a separate instance/root/token per independent user.
- Idempotency keys are scoped to project; the same request returns the original job, conflicting payloads return HTTP 409. Each worker uses one active provider at a time and persists requests/progress/manifests through atomic replacement.
- Restart marks incomplete jobs interrupted. Resume restarts the same request and seed from durable input, **not a neural inference checkpoint**. Cancellation is cooperative; a provider may only observe it after a long compute step. Closing the editor/polling does not cancel remote jobs. Reconnect and refresh jobs in the same project.
- File limit 64 MiB, output total 128 MiB/job, storage budget 1 GiB, max 256 retained jobs. Per project: 256 MiB storage, 128 input files (including partial uploads), 32 jobs. 128 project namespaces and 12 simultaneous HTTP handlers; raw upload and download ranges at most 1 MiB. Duplicate pending resume requests coalesce. Worker process is trusted local code; providers run with the worker's permissions. Run it under a dedicated unprivileged account, with OS/container memory, CPU/GPU and disk quotas, and trusted installed providers only. Back up the private root; no automatic deletion or public cloud service is supplied.
- No tokens or requests are written to HTTP logs. Input and output files and request metadata are stored in the private worker directory; control its permissions and retention.

## Provider discovery and readiness

An unavailable or malformed optional provider does not stop the worker or its other reviewed providers. The authenticated health endpoint reports a sanitized unavailable module list, actual host architecture/logical CPU/Python version, and **declared** provider hardware requirements (not a measured memory budget). `available` means only that the local adapter's preflight succeeded; `preflightOnly` and `inferenceVerified: false` make it explicit that no health check is an inference/quality benchmark. Optional learned providers refuse submission when local files or required consent/dependencies are absent; exact pinned files are hash-verified before loading. Probe stdout/stderr is suppressed and unexpected import/probe exceptions are reduced to generic reasons, so tokens and machine-specific dependency paths are not exposed by health or startup diagnostics. This is a trusted-plugin boundary, not a sandbox for arbitrary Python provider modules.

## Tests

```sh
python tests/ai-worker-test.py
node --test tests/ai-jobs.test.mjs
# Actual image-to-mesh provider + JS transport integration (requires numpy/Pillow):
node --test tests/ai-worker-integration.qa.mjs
```

The first test uses a deterministic fixture provider to exercise HTTP auth, invalid requests, project isolation, resumable transfers, checksums, cancellation, idempotency, worker restart and resume, concurrent idempotent requests, malformed/deep JSON, oversized transfers, symlink rejection and per-project limits. The client test verifies endpoint/consent validation, bounded response streaming, reconnect/disconnect cancellation and result hashes. The explicit integration QA uses the actual calibrated visual-hull reconstruction backend, not a model mock. It does not prove learned inference or remote TLS/phone performance.

## Optional private same-origin HTTPS endpoint

The repository includes a small fixed-target TLS reverse proxy (stdlib Python) for a private workstation, not a public multi-tenant web service. The proxy serves the already prepared Sculta editor asset directory and forwards only documented worker routes to a **fixed loopback port**. The browser uses `/ai-worker/v1/...`; Android connects to the trusted HTTPS origin and uses `/v1/...`. The proxy forwards only Authorization, Content-Type, Content-Range and Range headers and returns only bounded worker data/range headers. It rejects unknown routes, traversal, redirects, cross-origin uploads, requests over 1 MiB and non-worker authorization. It does not forward cookies or caller-supplied upstream hosts. No CORS relaxation is needed. Static responses use the restrictive editor CSP.

Obtain a certificate and private key for your actual private endpoint hostname using your trusted certificate authority. For a local development test only, a temporary certificate may be generated and explicitly trusted by the test client (never disable certificate verification). Do not commit certificates, private keys or token files. Bind the proxy to loopback by default or explicitly bind a private/VPN interface protected by a firewall. Never bind the underlying worker to a public interface.

After preparing the editor's engine/vendor assets with the normal repository build process, start the worker and proxy as two separate unprivileged services:

```sh
# Terminal/service 1 — token supplied from your private environment/secret store
python ai-worker/server.py --root /private/sculta-worker-data --host 127.0.0.1 --port 8765
# Terminal/service 2 — only the chosen HTTPS endpoint is reachable
python ai-worker/proxy.py --assets app/src/main/assets --worker-port 8765 \
  --host 127.0.0.1 --port 8443 --cert /private/tls/fullchain.pem --key /private/tls/privkey.pem
```

Browse `https://<trusted-host>:8443/` or configure that HTTPS origin in the Android Worker & automation panel; manually enter the worker token. Reopen the same project and reconnect after app or proxy restart. Only the worker data root needs durable storage and backup; its jobs retain their original project ID and idempotency keys across reconnect. Disconnect stops client polling and invalidates pending callbacks (not a remote job cancellation, nor a way to retract already transmitted bytes). The worker remains available for explicit Cancel/Resume actions on reconnect. Do not claim Android runs model jobs in the background.

For persistent service operation, configure your existing OS service manager to run both commands with the same fixed worker port, persist the private data root, read the worker token from an access-controlled environment file or secret store, and restart services on failure. Restrict outbound networking and enforce OS CPU/memory/disk budgets for provider inference. Rotate the token by stopping the worker, replacing its private environment secret, restarting it and reconnecting authorized clients. Do not put secrets in editor configuration, command history, URLs or service arguments. An operator must actually deploy/maintain the endpoint; no public hosting is supplied.

Reproducible local regression: `python tests/ai-proxy-test.py` starts a real ephemeral HTTPS listener (temporary cert verified by the test client), fixed loopback worker, and fixture provider. Tests exercise authenticated health, denied cross-origin/traversal and arbitrary destinations, partial upload/Range download, project isolation, hash verification and reconnect through a newly created proxy. It tests transport and persistence, not model inference or device TLS compatibility.
