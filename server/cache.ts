import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import type { Row, Folder, Settings } from "../shared.ts";
import { settings, key, seal, open } from "./store.ts";
import { choose } from "../shared.ts";
mkdirSync("cache", { recursive: true });
const db = new DatabaseSync("cache/mail.sqlite");
db.exec(
  "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS rows(account TEXT,path TEXT,uid INTEGER,json TEXT, PRIMARY KEY(account,path,uid)); CREATE TABLE IF NOT EXISTS bodies(id TEXT PRIMARY KEY,raw TEXT,used INTEGER); CREATE TABLE IF NOT EXISTS folders(account TEXT PRIMARY KEY,json TEXT)",
);
let sorted: Row[] | undefined;
export function reset(account?: string) {
  sorted = undefined;
  if (account) {
    for (const table of ["rows", "folders"])
      db.prepare("DELETE FROM " + table + " WHERE account=?").run(account);
    db.prepare("DELETE FROM bodies WHERE id LIKE ?").run(account + "/%");
  } else db.exec("DELETE FROM rows; DELETE FROM folders; DELETE FROM bodies");
  db.exec("VACUUM");
}
export function setFolders(id: string, folders: Folder[]) {
  db.prepare("INSERT OR REPLACE INTO folders VALUES(?,?)").run(
    id,
    JSON.stringify(folders),
  );
}
export function listFolders(): Folder[] {
  return db
    .prepare("SELECT json FROM folders")
    .all()
    .flatMap((f) => JSON.parse(String(f.json)));
}
export function batch(fn: () => void) {
  db.exec("BEGIN");
  try {
    fn();
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
const put = db.prepare("INSERT OR REPLACE INTO rows VALUES (?,?,?,?)");
export function upsert(row: Row) {
  sorted = undefined;
  put.run(row.account, row.path, row.uid, JSON.stringify(row));
}
const del = db.prepare("DELETE FROM rows WHERE account=? AND path=? AND uid=?");
export function remove(row: Row) {
  sorted = undefined;
  del.run(row.account, row.path, row.uid);
}
export function stored(
  account: string,
  path: string,
  uid: number,
): Row | undefined {
  const r = db
    .prepare("SELECT json FROM rows WHERE account=? AND path=? AND uid=?")
    .get(account, path, uid);
  return r ? JSON.parse(String(r.json)) : undefined;
}
export function rows(account?: string, path?: string): Row[] {
  const result = account
    ? db
        .prepare("SELECT json FROM rows WHERE account=? AND path=?")
        .all(account, path!)
    : db.prepare("SELECT json FROM rows").all();
  return result.map((r) => JSON.parse(String(r.json)));
}
export function cached(id: string): Buffer | undefined {
  const r = db
    .prepare("UPDATE bodies SET used=? WHERE id=? RETURNING raw")
    .get(Date.now(), id);
  if (r) return Buffer.from(open(key, String(r.raw)), "base64");
}
export function remember(id: string, raw: Buffer) {
  db.prepare("INSERT OR REPLACE INTO bodies VALUES(?,?,?)").run(
    id,
    seal(key, raw.toString("base64")),
    Date.now(),
  );
  db.exec(
    "DELETE FROM bodies WHERE id IN (SELECT id FROM (SELECT id,sum(length(raw)) OVER(ORDER BY used DESC) total FROM bodies) WHERE total>1073741824)",
  );
}
export type Query = {
  account: string;
  folder: string;
  address: string;
  q: string;
  page: number;
  threads: boolean;
};
export function matches(
  r: Row,
  term: string,
  role: string,
  s: Settings,
  body = "",
) {
  const [op, ...args] = term.toLowerCase().split(":"),
    arg = args.join(":");
  const has = (v: string) => v.toLowerCase().includes(arg);
  switch (op) {
    case "from":
      return has(r.sender);
    case "to":
      return has(r.to + " " + r.cc + " " + r.original);
    case "subject":
      return has(r.subject);
    case "filename":
      return has(r.files);
    case "is":
      return arg === "unread"
        ? !r.seen
        : arg === "starred"
          ? !!r.star
          : !!r.seen;
    case "has":
      return !!r.files;
    case "in":
      return role.toLowerCase() === arg || r.path.toLowerCase() === arg;
    case "account":
      return has(s.accounts.find((a) => a.id === r.account)?.name || "");
    case "after":
      return r.ts >= Date.parse(arg.replaceAll("-", "/"));
    case "before":
      return r.ts < Date.parse(arg.replaceAll("-", "/"));
    default:
      return [r.subject, r.sender, r.to, r.cc, r.original, r.files, body]
        .join(" ")
        .toLowerCase()
        .includes(term.toLowerCase());
  }
}
export function listing(query: Query, bodyMatches?: Map<string, Set<number>>) {
  const folders = listFolders(),
    unread: Record<string, number> = {},
    found: Row[] = [],
    seen = new Set<string>();
  const roles = new Map(folders.map((f) => [f.account + "/" + f.path, f.role]));
  const terms = query.q.trim().split(/\s+/).filter(Boolean);
  sorted ??= rows().sort((a, b) => b.ts - a.ts);
  for (const r of sorted) {
    if (!settings.accounts.some((a) => !a.disabled && a.id === r.account))
      continue;
    const box = r.account + "/" + r.path,
      role = roles.get(box);
    if (role === undefined) continue;
    if (!r.seen && role === "Inbox") {
      for (const id of [
        "",
        r.account,
        ...settings.identities.filter((i) => choose([i], r)).map((i) => i.id),
      ])
        unread[id] = (unread[id] || 0) + 1;
    }
    if (query.account && r.account !== query.account) continue;
    if (
      query.address &&
      !settings.identities.some(
        (i) => i.address === query.address && choose([i], r),
      )
    )
      continue;
    if (!terms.length) {
      if (
        query.folder === "Flagged"
          ? !r.star
          : query.folder === "All"
            ? ["Trash", "Junk"].includes(role)
            : query.folder !== role && query.folder !== "path:" + r.path
      )
        continue;
    } else {
      if (
        !terms.some((t) => t.startsWith("in:")) &&
        ["Trash", "Junk"].includes(role)
      )
        continue;
      if (
        !terms.every(
          (t) =>
            matches(r, t, role, settings) ||
            (!t.includes(":") && bodyMatches?.get(box + "/" + t)?.has(r.uid)),
        )
      )
        continue;
    }
    if (!seen.has(r.id)) {
      seen.add(r.id);
      found.push(r);
    }
  }
  const groups = new Map<string, Row[]>();
  for (const row of found) {
    const id =
      query.threads && row.thread ? row.account + "/" + row.thread : row.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(row);
  }
  const page = Math.max(0, Number(query.page) || 0);
  return {
    unread,
    folders,
    total: groups.size,
    items: Array.from(groups.values()).slice(page * 50, page * 50 + 50),
  };
}
export function close() {
  db.close();
}
