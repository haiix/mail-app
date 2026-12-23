import nodemailer from "nodemailer";
import { basename, join } from "node:path";
import { convert } from "html-to-text";
import Composer from "nodemailer/lib/mail-composer/index.js";
import {
  readFileSync,
  readdirSync,
  existsSync,
  unlinkSync,
  mkdirSync,
} from "node:fs";
import type { Draft, Row, SMTP, Identity } from "../shared.ts";
import {
  settings,
  secrets,
  check,
  key,
  seal,
  open,
  save,
  Problem,
} from "./store.ts";
import { account, client, destination, action, events } from "./imap.ts";
export function transport(s: SMTP) {
  return nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.port === 465,
    requireTLS: true,
    auth: { user: s.user, pass: secrets[s.id] },
    connectionTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}
export async function compose(d: Draft, i: Identity | undefined) {
  for (const v of [
    d.to,
    d.cc,
    d.bcc,
    d.subject,
    i?.address,
    i?.name,
    i?.replyTo,
    d.parent,
    d.refs,
  ])
    check(
      !v || (typeof v === "string" && !/[\r\n]/.test(v)),
      "宛先や件名に改行は使えません",
    );
  const node = new Composer({
    from: i ? { address: i.address, name: i.name } : undefined,
    replyTo: i?.replyTo || undefined,
    to: d.to,
    cc: d.cc,
    bcc: d.bcc,
    subject: d.subject,
    inReplyTo: d.parent,
    references: d.refs,
    text: d.html
      ? convert(d.text, {
          wordwrap: false,
          limits: { maxInputLength: d.text.length },
          selectors: [{ selector: "img", format: "skip" }],
        })
      : d.text,
    html: d.html ? d.text : undefined,
    attachments: d.files.map((f) => ({
      filename: f.name,
      content: Buffer.from(f.data, "base64"),
      contentType: f.type || "application/octet-stream",
      cid: f.cid,
    })),
    disableFileAccess: true,
    disableUrlAccess: true,
  }).compile();
  node.keepBcc = true;
  const raw = await node.build();
  const split = raw.indexOf("\r\n\r\n");
  check(split > 0);
  const wire = Buffer.concat([
    Buffer.from(
      raw
        .subarray(0, split)
        .toString("latin1")
        .replace(/^bcc:.*(?:\r\n[ \t].*)*\r\n/im, "")
        .replace(/\r\nbcc:.*(?:\r\n[ \t].*)*$/i, ""),
      "latin1",
    ),
    raw.subarray(split),
  ]);
  return { raw, wire, envelope: node.getEnvelope(), mid: node.messageId() };
}
export async function draft(d: Draft) {
  const i = settings.identities.find((i) => i.id === d.identity);
  const a = account(i?.account || d.account),
    c = await client(a);
  const path = await destination(a, c, "Drafts");
  const { raw, mid } = await compose(d, i);
  const res = await c.append(path, raw, ["\\Draft", "\\Seen"]);
  check(res, "下書き保存失敗");
  let uid = res.uid,
    valid = res.uidValidity;
  if (!uid || !valid) {
    const lock = await c.getMailboxLock(path);
    try {
      const ids = await c.search(
        { header: { "message-id": mid } },
        { uid: true },
      );
      check(
        ids && ids.length && c.mailbox,
        "保存した下書きの識別に失敗しました",
      );
      uid = ids.at(-1)!;
      valid = c.mailbox.uidValidity;
    } finally {
      lock.release();
    }
  }
  const previous = { account: a.id, path, uid, valid: String(valid) };
  const warning = await cleanup(d.previous);
  return { previous, warning };
}
async function cleanup(previous?: Row) {
  if (!previous) return "";
  try {
    const a = account(previous.account);
    check(previous.path === (await destination(a, await client(a), "Drafts")));
    await action(previous, "discard");
    return "";
  } catch {
    return "古い下書きが残っています";
  }
}
type Entry = {
  id: string;
  account: string;
  subject: string;
  raw: string;
  mid: string;
  state: string;
  previous?: Row;
  warning?: string;
};
const dir = "data/outgoing";
function path(id: string) {
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)
  )
    throw new Problem("送信IDが不正です");
  return join(dir, basename(id) + ".json");
}
function put(e: Entry) {
  mkdirSync(dir, { recursive: true });
  save(path(e.id), seal(key, e));
}
function get(id: string): Entry {
  return open(key, readFileSync(path(id), "utf8"));
}
export function pending() {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const { id, subject, state, warning } = get(f.slice(0, -5));
      return { id, subject, state, warning };
    });
}
const active = new Set<string>();
const completed = new Set<string>();
export function dismiss(id: string) {
  check(!active.has(id));
  unlinkSync(path(id));
}
async function archive(e: Entry) {
  const a = account(e.account);
  if (!a.sentAuto) {
    const c = await client(a),
      target = await destination(a, c, "Sent");
    const lock = await c.getMailboxLock(target);
    try {
      const exists = await c.search(
        { header: { "message-id": e.mid } },
        { uid: true },
      );
      if (!exists || !exists.length)
        check(
          await c.append(target, Buffer.from(e.raw, "base64"), ["\\Seen"]),
          "保存失敗",
        );
    } finally {
      lock.release();
    }
  }
  const warning = [e.warning, await cleanup(e.previous)]
    .filter(Boolean)
    .join(" ");
  completed.add(e.id);
  if (completed.size > 10000)
    completed.delete(completed.values().next().value!);
  unlinkSync(path(e.id));
  events.emit("change");
  return { warning };
}
export async function retry(id: string) {
  const e = get(id);
  check(e.state === "sent" && !active.has(id), "送信結果を確認してください");
  active.add(id);
  try {
    return await archive(e);
  } finally {
    active.delete(id);
  }
}
export async function send(id: string, d: Draft) {
  const identity = settings.identities.find((i) => i.id === d.identity);
  check(identity, "送信者を選択してください");
  account(identity.account);
  const s = settings.servers.find((s) => s.id === identity.smtp);
  check(s);
  const { raw, wire, envelope, mid } = await compose(d, identity);
  check(
    envelope.to.length && envelope.to.every((x) => /^[^\s@]+@[^\s@]+$/.test(x)),
    "宛先を確認してください",
  );
  check(
    !completed.has(id) && !active.has(id) && !existsSync(path(id)),
    "同じメールの処理状況を確認してください",
  );
  const entry: Entry = {
    id,
    account: identity.account,
    subject: d.subject,
    raw: raw.toString("base64"),
    mid,
    state: "unknown",
    previous: d.previous,
  };
  put(entry);
  active.add(id);
  try {
    let info;
    try {
      info = await transport(s).sendMail({ envelope, raw: wire });
    } catch (error: any) {
      if (
        error.responseCode ||
        ["EAUTH", "ECONNECTION", "EDNS", "EENVELOPE"].includes(error.code)
      ) {
        unlinkSync(path(id));
        throw new Problem("SMTP送信失敗。宛先・認証情報を確認してください");
      }
      return {
        warning: "送信結果が不明です。再送前にサーバーを確認してください",
      };
    }
    entry.state = "sent";
    if (info.rejected.length)
      entry.warning = "一部宛先への送信失敗 " + info.rejected.join(", ");
    try {
      put(entry);
      return await archive(entry);
    } catch {
      return {
        warning:
          "送信済み・保存失敗。保存のみ再試行してください。" +
          (entry.warning || ""),
      };
    }
  } finally {
    active.delete(id);
  }
}
