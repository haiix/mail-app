import type { Row, Content } from "../shared";
export async function request(op: string, body: unknown = {}) {
  const r = await fetch("/api/" + op, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status === 401) window.dispatchEvent(new Event("expired"));
  if (!r.ok) throw new Error((await r.json()).error || "処理に失敗しました");
  return r;
}
export async function api(op: string, body: unknown = {}) {
  return (await request(op, body)).json();
}
export const uid = () => crypto.randomUUID();
export function download(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
export const read = (row: Row): Promise<Content> => api("body", { row });
export function report(e: unknown) {
  window.dispatchEvent(
    new CustomEvent("notice", {
      detail: String(e instanceof Error ? e.message : e),
    }),
  );
}
export function pref(name: string) {
  return localStorage.getItem(name) === "true";
}
