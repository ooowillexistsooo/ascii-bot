# ascii bot

Slack app that posts messages as ASCII Bot through the `/ascii send <message>` slash command.

## Slack app setup

Create the app from `manifest.json` (api.slack.com/apps → Create New App → From a manifest), then:

1. Point the `/ascii` slash command URL at `<your-deployed-url>/slack/commands`.
2. Install the app and grab the signing secret (Basic Information) and bot token (OAuth & Permissions).
3. Invite the bot to any channel you want it to post in; `chat:write` only reaches channels it is in.

Both runtimes need the same settings:

| Variable | What it is |
| --- | --- |
| `SLACK_SIGNING_SECRET` | Signing secret from Basic Information |
| `SLACK_BOT_TOKEN` | `xoxb-` bot token from OAuth & Permissions |
| `ALLOWED_USER_IDS` | Comma-separated Slack user IDs allowed to use the command |

## Cloudflare Workers

```sh
npm install -D wrangler
npx wrangler login
npx wrangler secret put SLACK_SIGNING_SECRET
npx wrangler secret put SLACK_BOT_TOKEN
# ALLOWED_USER_IDS is fine as a plain var in wrangler.toml, or set it as a secret too
npx wrangler secret put ALLOWED_USER_IDS
npx wrangler deploy
```

For local testing, put the same variables in `.dev.vars` (gitignored by Wrangler) and run `npx wrangler dev`.

Check it with `curl https://ascii-bot.<your-subdomain>.workers.dev/healthz`, then use `/ascii send hello` in Slack.

## Plain Node

Requires Node 18+.

```sh
npm start
```

The server listens on `PORT` (default 3000) and exposes `GET /healthz` and `POST /slack/commands`. Put it behind any HTTPS host (Render, Railway, Fly.io, a VPS with a reverse proxy) and set the three variables above.

## Tests

```sh
npm test
```
