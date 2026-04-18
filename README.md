# gchat-channel

Claude Code channel server that bridges Google Chat DMs to a running Claude Code session on philtoday.kr.

## Architecture

    Google Chat DM
      -> Apache -> Flask bot.py (philtoday.kr)
      -> POST http://localhost:6000/event
      -> gchat-channel (this MCP server, stdio)
      -> Claude Code (spawned with --channels)
      -> reply tool -> Google Chat REST API (Service Account)

## Install (philtoday.kr)

    sudo mkdir -p /opt/gchat-channel && sudo chown team-pm:team-pm /opt/gchat-channel
    # copy package.json, tsconfig.json, index.ts into /opt/gchat-channel
    cd /opt/gchat-channel
    bun install

Requires:
- Bun 1.3.12+
- Claude Code 2.1.80+
- Service account JSON at `/home/team-pm/.loge/.google-creds.json`
  with `chat.bot` scope enabled for the workspace.

## Run

    claude --dangerously-load-development-channels --channels ./index.ts

The channel server:
- listens on `127.0.0.1:6000` for `POST /event`
- emits `notifications/claude/channel` with parsed DM payload
- exposes a `reply` tool that posts to `https://chat.googleapis.com/v1/{space}/messages`
- caches the last DM's `space.name` as the default reply target

## Flask bot.py — add this DM branch

In `webhook()` of `/opt/philtoday-bot/bot.py`, before the existing `handle_event()` call:

```python
# DM events: hand off to the MCP channel server; it replies asynchronously.
if event.get('chat', {}).get('messagePayload', {}).get('space', {}).get('type') == 'DM':
    import requests
    requests.post('http://localhost:6000/event', json=event)
    return '', 200
```

Restart: `sudo systemctl restart philtoday-bot`

## Verification checkpoints before deploying

Claude Code channels is research preview. Three points to verify against v2.1.80 runtime:

1. `@modelcontextprotocol/sdk` allows arbitrary capability key (`claude/channel`).
   If rejected, move to `experimentalCapabilities` or cast `as any`.
2. `server.notification({ method, params })` signature.
   Some SDK versions use `sendNotification`.
3. `--channels ./index.ts` argument format.
   Might need a `channel.json` manifest instead of a direct path.

## Notes

- No auth on the HTTP listener; it is bound to 127.0.0.1 only. Do not expose.
- Stateful: `activeSpaceName` is process-memory only. If the channel restarts,
  the first user message re-establishes it.
