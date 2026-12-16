import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";

process.env.PORT = "0";
const { server } = await import("./server.mjs");
if (!server.listening) await once(server, "listening");
const url = `http://127.0.0.1:${server.address().port}/api/triage`;
after(() => server.close());

const post = (body) => fetch(url, { method: "POST", body });

test("invalid input returns 400", async (t) => {
  const bodies = ["{bad", "[]", "{}", '{"text":42}', '{"text":"   "}'];
  for (const body of bodies) {
    await t.test(body, async () => {
      const reply = await post(body);
      assert.equal(reply.status, 400);
      assert.deepEqual(await reply.json(), { status: "invalid_input" });
    });
  }
});

test("model failure returns manual_review within the time limit", async (t) => {
  for (const tag of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    await t.test(tag, async () => {
      const started = Date.now();
      const reply = await post(JSON.stringify({ text: `Где мой заказ? ${tag}` }));
      assert.ok(Date.now() - started < 1000);
      assert.equal(reply.status, 200);
      assert.deepEqual(await reply.json(), { status: "manual_review", topic: null, draft: null });
    });
  }
});

test("valid model reply returns only status, topic and draft", async () => {
  const reply = await post(JSON.stringify({ text: "Когда будет доставка?" }));
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), {
    status: "ready",
    topic: "delivery",
    draft: "Спасибо за обращение. Уточним детали заявки.",
  });
});
