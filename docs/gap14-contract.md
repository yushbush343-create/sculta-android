# Gap 14 contracts

The phone edits, previews and processes meshes. A worker (`ai-worker/`, Python) runs models. The phone works without a worker.

## Feature modules
`js/ai-{generate,reconstruct,character,motion,texture,inspect,automate}.mjs` export `tools` and `mount(root,host)`.
Import-safe in Node. Heavy logic goes in further `ai-*.mjs` files. `host` is made in `ai-host.mjs`:
`view()`, `notify(text,isError)`, `checkpoint()`, `busy()`, `project()`, `exportFile(name,mime,bytes)`, `context` (MCP context),
`insertMesh(mesh,provenance)` (one undo step), `jobs` (job client, null until configured).
A tool is `{name,description,properties,required,read,run(host,args,granted)}`. Names start `ai_`. Edits call `granted()` right before mutating.
Array and object arguments travel as JSON strings: the access validator accepts scalars only.

`host.jobs` (agent 5): `configure({url,token})`, `health()`, `providers()`, `upload(bytes)->sha256`,
`submit(request)->status`, `status(id)`, `list()`, `cancel(id)`, `resume(id)`, `wait(id,{signal,onStatus})->status`, `download(id,assetName)->Uint8Array` (hash checked).
Requests, statuses, manifests and provenance pass through `ai-contract.mjs`.

## Transport
`NativeBridge.aiRequest(id,method,path,bodyBase64,headersJson)` with callback `window.onAiResponse(id,status,bodyBase64,headersJson)` on Android.
Without a bridge, `fetch('/ai-worker'+path)` same origin, for browser tests and desktop use. The CSP stays `connect-src 'self'`.

## Worker HTTP API, version 1
Every call needs `Authorization: Bearer <token>`. Listens on 127.0.0.1 unless told otherwise.
- `GET /v1/health` → `{version,providers:[{id,operations,license,model,revision,available,reason,hardware}]}`
- `PUT /v1/files/<sha256>` with raw bytes and `Content-Range` for resume; `HEAD` tells the received size. 64 MiB file limit, 1 MiB chunks. Both require `?project=<id>` and hashes are isolated per project.
- `POST /v1/jobs` with a job request → status. Repeating an idempotencyKey in a project returns the same job.
- `GET /v1/jobs?project=`, `GET /v1/jobs/<id>`, `POST /v1/jobs/<id>/cancel`, `POST /v1/jobs/<id>/resume`
- `GET /v1/jobs/<id>/files/<name>` with `Range`.
All job-specific routes (except POST create) require `?project=<id>`. Credentials stay in memory; endpoint consent is tied to the current origin and project.
Errors: `{"error":{"code","message"}}`.

## Worker provider
`ai-worker/providers/<name>.py` exports `PROVIDERS=[...]` of objects with
`id, operations, license, model, revision`, `available()->(bool, reason)` and
`run(op, input, files, seed, out, progress, cancelled)->{"assets":[{"name","kind","mime"}],"metrics":{},"warnings":[],"settings":{}}`.
`files` maps names to `Path`, `out` is a directory, `progress(fraction,message)`, `cancelled()->bool`. Heavy imports stay inside `run`.
Weights: pinned revision, safetensors when published, otherwise `torch.load(weights_only=True)`. Never `trust_remote_code`.
