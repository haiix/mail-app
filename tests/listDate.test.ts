import assert from "node:assert/strict";
import test from "node:test";
import { formatListDate } from "../src/listDate.ts";

test("メール一覧では今日の時刻と同じ年の月日を表示する", () => {
  const today = new Date(2026, 11, 23);
  assert.equal(formatListDate(+new Date(2026, 11, 23, 9, 5), today), "09:05");
  assert.equal(formatListDate(+new Date(2026, 0, 2), today), "1月2日");
});

test("年をまたぐと前日でも西暦を表示し、過去の同じ月日を区別する", () => {
  const today = new Date(2026, 0, 1);
  assert.equal(formatListDate(+new Date(2025, 11, 31), today), "2025/12/31");
  assert.equal(formatListDate(+new Date(2025, 0, 1), today), "2025/01/01");
  assert.equal(formatListDate(+new Date(2024, 1, 29), today), "2024/02/29");
});
