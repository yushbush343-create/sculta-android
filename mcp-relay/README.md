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

Sculta tools:
- `sculta_status` — engine readiness and current build revision.
- `sculta_get_script` — read the editor script.
- `sculta_set_script` — replace the editor script without building.
- `sculta_build` — strict Sculta-Pipe evaluation and four-view preview.
- `sculta_inspect` — geometry observation and craftsmanship lint.
- `sculta_render` — render the current scene to a PNG.
- `sculta_export` — export GLB, STEP, 3MF, STL, OBJ, SVG, PNG, or the Sculta script.
- `sculta_undo` — undo the latest supported editor action or a script transaction on an unedited scene.
- `sculta_redo` — redo the next available viewport edit. Both tools report the affected scope and revision. Update the relay catalogue and Android app together.

Binary results are returned as base64 and capped at 4 MiB per MCP response. Larger exports should be saved locally from the Android app.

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
