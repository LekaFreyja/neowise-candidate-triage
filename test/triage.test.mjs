import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };
const silent = () => {};

async function startServer(options = {}) {
  const server = createApp({ log: silent, ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}/api/triage` };
}

function post(url, body) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

let app;
before(async () => {
  app = await startServer();
});
after(() => app.server.close());

for (const tag of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`model failure ${tag} -> 200 manual_review without a draft`, async () => {
    const reply = await post(app.url, { text: `Где мой заказ? ${tag}` });
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), MANUAL_REVIEW);
  });
}

test("slow model is cut off at ~300 ms, not after its 1.2 s delay", async () => {
  const started = performance.now();
  const reply = await post(app.url, { text: "Доставка задерживается [timeout]" });
  const elapsed = performance.now() - started;
  assert.deepEqual(await reply.json(), MANUAL_REVIEW);
  assert.ok(elapsed < 1000, `took ${Math.round(elapsed)} ms`);
});

test("model that ignores the abort signal still times out", async () => {
  const hanging = await startServer({ classify: () => new Promise(() => {}), timeoutMs: 50 });
  try {
    const reply = await post(hanging.url, { text: "Привет" });
    assert.deepEqual(await reply.json(), MANUAL_REVIEW);
  } finally {
    hanging.server.close();
  }
});

test("valid request -> 200 ready with topic and draft", async () => {
  const reply = await post(app.url, { text: "Когда будет доставка?" });
  assert.equal(reply.status, 200);
  const body = await reply.json();
  assert.equal(body.status, "ready");
  assert.equal(body.topic, "delivery");
  assert.ok(typeof body.draft === "string" && body.draft.trim() !== "");
});

const invalidBodies = {
  "empty string": { text: "" },
  "whitespace only": { text: "   \n" },
  "missing text": {},
  "number text": { text: 42 },
  "null text": { text: null },
  "JSON null": "null",
  "JSON array": "[]",
  "broken JSON": "{\"text\":",
  "empty body": "",
};
for (const [name, body] of Object.entries(invalidBodies)) {
  test(`invalid input (${name}) -> 400 invalid_input`, async () => {
    const reply = await post(app.url, body);
    assert.equal(reply.status, 400);
    assert.deepEqual(await reply.json(), { status: "invalid_input" });
  });
}
