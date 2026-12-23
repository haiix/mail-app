const time = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit",
  minute: "2-digit",
});
const monthDay = new Intl.DateTimeFormat("ja-JP", {
  month: "short",
  day: "numeric",
});
const fullDate = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function formatListDate(timestamp: number, today = new Date()) {
  if (!Number.isFinite(timestamp)) return "日付不明";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "日付不明";
  if (date.getFullYear() !== today.getFullYear()) return fullDate.format(date);
  if (
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  )
    return time.format(date);
  return monthDay.format(date);
}
