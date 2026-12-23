import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const origin = "https://mail.example";
const worker = readFileSync("public/sw.js", "utf8");

function setup() {
  const listeners: Record<string, (event: unknown) => void> = {};
  const stored = new Map<string, string>();
  const cache = {
    add(path: string) {
      stored.set(path, readFileSync("public" + path, "utf8"));
    },
    match(path: string) {
      return stored.get(path);
    },
  };
  let online = true;
  runInNewContext(worker, {
    URL,
    Response,
    self: {
      location: { origin },
      addEventListener(name: string, fn: (event: unknown) => void) {
        listeners[name] = fn;
      },
    },
    caches: { open: async () => cache },
    fetch: async () => {
      if (!online) throw new TypeError("offline");
      return "online";
    },
  });
  function request(path: string, method = "GET", mode = "navigate") {
    let result: Promise<string> | undefined;
    listeners.fetch({
      request: { url: new URL(path, origin).href, method, mode },
      respondWith(response: Promise<string>) {
        result = response;
      },
    });
    return result;
  }
  return {
    request,
    stored,
    install: () =>
      new Promise<void>((resolve) => {
        listeners.install({ waitUntil: resolve });
      }),
    disconnect: () => {
      online = false;
    },
  };
}

test("接続案内だけを保存し、起動時の接続失敗に限って案内を返す", async () => {
  const sw = setup();
  await sw.install();
  assert.equal(await sw.request("/"), "online");
  sw.disconnect();
  assert.match((await sw.request("/"))!, /href="\/">再接続/);
  assert.deepEqual([...sw.stored.keys()], ["/offline.html"]);
});

test("API、送信、外部サイト、通常のリソース取得には介入しない", async () => {
  const sw = setup();
  await sw.install();
  sw.disconnect();
  for (const path of [
    "/api/session",
    "/api/events",
    "/api/source",
    "/assets/main.js",
    "https://example.org/",
  ])
    assert.equal(sw.request(path), undefined);
  for (const path of [
    "/",
    "/api/send",
    "/api/draft",
    "/api/body",
    "/api/login",
  ])
    assert.equal(sw.request(path, "POST"), undefined);
  assert.equal(sw.request("/", "GET", "cors"), undefined);
  assert.deepEqual([...sw.stored.keys()], ["/offline.html"]);
});
