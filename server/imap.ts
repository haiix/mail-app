import { ImapFlow } from "imapflow";
import PostalMime from "postal-mime";
import { EventEmitter } from "node:events";
import { settings, secrets, check, Problem } from "./store.ts";
import * as cache from "./cache.ts";
import type { Account, Row, Folder, Content } from "../shared.ts";
export const events = new EventEmitter();
events.setMaxListeners(0);
export const status: Record<string, string> = {};
export function account(id: string) {
  const a = settings.accounts.find((x) => x.id === id && !x.disabled);
  check(a, "受信アカウントを確認してください");
  return a;
}
export async function google(a: Account, params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: a.clientId,
      client_secret: secrets[a.id],
      ...params,
    }),
    signal: AbortSignal.timeout(15000),
  });
  check(r.ok, "Googleの認証をやり直してください");
  return (await r.json()) as { access_token: string; refresh_token: string };
}
const pool = new Map<string, Promise<ImapFlow>>();
async function connect(a: Account) {
  const auth = a.oauth
    ? {
        accessToken: (
          await google(a, {
            refresh_token: secrets[a.id + "refresh"],
            grant_type: "refresh_token",
          })
        ).access_token,
      }
    : { pass: secrets[a.id] };
  const c = new ImapFlow({
    host: a.host,
    port: a.port,
    secure: a.port !== 143,
    doSTARTTLS: a.port === 143 ? true : undefined,
    auth: { user: a.user, ...auth },
    logger: false,
    connectionTimeout: 15000,
    maxIdleTime: 240000,
  });
  c.on("error", () => c.close());
  c.on("close", () => {
    if (pool.get(a.id) === pending) pool.delete(a.id);
  });
  c.on("exists", () => {
    if (!working.has(a.id) && pool.get(a.id) === pending) void sync(a);
  });
  const pending = pool.get(a.id);
  await c.connect();
  return c;
}
export async function client(a: Account) {
  if (!pool.has(a.id)) {
    const p = Promise.resolve().then(() => connect(a));
    pool.set(a.id, p);
    p.catch(() => {
      if (pool.get(a.id) === p) pool.delete(a.id);
    });
  }
  return pool.get(a.id)!;
}
export function disconnect() {
  working.clear();
  for (const p of pool.values()) p.then((c) => c.close()).catch(() => {});
  pool.clear();
  for (const id in status) delete status[id];
}
function role(a: Account, path: string, special?: string) {
  return (
    Object.keys(a.folders || {}).find((k) => a.folders[k] === path) ||
    (path.toUpperCase() === "INBOX"
      ? "Inbox"
      : special?.replace(/^\\/, "") ||
        (
          {
            sent: "Sent",
            "sent items": "Sent",
            trash: "Trash",
            junk: "Junk",
            spam: "Junk",
            drafts: "Drafts",
            archive: "Archive",
          } as Record<string, string>
        )[path.toLowerCase()] ||
        "")
  );
}
export async function folders(a: Account, c: ImapFlow): Promise<Folder[]> {
  const result = (await c.list())
    .filter((f) => !f.flags.has("\\Noselect"))
    .map((f) => ({
      account: a.id,
      path: f.path,
      role: role(a, f.path, f.specialUse),
    }));
  cache.setFolders(a.id, result);
  return result;
}
export async function destination(a: Account, c: ImapFlow, target: string) {
  const all = await folders(a, c);
  const path = a.folders?.[target] || all.find((f) => f.role === target)?.path;
  check(
    path && all.some((f) => f.path === path),
    target + " の保存先フォルダを設定してください",
  );
  return path;
}
const addr = (list?: { address?: string }[]) =>
  list
    ?.map((x) => x.address)
    .filter(Boolean)
    .join(", ") || "";
function attachments(b: any): string[] {
  if (!b) return [];
  return [
    b.dispositionParameters?.filename ||
      b.parameters?.name ||
      (b.disposition === "attachment" ? "添付" : ""),
    ...(b.childNodes || []).flatMap(attachments),
  ].filter(Boolean);
}
async function syncBox(a: Account, c: ImapFlow, f: Folder) {
  let lock = await c.getMailboxLock(f.path);
  try {
    const box = c.mailbox;
    if (!box) return;
    const valid = String(box.uidValidity),
      known = new Map<number, Row>();
    cache.batch(() => {
      for (const r of cache.rows(a.id, f.path)) {
        if (r.valid !== valid) cache.remove(r);
        else known.set(r.uid, r);
      }
    });
    const missing: number[] = [],
      present = new Set<number>();
    if (box.exists) {
      const flags = await c.fetchAll("1:*", { uid: true, flags: true });
      cache.batch(() => {
        for (const m of flags) {
          present.add(m.uid);
          const old = known.get(m.uid);
          if (!old) {
            missing.push(m.uid);
            continue;
          }
          const seen = Number(m.flags?.has("\\Seen") || false),
            star = Number(m.flags?.has("\\Flagged") || false);
          if (old.seen !== seen || old.star !== star)
            cache.upsert({ ...old, seen, star });
        }
      });
    }
    cache.batch(() => {
      for (const r of known.values()) if (!present.has(r.uid)) cache.remove(r);
    });
    while (missing.length) {
      const part = missing.splice(-100);
      const messages = await c.fetchAll(
        part,
        {
          uid: true,
          flags: true,
          envelope: true,
          threadId: true,
          internalDate: true,
          bodyStructure: true,
          headers: [
            "X-Original-To",
            "X-Forwarded-To",
            "Envelope-To",
            "Delivered-To",
            "References",
          ],
        },
        { uid: true },
      );
      const updates: Row[] = [];
      for (const m of messages) {
        const e = m.envelope;
        if (!e) continue;
        const h = await PostalMime.parse(m.headers || "");
        const refs = h.references || e.inReplyTo || "";
        const row: Row = {
          account: a.id,
          path: f.path,
          uid: m.uid,
          valid,
          id: a.id + "/" + (m.emailId || f.path + "/" + valid + "/" + m.uid),
          mid: e.messageId || "",
          thread: m.threadId || refs.split(/\s+/)[0] || e.messageId || "",
          subject: e.subject || "",
          sender: [e.from?.[0]?.name, addr(e.from)].filter(Boolean).join(" "),
          to: addr(e.to),
          cc: addr(e.cc),
          reply: addr(e.replyTo) || addr(e.from),
          refs,
          ts: new Date(m.internalDate || e.date || Date.now()).getTime(),
          seen: m.flags?.has("\\Seen") ? 1 : 0,
          star: m.flags?.has("\\Flagged") ? 1 : 0,
          files: attachments(m.bodyStructure).join(" "),
          original: h.headers
            .filter((x) =>
              [
                "x-original-to",
                "x-forwarded-to",
                "envelope-to",
                "delivered-to",
              ].includes(x.key),
            )
            .map((x) => x.value)
            .join(", "),
        };
        updates.push(row);
      }
      cache.batch(() => updates.forEach(cache.upsert));
      events.emit("change");
      if (missing.length) {
        lock.release();
        lock = await c.getMailboxLock(f.path);
        check(
          c.mailbox && String(c.mailbox.uidValidity) === valid,
          "再同期が必要です",
        );
      }
    }
  } finally {
    lock.release();
  }
}
const working = new Map<string, symbol>();
export async function sync(a: Account) {
  if (working.has(a.id) || a.disabled) return;
  const run = Symbol();
  working.set(a.id, run);
  status[a.id] = "同期中";
  try {
    const c = await client(a);
    const all = await folders(a, c);
    let failed = 0;
    for (const f of all.sort(
      (x, y) => Number(y.role === "Inbox") - Number(x.role === "Inbox"),
    )) {
      try {
        await syncBox(a, c, f);
      } catch {
        failed++;
        if (!c.usable) throw new Problem("接続が切れました");
      }
    }
    const lock = await c.getMailboxLock("INBOX");
    lock.release();
    if (working.get(a.id) === run)
      status[a.id] = failed
        ? failed + " フォルダの同期に失敗"
        : "同期済み " + new Date().toLocaleTimeString("ja-JP");
  } catch (e) {
    if (working.get(a.id) === run)
      status[a.id] =
        e instanceof Problem ? e.message : "同期失敗・接続設定をご確認ください";
  } finally {
    if (working.get(a.id) === run) working.delete(a.id);
    events.emit("change");
  }
}
export function refresh() {
  for (const a of settings.accounts) void sync(a);
}
export async function search(q: string) {
  const hits = new Map<string, Set<number>>();
  let partial = false;
  for (const term of q.split(/\s+/).filter((t) => t && !t.includes(":"))) {
    for (const f of cache.listFolders()) {
      try {
        const c = await client(account(f.account));
        const lock = await c.getMailboxLock(f.path);
        try {
          hits.set(
            f.account + "/" + f.path + "/" + term,
            new Set((await c.search({ body: term }, { uid: true })) || []),
          );
        } finally {
          lock.release();
        }
      } catch {
        partial = true;
      }
    }
  }
  return { hits, partial };
}
export async function locked<T>(r: Row, fn: (c: ImapFlow) => Promise<T>) {
  const c = await client(account(r.account)),
    lock = await c.getMailboxLock(r.path);
  try {
    check(
      c.mailbox &&
        String(c.mailbox.uidValidity) === r.valid &&
        Number.isSafeInteger(r.uid) &&
        r.uid > 0,
      "フォルダが変更されました。再同期してください",
    );
    return await fn(c);
  } finally {
    lock.release();
  }
}
export async function source(r: Row) {
  const raw = cache.cached(r.id);
  if (raw) return raw;
  return locked(r, async (c) => {
    const m = await c.fetchOne(String(r.uid), { source: true }, { uid: true });
    check(m && m.source, "メールを取得できません");
    cache.remember(r.id, m.source);
    return m.source;
  });
}
export async function parse(raw: Buffer): Promise<Content> {
  const m = await PostalMime.parse(raw, { attachmentEncoding: "base64" });
  return {
    text: m.text || "",
    html: m.html || "",
    files: m.attachments.map((x) => ({
      name: x.filename || "attachment",
      data: String(x.content),
      type: x.mimeType,
      cid: x.contentId?.replace(/[<>]/g, ""),
    })),
    headers: m.headerLines.map((x) => x.line).join("\n"),
    bcc: addr(m.bcc),
  };
}
export async function action(r: Row, op: string, path?: string) {
  await locked(r, async (c) => {
    const id = String(r.uid),
      opts = { uid: true };
    if (["seen", "unseen", "star", "unstar"].includes(op)) {
      const flag = op.endsWith("star") ? "\\Flagged" : "\\Seen";
      check(
        await (op.startsWith("un")
          ? c.messageFlagsRemove(id, [flag], opts)
          : c.messageFlagsAdd(id, [flag], opts)),
        "フラグ更新に失敗しました",
      );
      const saved = cache.stored(r.account, r.path, r.uid);
      if (saved)
        cache.upsert({
          ...saved,
          [op.endsWith("star") ? "star" : "seen"]: op.startsWith("un") ? 0 : 1,
        });
    } else {
      const a = account(r.account);
      if (op === "delete" || op === "discard") {
        check(
          r.path ===
            (await destination(a, c, op === "discard" ? "Drafts" : "Trash")),
          "削除対象のフォルダを確認してください",
        );
        check(await c.messageDelete(id, opts));
      } else if (op === "Archive" && a.gmail) {
        check(
          await c.messageFlagsRemove(id, ["\\Inbox"], {
            ...opts,
            useLabels: true,
          }),
        );
      } else {
        const dest = ["move", "copy"].includes(op)
          ? path
          : await destination(a, c, op);
        check(dest && dest !== r.path, "移動先を確認してください");
        check(
          await (op === "copy"
            ? c.messageCopy(id, dest, opts)
            : c.messageMove(id, dest, opts)),
          "移動またはコピーに失敗しました",
        );
      }
      if (op !== "copy" && !(op === "Archive" && a.gmail && r.path !== "INBOX"))
        cache.remove(r);
    }
  });
  events.emit("change");
}
