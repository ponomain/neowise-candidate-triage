import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const TOPICS = ["delivery", "pricing", "other"];
const MODEL_TIMEOUT_MS = 300;
const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function readText(body) {
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof data?.text !== "string" || data.text.trim() === "") return null;
  return data.text;
}

// Promise.race keeps the 300 ms limit even if the model ignores the abort signal.
async function askModel(text) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Model timeout"));
    }, MODEL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([classify(text, { signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Only known fields are copied, so the model cannot add or override response fields.
function toTriage(raw) {
  let reply;
  try {
    reply = JSON.parse(raw);
  } catch {
    return null;
  }
  const { topic, draft } = reply ?? {};
  if (!TOPICS.includes(topic) || typeof draft !== "string" || draft.trim() === "") return null;
  return { status: "ready", topic, draft };
}

async function handleTriage(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = readText(Buffer.concat(chunks).toString("utf8"));
  if (text === null) return json(response, 400, { status: "invalid_input" });

  let result = null;
  try {
    result = toTriage(await askModel(text));
  } catch {
    // Timeout or model error: the manager handles the request manually.
  }
  return json(response, 200, result ?? MANUAL_REVIEW);
}

export const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch {
    json(response, 500, { status: "server_error" });
  }
}).listen(Number(process.env.PORT || 3000), "127.0.0.1");
