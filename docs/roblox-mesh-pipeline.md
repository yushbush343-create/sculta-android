# Sculta → Roblox mesh pipeline

This pipeline keeps modeling on Android and uses the Sculta MCP relay as the secure upload bridge.

## Flow

1. Call `sculta_export` with `format: "glb"` on the phone.
2. Pass the returned base64 `data` to `roblox_upload_glb`, with a display name, description, and Roblox creator user ID.
3. The relay validates the GLB v2 header and uploads it as a Model using Roblox Open Cloud Assets API.
4. Poll the returned `operationPath` with `roblox_check_model_upload` until `done: true` and an `assetId` is returned.
5. In RuStudio, call `import_asset_id` with that numeric asset ID to insert the uploaded model into the open place.

## Vercel configuration

Add this environment variable to the `sculta-mcp-relay` Vercel project:

- `ROBLOX_OPEN_CLOUD_API_KEY`: Roblox Open Cloud API key with Assets write permission for the creator account.

Create the key in the Roblox Creator Dashboard / Open Cloud configuration. Keep the key only in Vercel environment variables; do not put it in the Android app, MCP arguments, source code, or chat.

The caller supplies `creatorUserId` per upload. For group-owned assets, the current helper must be extended to use `groupId` in `creationContext.creator` instead.

## Limits and safety

- The relay tool schema caps the base64 input at 7,000,000 characters to stay within the current 8 MB MCP request limit.
- The helper validates binary glTF magic, version 2, declared file length, and the 20 MB Roblox Assets API file-size limit.
- Only Roblox Open Cloud receives the API key; it is never returned in tool output.
- Uploads create Roblox cloud assets and may enter moderation. The asset is not inserted into RuStudio until the upload operation returns an asset ID and the client calls `import_asset_id`.
- The RuStudio MCP must be online and its import tool available for the final insertion step.
