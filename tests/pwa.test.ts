import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { updateBadge } from "../src/badge.ts";

test("未読件数をバッジに表示し、ゼロになったら消す", async () => {
  const calls: (number | string)[] = [];
  const target = {
    async setAppBadge(count?: number) {
      calls.push(count ?? "missing");
    },
    async clearAppBadge() {
      calls.push("clear");
    },
  };
  await updateBadge(7, target);
  await updateBadge(0, target);
  assert.deepEqual(calls, [7, "clear"]);
});

test("バッジ非対応や権限拒否でも処理を中断しない", async () => {
  for (const count of [0, 3]) {
    await updateBadge(count, {});
    await updateBadge(count, {
      async setAppBadge() {
        throw new DOMException("Denied", "NotAllowedError");
      },
      clearAppBadge() {
        throw new Error("Unavailable");
      },
    });
  }
});

test("専用ウィンドウで起動し、各アイコンのPNGサイズが宣言と一致する", () => {
  const html = readFileSync("index.html", "utf8");
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  const manifest = JSON.parse(
    readFileSync("public/manifest.webmanifest", "utf8"),
  );
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  const icons = manifest.icons as {
    src: string;
    sizes: string;
    purpose?: string;
  }[];
  assert.deepEqual(
    icons
      .filter((icon) => !icon.purpose)
      .map((icon) => icon.sizes)
      .sort(),
    ["192x192", "512x512"],
  );
  assert.ok(icons.some((icon) => icon.purpose === "maskable"));
  const apple = html.match(/rel="apple-touch-icon" href="([^"]+)"/);
  assert.ok(apple);
  for (const { src, sizes } of [
    ...icons,
    { src: apple[1], sizes: "180x180" },
  ]) {
    const png = readFileSync("public" + src);
    assert.equal(png.toString("ascii", 1, 4), "PNG");
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes);
  }
});
