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

## Tests

```sh
python tests/ai-worker-test.py
node --test tests/ai-jobs.test.mjs
# Actual image-to-mesh provider + JS transport integration (requires numpy/Pillow):
node --test tests/ai-worker-integration.qa.mjs
```

The first test uses a deterministic fixture provider to exercise HTTP auth, invalid requests, project isolation, resumable transfers, checksums, cancellation, idempotency, worker restart and resume, concurrent idempotent requests, malformed/deep JSON, oversized transfers, symlink rejection and per-project limits. The client test verifies endpoint/consent validation, bounded response streaming, reconnect/disconnect cancellation and result hashes. The explicit integration QA uses the actual calibrated visual-hull reconstruction backend, not a model mock. It does not prove learned inference or remote TLS/phone performance.
