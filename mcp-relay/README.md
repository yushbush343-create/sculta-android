# Sculta MCP Relay

A permanent HTTPS MCP endpoint for Sculta Mobile. Vercel hosts the stable MCP server; the Android app maintains a replaceable outbound Localtunnel connection to its local Sculta engine.

## Architecture

```text
ChatGPT MCP plugin
        |
        | https://YOUR-RELAY.vercel.app/api/mcp
        v
Vercel Streamable HTTP MCP server
        |
        | sculta_connect pairs this MCP session to a device
        | Upstash stores session -> Connect Code and tunnel mappings
        v
Temporary Localtunnel HTTPS/TCP address
        |
        v
Sculta Mobile on Android
        |
        v
Loopback Streamable HTTP MCP server :44755
        |
        v
Sculta WASM engine in the app WebView
```

The MCP URL is fixed and does not contain a device secret. A Connect Code is generated on the phone and available through Copy code in the app. In ChatGPT, call `sculta_connect` once with that code; the relay stores the pairing against the current MCP session for seven days. Call `sculta_disconnect` to remove the pairing.

The Android app also stores a separate private registration token. It proves ownership when the phone updates or deactivates its tunnel mapping; it is never returned to the AI client. The local MCP bearer token is also separate and is injected by Vercel when forwarding requests.

The app refreshes its tunnel registration every 30 minutes. Active tunnel records expire after 24 hours without refresh. Stopping the tunnel marks the device offline but retains its registration ownership for 30 days.

## Deploy to Vercel

1. Push this repository to GitHub.
2. In Vercel, choose **Add New → Project** and import this repository.
3. Set **Root Directory** to `mcp-relay`.
4. Select **Other** as the framework preset and deploy.
5. Create an Upstash Redis database and copy its REST URL and REST token.
6. In Vercel → Project → **Settings → Environment Variables**, add:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
7. Redeploy after adding the environment variables.

The Vercel deployment intentionally refuses registration and session pairing when persistent storage is missing. The in-memory fallback is only for local development; it is not reliable across serverless instances.

## Connect the Android app

1. Open Sculta Mobile and scroll to **Sculta MCP connection**.
2. Paste your Vercel project URL, e.g. `https://sculta-mcp.vercel.app`.
3. Tap **Start tunnel** and keep the app open.
4. Wait until the status shows **CONNECTED**.
5. Copy the **Permanent MCP Endpoint** and the separate **Connect Code**.

The fixed endpoint has this form:

```text
https://YOUR-RELAY.vercel.app/api/mcp
```

In a connected ChatGPT MCP client, add that endpoint once. Then call `sculta_connect` with the Connect Code copied from Sculta Mobile. The Connect Code is a device credential: do not post it publicly or include it in source control. You should only share it with the AI session you intend to pair.

## Available MCP tools

Pairing tools:
- `sculta_connect` — pair the current MCP session to the device using its Connect Code.
- `sculta_disconnect` — remove the current session's device pairing.

The relay advertises 23 phone tools in addition to session pairing. Check `sculta_capabilities` for the installed phone's schemas, current access, pending work and rollback availability. Deploy the matching relay changes to expose new tools in the client. Refresh the client catalogue after deployment.

| Task | Tools |
|---|---|
| Discover the scene | `sculta_capabilities`, `sculta_status`, `sculta_scene`, `sculta_project`, `sculta_inspect` |
| Edit or rebuild a script | `sculta_get_script`, `sculta_set_script`, `sculta_build` |
| Edit a mesh | `sculta_select`, `sculta_transform`, `sculta_sculpt`, `sculta_paint` |
| Edit appearance | `sculta_material_get`, `sculta_material_set`, `sculta_material_preset` |
| Rig and animate | `sculta_rig`, `sculta_pose`, `sculta_keyframe` |
| Inspect output | `sculta_render`, `sculta_export` |
| Recover changes | `sculta_undo`, `sculta_redo`, `sculta_rollback` |

**Phone policy.** No access permits capability discovery only. Read only permits reads and argument previews. It includes project and script downloads. Review each edit requires one local decision for every write, including legacy writes and rollback. The client cannot grant approval. A request expires after 30 seconds. Always allow edits skips that decision until the connection stops, fails or the app closes. Reconnects reset review access but not always allow. After a transport timeout, inspect the current state before retrying.

**Typical edit.** Call `sculta_scene` and use the mesh UUID with `sculta_select`. Pass `previewOnly: true` to an editing tool to review its parameters and target without executing it. Remove that flag to request a phone decision. The phone shows before and after values for transforms. Other previews describe the operation and its parameters. Re-query mesh IDs after a rebuild, rig or rollback.

**Brushes.** Sculpt uses one dab at normalized viewport coordinates with the origin at top left. Mask and erase affect geometry protection. Paint uses one dab at normalized UV canvas coordinates and a radius in pixels. Open Edit texture on the phone, unwrap or use existing UVs and activate a visible base-color layer first. Inspect `paintReady` on the scene result. The Gap 4 surface tools below also support layer and UV operations.

**Recovery.** Before a write, the phone must be able to save a project within 25 MiB. One in-memory project backup covers the last successful edit. Rollback replaces later local edits too. It does not restore the script engine transaction stack. Save a project for durable recovery. Undo and redo use the same history scopes as the toolbar.

**Output.** Use `sculta_export` with `scultaproject` for an editable file, `glb` for interchange or `fbx` for binary skeletal FBX. Script, PNG and supported CAD exports remain available. The phone limits binary results to 4 MiB before base64 encoding. Hosting and client limits may be smaller. Save larger exports locally.

## Credential replacement

Deploy the relay changes together. Old code-only sessions require fresh pairing after upgrade. New sessions bind to a hash of the registration token. The relay reads the current device record for authorization, so budget for extra Redis reads. An ownership change invalidates the pairing. Normal Stop leaves the code reusable.

For an exposed code, use **Replace code and disconnect**. The phone stops polling, rejects queued dispatch from the old connection and replaces all three local credentials. Restart the connection and use Copy code to pair trusted clients again. The relay URL stays the same. An offline phone cannot guarantee immediate deletion of old records. Old pairings can remain stored until expiry but cannot address the new phone code. Operations already executing are not rolled back. Never reuse the retired credentials.

## Security and limitations

- Connect Code, MCP bearer token and registration token are generated using Android's secure random source and stored in app-private preferences.
- The local MCP server binds to `127.0.0.1`; it is not exposed directly to the LAN.
- Vercel injects the stored bearer token and accepts only HTTPS Localtunnel hostnames during registration.
- Tunnel ownership updates require a separate registration token, so the Connect Code alone cannot replace an existing device registration.
- MCP session pairings are stored for seven days. Stopping the tunnel marks the device offline; the Connect Code can be reused after the app reconnects.
- The tunnel runs while Sculta Mobile remains open. This first implementation does not yet run as an Android foreground service.
- ChatGPT's direct custom MCP server connection feature is available on Business and Enterprise/Edu workspaces on ChatGPT web. Personal Free accounts cannot add a custom MCP server through the standard connector UI; see OpenAI's current [custom MCP connection guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).
- Creating or installing a private plugin does not deploy this Vercel relay or provision an Upstash database.

## Local tests

From the repository root:

```bash
npm run check
```

Or from this directory:

```bash
npm test
```

### Gap 4 material workflow

Use the matching Gap 4 app and relay together. Select an editable static mesh in Object mode. Edits require Review on the phone. The read-only preview renders pixels without changing the scene. With a polling connection, allow time for the phone review inside the existing 50 second deadline.

1. Call `sculta_surface_inspect` to discover presets, node parameters and ports. Use `sculta_surface_uv` with `{"mode":"unwrap","size":"256"}` for new paint or `{"mode":"existing"}` for an imported or previously painted mesh.
2. Call `sculta_surface_preview` with `{"preset":"steel","seed":71,"channel":"mesh","angle":40,"turn":35,"size":"256"}`. Inspect the MCP PNG. Try a second light angle. Use `lit` for a sphere or a map name for one graph output. The `committed` option reads the current composited paint channel. Graph previews show prospective graph output without layer blending.
3. To refine the same candidate, set `changes` to a JSON-encoded array. For example, use `[{"add":{"type":"value","id":"dry","params":{"value":0.42}}},{"id":"out","port":"roughnessMap","from":"dry"},{"id":"color","param":"low","value":"#696249"}]`. Use `sculta_surface_apply` with the preset, seed and changes to replace the active layers of all connected channels together. An explicit graph string can replace the preset. Omit both for the stored graph. Never send shader source.
4. Use `sculta_surface_layer` to select a zero-based layer or channel, add or copy layers, group, adjust styles, paint and hide or show mask areas. A dab needs u and v in 0–1 and a radius in pixels. Paint additionally requires an RGB hex color. Use the `style` action with generator, scale, seed, cutoff, invert, blend, opacity and filter settings to adjust a layer nondestructively.
5. Use `sculta_surface_bake` with a source mesh UUID from `sculta_scene` or `self`. Normal and AO write paint channels. Curvature replaces the active roughness layer. Ray-normal, position, height and thickness accept outside/inside reach percentages, padding and repair. Position, height and thickness stay in the Sculta project as data maps. Custom outer cages are configured in the editor.
6. Inspect the committed result and use `sculta_render` for the live viewport. Request `sculta_surface_roblox` with `{"limit":"256"}` for a static ZIP. Decode structuredContent.data from base64. The response has a 3 MiB binary limit. The local ZIP button allows 25 MiB. Use the Sculta project for source layers and graph. Close texture editing via `sculta_surface_uv` with mode `close`.

The browser and in-memory tests use no deployed relay or real pairing. Studio map assignment is manual. Changing tool schemas in this repository does not upgrade a running deployment.
