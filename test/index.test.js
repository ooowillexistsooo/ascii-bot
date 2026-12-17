const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");

const { createAppServer, parseCommand, verifySlackRequest } = require("../src/index");

const signingSecret = "test-signing-secret";

function signatureFor(body, timestamp) {
  const baseString = `v0:${timestamp}:${body}`;
  const digest = crypto.createHmac("sha256", signingSecret).update(baseString).digest("hex");
  return `v0=${digest}`;
}

test("verifies signed Slack requests and rejects stale or modified requests", () => {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = "command=%2Fascii&text=send+hello";
  const signature = signatureFor(body, timestamp);

  assert.equal(verifySlackRequest(body, timestamp, signature, signingSecret), true);
  assert.equal(verifySlackRequest(`${body}!`, timestamp, signature, signingSecret), false);
  assert.equal(verifySlackRequest(body, String(Number(timestamp) - 301), signature, signingSecret), false);
});

test("only authorized users can send a non-empty message with the command", () => {
  const allowed = new Set(["U123"]);
  const payload = { command: "/ascii", text: "send hello", user_id: "U123", channel_id: "C123" };

  assert.deepEqual(parseCommand(payload, allowed), {
    ok: true,
    channel: "C123",
    message: "hello",
  });
  assert.equal(parseCommand({ ...payload, user_id: "U456" }, allowed).ok, false);
  assert.equal(parseCommand({ ...payload, text: "hello" }, allowed).ok, false);
  assert.equal(parseCommand({ ...payload, text: "send   " }, allowed).ok, false);
});

test("a signed slash command posts to its invoking channel using the bot token", async (t) => {
  const apiCalls = [];
  const server = createAppServer({
    signingSecret,
    botToken: "test-bot-token",
    allowedUserIds: new Set(["U123"]),
    fetchImpl: async (url, options) => {
      apiCalls.push({ url, options });
      return { ok: true, json: async () => ({ ok: true }) };
    },
    logger: { error: assert.fail },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const body = new URLSearchParams({
    command: "/ascii",
    text: "send Hello from the bot",
    user_id: "U123",
    channel_id: "C456",
  }).toString();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/slack/commands`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signatureFor(body, timestamp),
    },
    body,
  });

  assert.equal(response.status, 200);
  assert.match((await response.json()).text, /Sent as ASCII Bot/);
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].url, "https://slack.com/api/chat.postMessage");
  assert.equal(apiCalls[0].options.headers.authorization, "Bearer test-bot-token");
  assert.deepEqual(JSON.parse(apiCalls[0].options.body), {
    channel: "C456",
    text: "Hello from the bot",
    unfurl_links: false,
    unfurl_media: false,
  });
});
