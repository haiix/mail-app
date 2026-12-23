import assert from "node:assert/strict";
import test from "node:test";
import { quoteRanges } from "../src/quotes.ts";

test("引用と入れ子の引用だけをまとめ、途中と末尾の返信を残す", () => {
  assert.deepEqual(
    quoteRanges([
      "返信",
      "> 元の本文",
      "",
      " >> 前の返信",
      "補足",
      "　＞質問",
      "回答",
    ]),
    [
      { start: 1, end: 4 },
      { start: 5, end: 6 },
    ],
  );
});

test("引用の直前にある差出人行を含める", () => {
  for (const line of [
    "On Monday, A wrote:",
    "2026/12/23 10:00:00 山田 info@example.com:",
    "山田さんは書きました：",
  ]) {
    assert.deepEqual(quoteRanges(["本文", line, "", "> 以前の本文", ""]), [
      { start: 1, end: 4 },
    ]);
  }
});

test("引用のない本文、署名、アドレスの山括弧は折りたたまない", () => {
  assert.deepEqual(
    quoteRanges(["A > B", "要点：", "-- ", "山田 <info@example.com>"]),
    [],
  );
  assert.deepEqual(quoteRanges(["> 先頭の引用", "回答"]), [
    { start: 0, end: 1 },
  ]);
});
