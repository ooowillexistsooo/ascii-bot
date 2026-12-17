import core from "./core.js";

const { MAX_BODY_BYTES, verifySlackRequest, parseCommand, parseAllowedUserIds, postMessage } = core;

const REQUIRED_ENV = ["SLACK_SIGNING_SECRET", "SLACK_BOT_TOKEN", "ALLOWED_USER_IDS"];

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export function createHandler({
  signingSecret,
  botToken,
  allowedUserIds,
  fetchImpl = fetch,
  logger = console,
}) {
  return async (request) => {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/healthz") {
      return new Response("ok", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    if (request.method !== "POST" || url.pathname !== "/slack/commands") {
      return new Response(null, { status: 404 });
    }

    if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
      return new Response(null, { status: 415 });
    }

    try {
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
        return json(413, { response_type: "ephemeral", text: "Request is too large." });
      }

      const timestamp = request.headers.get("x-slack-request-timestamp");
      const signature = request.headers.get("x-slack-signature");
      if (!verifySlackRequest(rawBody, timestamp, signature, signingSecret)) {
        return json(401, { response_type: "ephemeral", text: "Invalid Slack request signature." });
      }

      const payload = Object.fromEntries(new URLSearchParams(rawBody));
      const command = parseCommand(payload, allowedUserIds);
      if (!command.ok) {
        return json(200, { response_type: "ephemeral", text: command.error });
      }

      try {
        await postMessage(fetchImpl, botToken, command.channel, command.message);
        return json(200, { response_type: "ephemeral", text: "Sent as ASCII Bot." });
      } catch (error) {
        logger.error("Could not send Slack message:", error);
        return json(200, {
          response_type: "ephemeral",
          text: "I couldn't send that message. Please try again.",
        });
      }
    } catch (error) {
      logger.error("Could not process Slack command:", error);
      return json(500, { response_type: "ephemeral", text: "Could not process the command." });
    }
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/healthz") {
      return new Response("ok", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const missing = REQUIRED_ENV.filter((name) => !env?.[name]);
    if (missing.length) {
      console.error(`Missing required Worker settings: ${missing.join(", ")}`);
      return json(500, { response_type: "ephemeral", text: "ASCII Bot is not configured." });
    }

    let allowedUserIds;
    try {
      allowedUserIds = parseAllowedUserIds(env.ALLOWED_USER_IDS);
    } catch (error) {
      console.error(error.message);
      return json(500, { response_type: "ephemeral", text: "ASCII Bot is not configured." });
    }

    return createHandler({
      signingSecret: env.SLACK_SIGNING_SECRET,
      botToken: env.SLACK_BOT_TOKEN,
      allowedUserIds,
    })(request);
  },
};
