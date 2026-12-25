# G14.41 security, license, provenance, malformed input and isolation audit

Base 91473ae. Host: Ubuntu 24.04, kernel 6.18.44, x86_64 VM, bubblewrap 0.9.0, Python 3.13.18, no GPU.
Logs: `docs/gap14-evidence/security/`.

| Check | Command | Result | Severity | Fix commit |
| --- | --- | --- | --- | --- |
| Benign job through real `sandbox.py`/`sandbox_child.py` under bubblewrap (probe provider, not a model) | `python3 tests/gap14-sandbox-live.py -v` (root and non-root) | Pass | - | - |
| From inside: host loopback, external IP, DNS | same | Blocked | - | - |
| From inside: token, other project, home, host tmp read/write; input write; nested user namespace; token in env | same | Blocked | - | - |
| From inside: write to `/`, `/dev`, `/models`, `/inputs` | same | Was writable tmpfs with no size bound (host RAM). Now read-only; `/dev/shm` capped at 512 MiB | High | d1f3b019 |
| Process limit (2000 spawns) | same | Was unlimited. Now 512, but only for a non-root worker; as root NOT ENFORCED | Medium | d1f3b019 |
| Memory (40 GiB allocation), 65 MiB file | same | Fail as expected. Memory cap is 32 GiB address space per process; no aggregate cap | Medium, open | - |
| Cancel and timeout kill a detached grandchild | same | Pass | - | - |
| Deployment audit | `python3 ai-worker/deployment_audit.py` | Pass, `namespacePreflight: true` | - | - |
| Real `server.py` + TLS `proxy.py` on loopback: missing/wrong token, cross-origin, cross-project, traversal, Range, Content-Range, oversize, hash mismatch, malformed JSON/GLB/PNG, idempotency, symlinked output, SIGKILL restart | `python3 tests/gap14-security-deploy.py -v` | Pass | - | - |
| Silent TCP peers against the proxy | same | TLS handshake ran on the accept thread; one silent peer stalled all clients for 5 s each. Fixed | High | 87ca2f85 |
| All connection slots held (12) | same | New clients get 503 or a drop. A patient client can still occupy every slot (20 s idle timeout per slot, unbounded if it trickles bytes) | Low, open | - |
| NPZ junk/object/oversize | code review of `motion_npz.py` | Size, member, header and `allow_pickle=False` checks present. Not exercised here: my ad hoc cases stopped at manifest validation | - | - |
| Existing worker, proxy, sandbox, smoke tests | `tests/ai-worker-test.py`, `ai-proxy-test.py`, `gap14-sandbox.py`, `gap14-deployment-smoke.py` | 17, 2, 9, 3 pass | - | - |
| MCP relay | `node --test tests/mcp-relay.test.mjs tests/mcp-surface-relay.test.mjs`; review of `register.js`, `core.mjs`, upstream fetch | 16 pass. Tunnel host allowlist, `redirect: 'manual'`. Registration token compare is not constant time; `lib/*tools.mjs` not reviewed | Low, open | - |
| Android manifest, network config, WebView | source review, no device | Only the launcher activity exported; cleartext only to 127.0.0.1; no file/content access; non-app requests blocked; CSP `default-src 'self'` | - | - |
| `aiRequest` URL validation, consent vs origin | source review of `AiWorkerPolicy`, `AiWorkerConnection`, `ai-jobs.mjs`, `ai-generate.mjs` | Method/path allowlist, no redirects, reconfigure drops queued requests and resets consent | - | - |
| `npm audit` (root) | `npm audit --json` | 0 vulnerabilities. `mcp-relay` has no lockfile and no dependencies | - | - |
| Secrets in all git objects | `python3 docs/gap14-evidence/security/secret-scan.py` | 7095 blobs, 0 hits (token/key patterns and keystore/.env names only) | - | - |
| Third-party notices | `THIRD_PARTY_NOTICES.md` vs prepare scripts | cloudflared, fflate, Jolt, manifold, meshoptimizer, MakeHuman were missing. Added | Medium | 44df7c5f |
| Model pins vs `gap14-provenance.json` | 40-hex comparison | Shap-E, TripoSR, SDXL match. Kimodo pins absent from the file | Low, open | - |

Not proven: a public or persistent deployment, a non-loopback network, GPU device binds, isolation while a real model runs, anything on a phone.
