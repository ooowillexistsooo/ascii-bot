const http = require("node:http");

const {
  MAX_BODY_BYTES,
  verifySlackRequest,
  parseCommand,
  parseAllowedUserIds,
  postMessage,
} = require("./core");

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

  const server = createAppServer({
    signingSecret: process.env.SLACK_SIGNING_SECRET,
    botToken: process.env.SLACK_BOT_TOKEN,
    allowedUserIds: parseAllowedUserIds(process.env.ALLOWED_USER_IDS),
  });
  const port = Number(process.env.PORT || 3000);
  server.listen(port, "0.0.0.0", () => {
    console.log(`ASCII Bot listening on port ${port}`);
  });
}

if (require.main === module) {
  start();
}

module.exports = {
  createAppServer,
  parseCommand,
  verifySlackRequest,
  parseAllowedUserIds,
  postMessage,
};
