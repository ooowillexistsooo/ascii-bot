const crypto = require("node:crypto");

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

function parseAllowedUserIds(value) {
  const allowed = new Set(
    String(value || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
  if (allowed.size === 0) {
    throw new Error("ALLOWED_USER_IDS must contain at least one Slack user ID.");
  }
  return allowed;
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

module.exports = {
  MAX_BODY_BYTES,
  MAX_MESSAGE_LENGTH,
  SLACK_REQUEST_TOLERANCE_SECONDS,
  verifySlackRequest,
  parseCommand,
  parseAllowedUserIds,
  postMessage,
};
