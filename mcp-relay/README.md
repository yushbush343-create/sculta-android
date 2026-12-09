# Sculta MCP Relay

A permanent HTTPS MCP endpoint for the Sculta Mobile Android app. The Vercel function keeps a stable Connect Code URL while the Android app maintains a replaceable outbound Localtunnel address.

## Architecture

\`\`\`text
ChatGPT / MCP client
        |
        | https://YOUR-RELAY.vercel.app/api/mcp/CONNECT_CODE
        v
Vercel serverless MCP proxy
        |
        | Upstash Redis mapping (24-hour lease)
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
\`\`\`

The public endpoint stays the same because the 99-character Connect Code is generated once and stored in Android private preferences. The app refreshes its tunnel registration every 30 minutes. A registration expires after 24 hours if the phone stops refreshing.

## Deploy to Vercel

1. Push this repository to GitHub.
2. In Vercel, choose **Add New → Project** and import this repository.
3. Set **Root Directory** to \`mcp-relay\`.
4. Select **Other** as the framework preset and deploy.
5. Create an Upstash Redis database and copy its REST URL and REST token.
6. In Vercel → Project → **Settings → Environment Variables**, add:
   - \`UPSTASH_REDIS_REST_URL\`
   - \`UPSTASH_REDIS_REST_TOKEN\`
7. Redeploy after adding the environment variables.

The Vercel deployment intentionally refuses tunnel registration when persistent storage is missing. Its in-memory fallback is only for local development; it is not reliable on serverless instances.

## Connect the Android app

1. Open Sculta Mobile and scroll to **Sculta MCP connection**.
2. Paste your Vercel project URL, e.g. \`https://sculta-mcp.vercel.app\`.
3. Tap **Start tunnel** and keep the app open.
4. Wait until the status shows **CONNECTED**.
5. Copy the permanent MCP endpoint shown in the panel.

The endpoint has this form:

\`\`\`text
https://YOUR-RELAY.vercel.app/api/mcp/YOUR_CONNECT_CODE
\`\`\`

Treat this URL like a password. Anyone who obtains it can invoke the exposed Sculta tools while your phone tunnel is active.

## Available MCP tools

- \`sculta_status\` — engine readiness and current build revision.
- \`sculta_get_script\` — read the editor script.
- \`sculta_set_script\` — replace the editor script without building.
- \`sculta_build\` — strict Sculta-Pipe evaluation and four-view preview.
- \`sculta_inspect\` — geometry observation and craftsmanship lint.
- \`sculta_render\` — render the current scene to a PNG.
- \`sculta_export\` — export GLB, STEP, 3MF, STL, OBJ, SVG, PNG, or the Sculta script.
- \`sculta_undo\` — undo the last modeling transaction.

Binary results are returned as base64 and capped at 4 MiB per MCP response. Larger exports should be saved locally from the Android app.

## Security and limitations

- The Connect Code and a separate bearer token are generated with Android's secure random source and stored in app-private preferences.
- The local MCP server binds to \`127.0.0.1\`; it is not exposed directly to the LAN.
- The Vercel proxy injects the stored bearer token and accepts only HTTPS Localtunnel hostnames during registration.
- The tunnel is outbound from the phone. Keep Sculta open while connected; this first implementation does not yet run as an Android foreground service.
- Stopping the tunnel unregisters the mapping. The permanent URL remains the same but reports the phone as offline until the next connection.
- ChatGPT custom MCP connector availability depends on the ChatGPT plan and workspace settings. The relay provides a standards-based Streamable HTTP endpoint; it cannot change account entitlements or register itself inside ChatGPT.

## Local tests

From the repository root:

\`\`\`bash
npm run check
\`\`\`

Or from this directory:

\`\`\`bash
npm test
\`\`\`
