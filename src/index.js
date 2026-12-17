const crypto = require("node:crypto");
const http = require("node:http");

const MAX_BODY_BYTES = 64 * 1024;
const MAX_MESSAGE_LENGTH = 4000;
const SLACK_REQUEST_TOLERANCE_SECONDS = 60 * 5;

function verifySlackRequest(rawBody, timestamp, signature, signingSecret, now = Date.now()) {
  const timestampSeconds = Number(timestamp);
  if (
    !signingSecret ||
    !Number.isFinite(timestampSeconds) ||
    Math.abs(now / 1000 - timestampSeconds) > SLACK_REQUEST_TOLERANCE_SECONDS ||
    typeof signature !== "string" ||
    !/^v0=[a-f0-9]{64}$/.test(signature)
  ) {
    return false;
  }

  const baseString = `v0:${timestamp}:${rawBody}`;
  const expected = `v0=${crypto.createHmac("sha256", signingSecret).update(baseString).digest("hex")}`;
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

function parseCommand(payload, allowedUserIds) {
  if (payload.command !== "/ascii") {
    return { ok: false, error: "This endpoint only handles the /ascii command." };
  }

  if (!allowedUserIds.has(payload.user_id)) {
    return { ok: false, error: "You are not allowed to send messages as ASCII Bot." };
  }

  const match = (payload.text || "").trim().match(/^send(?:\s+([\s\S]*))?$/i);
  if (!match || !match[1]?.trim()) {
    return { ok: false, error: "Usage: /ascii send <message>" };
  }

  const message = match[1].trim();
  if (message.length > MAX_MESSAGE_LENGTH) {
    return { ok: false, error: `Messages must be ${MAX_MESSAGE_LENGTH} characters or fewer.` };
  }

  if (!payload.channel_id) {
    return { ok: false, error: "Slack did not provide a channel for this command." };
  }

  return { ok: true, channel: payload.channel_id, message };
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let oversized = false;

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        oversized = true;
        request.resume();
        reject(new Error("request body too large"));
        return;
      }
      if (!oversized) chunks.push(chunk);
    });
    request.on("end", () => {
      if (!oversized) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", reject);
  });
}

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function postMessage(fetchImpl, botToken, channel, message) {
  const response = await fetchImpl("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      authorization: `Bearer ${botToken}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      channel,
      text: message,
      unfurl_links: false,
      unfurl_media: false,
    }),
    signal: AbortSignal.timeout(2000),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(`Slack chat.postMessage failed: ${result.error || response.status}`);
  }
}

function createAppServer({
  signingSecret,
  botToken,
  allowedUserIds,
  fetchImpl = fetch,
  logger = console,
}) {
  return http.createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/healthz") {
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end("ok");
      return;
    }

    if (request.method !== "POST" || request.url !== "/slack/commands") {
      response.writeHead(404);
      response.end();
      return;
    }

    if (!request.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) {
      response.writeHead(415);
      response.end();
      return;
    }

    try {
      const rawBody = await readBody(request);
      const timestamp = request.headers["x-slack-request-timestamp"];
      const signature = request.headers["x-slack-signature"];
      if (!verifySlackRequest(rawBody, timestamp, signature, signingSecret)) {
        sendJson(response, 401, { response_type: "ephemeral", text: "Invalid Slack request signature." });
        return;
      }

      const payload = Object.fromEntries(new URLSearchParams(rawBody));
      const command = parseCommand(payload, allowedUserIds);
      if (!command.ok) {
        sendJson(response, 200, { response_type: "ephemeral", text: command.error });
        return;
      }

      try {
        await postMessage(fetchImpl, botToken, command.channel, command.message);
        sendJson(response, 200, { response_type: "ephemeral", text: "Sent as ASCII Bot." });
      } catch (error) {
        logger.error("Could not send Slack message:", error);
        sendJson(response, 200, {
          response_type: "ephemeral",
          text: "I couldn't send that message. Please try again.",
        });
      }
    } catch (error) {
      if (error.message === "request body too large") {
        sendJson(response, 413, { response_type: "ephemeral", text: "Request is too large." });
        return;
      }
      logger.error("Could not process Slack command:", error);
      sendJson(response, 500, { response_type: "ephemeral", text: "Could not process the command." });
    }
  });
}

function start() {
  const required = ["SLACK_SIGNING_SECRET", "SLACK_BOT_TOKEN", "ALLOWED_USER_IDS"];
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }

  const allowedUserIds = new Set(
    process.env.ALLOWED_USER_IDS.split(",").map((id) => id.trim()).filter(Boolean),
  );
  if (allowedUserIds.size === 0) {
    throw new Error("ALLOWED_USER_IDS must contain at least one Slack user ID.");
  }

  const server = createAppServer({
    signingSecret: process.env.SLACK_SIGNING_SECRET,
    botToken: process.env.SLACK_BOT_TOKEN,
    allowedUserIds,
  });
  const port = Number(process.env.PORT || 3000);
  server.listen(port, "0.0.0.0", () => {
    console.log(`ASCII Bot listening on port ${port}`);
  });
}

if (require.main === module) {
  start();
}

module.exports = { createAppServer, parseCommand, verifySlackRequest };
