import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import worker, { createHandler } from "../src/worker.js";

const signingSecret = "test-signing-secret";
const env = {
  SLACK_SIGNING_SECRET: signingSecret,
  SLACK_BOT_TOKEN: "test-bot-token",
  ALLOWED_USER_IDS: "U123, U789",
};

function signatureFor(body, timestamp) {
  const baseString = `v0:${timestamp}:${body}`;
  const digest = crypto.createHmac("sha256", signingSecret).update(baseString).digest("hex");
  return `v0=${digest}`;
}

function signedCommandRequest(body) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return new Request("https://ascii-bot.example.workers.dev/slack/commands", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signatureFor(body, timestamp),
    },
    body,
  });
}

test("worker health check returns ok without settings", async () => {
  const response = await worker.fetch(new Request("https://ascii-bot.example.workers.dev/healthz"), {});
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok");
});

test("worker reports missing settings instead of crashing", async () => {
  const body = "command=%2Fascii&text=send+hi";
  const response = await worker.fetch(signedCommandRequest(body), {});
  assert.equal(response.status, 500);
  assert.equal((await response.json()).response_type, "ephemeral");
});

test("worker rejects invalid signatures", async () => {
  const response = await worker.fetch(
    new Request("https://ascii-bot.example.workers.dev/slack/commands", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": String(Math.floor(Date.now() / 1000)),
        "x-slack-signature": `v0=${"0".repeat(64)}`,
      },
      body: "command=%2Fascii&text=send+hi",
    }),
    env,
  );
  assert.equal(response.status, 401);
});

test("worker posts a signed slash command to its invoking channel", async () => {
  const apiCalls = [];
  const handler = createHandler({
    signingSecret,
    botToken: "test-bot-token",
    allowedUserIds: new Set(["U123"]),
    fetchImpl: async (url, options) => {
      apiCalls.push({ url, options });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    logger: { error: assert.fail },
  });

  const body = new URLSearchParams({
    command: "/ascii",
    text: "send Hello from Workers",
    user_id: "U123",
    channel_id: "C456",
  }).toString();
  const response = await handler(signedCommandRequest(body));

  assert.equal(response.status, 200);
  assert.match((await response.json()).text, /Sent as ASCII Bot/);
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].url, "https://slack.com/api/chat.postMessage");
  assert.equal(apiCalls[0].options.headers.authorization, "Bearer test-bot-token");
  assert.deepEqual(JSON.parse(apiCalls[0].options.body), {
    channel: "C456",
    text: "Hello from Workers",
    unfurl_links: false,
    unfurl_media: false,
  });
});

test("worker end to end rejects unauthorized users", async () => {
  const response = await worker.fetch(
    signedCommandRequest(
      new URLSearchParams({
        command: "/ascii",
        text: "send hi",
        user_id: "U999",
        channel_id: "C456",
      }).toString(),
    ),
    env,
  );
  assert.equal(response.status, 200);
  assert.match((await response.json()).text, /not allowed/);
});
