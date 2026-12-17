# ASCII Bot

A minimal Slack bot that lets an authorized user send a message as the **ASCII
Bot** app in the channel where the command is used:

```text
/ascii send Hello from ASCII Bot!
```

Messages are posted by the bot identity, not by a user account. The command
only targets its current channel, and `ALLOWED_USER_IDS` controls who can use it.

## Create and configure the Slack app

1. Deploy this service to a host with a public HTTPS URL.
2. In [Slack API](https://api.slack.com/apps), create an app from
   `manifest.json`. Replace the example command URL with
   `https://YOUR_HOST/slack/commands` in the manifest (or edit the slash command
   URL in the app settings after importing it).
3. Install the app in your workspace and copy its **Bot User OAuth Token**
   (`xoxb-...`) and **Signing Secret** from **Basic Information**.
4. Find your Slack member ID in your profile and set it in `ALLOWED_USER_IDS`.
   Multiple IDs can be comma-separated.
5. Start the service with these environment variables:

   | Variable | Description |
   | --- | --- |
   | `SLACK_SIGNING_SECRET` | App signing secret from **Basic Information** |
   | `SLACK_BOT_TOKEN` | Bot User OAuth Token; the app needs the `chat:write` scope |
   | `ALLOWED_USER_IDS` | Slack member IDs permitted to send as the bot |
   | `PORT` | Optional HTTP port; defaults to `3000` |

```sh
npm start
```

The host must route `POST /slack/commands` to the service. `GET /healthz` is
available for health checks. After changing Slack app scopes, reinstall the app
to the workspace.

## Local development

Requires Node.js 18 or newer. No third-party packages are needed.

```sh
npm test
npm start
```
