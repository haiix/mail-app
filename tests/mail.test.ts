import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  choose,
  formatSignature,
  type Row,
  type Identity,
  type Draft,
  type Account,
  type SMTP,
} from "../shared.ts";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
const cwd = process.cwd(),
  tmp = mkdtempSync(join(tmpdir(), "hako-test-"));
process.chdir(tmp);
const store = await import("../server/store.ts");
const cache = await import("../server/cache.ts");
const mail = await import("../server/imap.ts");
const out = await import("../server/send.ts");
after(() => {
  mail.disconnect();
  cache.close();
  process.chdir(cwd);
  rmSync(tmp, { recursive: true, force: true });
});
const a: Account = {
  id: randomUUID(),
  name: "Gmail",
  host: "imap.gmail.com",
  port: 993,
  gmail: true,
  user: "demo@gmail.com",
  disabled: false,
  notify: true,
  folders: {},
  color: "#334455",
  oauth: false,
  clientId: "",
  sentAuto: false,
};
const smtp: SMTP = {
  id: randomUUID(),
  host: "smtp.example.com",
  user: "staff",
  port: 465,
  name: "仕事用",
};
const identity: Identity = {
  id: randomUUID(),
  name: "山田",
  address: "info@example.com",
  account: a.id,
  smtp: smtp.id,
  signature: "",
  default: true,
  replyTo: "",
};
const other = { ...identity, id: randomUUID(), address: "sales@example.com" };
const draft: Draft = {
  identity: identity.id,
  account: a.id,
  to: "a@example.net",
  cc: "team@example.net",
  bcc: "private@example.net",
  subject: "見積書",
  text: "本文です",
  html: false,
  files: [{ name: "添付.txt", type: "text/plain", data: "YWJj" }],
};
test("転送先から送信者を特定し、曖昧または未知の宛先では選択を求める", () => {
  const r = {
    account: a.id,
    to: "demo@gmail.com",
    cc: "",
    original: "<INFO@example.com>",
  } as Row;
  assert.equal(choose([identity, other], r), identity.id);
  assert.equal(choose([identity, other], { ...r, cc: other.address }), "");
  assert.equal(
    choose([identity, other], { ...r, original: "notinfo@example.com" }),
    "",
  );
  assert.equal(choose([identity, other], { ...r, account: "other" }), "");
});
test("送信キューはパスや文字列以外のIDを拒否する", async () => {
  for (const id of ["../vault", "..\\vault", "-".repeat(36), [randomUUID()]]) {
    assert.throws(() => out.dismiss(id as string), store.Problem);
    await assert.rejects(out.retry(id as string), store.Problem);
  }
});
test("HTMLメールのテキスト部分は改行と文字参照を変換し、スクリプトを除外する", async () => {
  const text = '<div title="a > b">A &amp; B<br>本文<script>hidden()</script></div>';
  const { raw } = await out.compose({ ...draft, html: true, text }, identity);
  const parsed = await mail.parse(raw);
  assert.equal(parsed.text.trim().replaceAll("\r\n", "\n"), "A & B\n本文");
});
test("送信元、Bccの秘匿、添付、日本語の往復", async () => {
  const { raw, wire, envelope } = await out.compose(draft, identity);
  assert.equal(envelope.from, identity.address);
  assert.ok(envelope.to.includes(draft.bcc));
  assert.ok(!wire.toString().includes(draft.bcc));
  const m = await mail.parse(raw);
  assert.equal(m.bcc, draft.bcc);
  assert.equal(m.text.trim(), draft.text);
  assert.equal(m.files[0].name, "添付.txt");
  assert.equal(m.files[0].data, "YWJj");
  await assert.rejects(
    out.compose(
      { ...draft, to: "x@example.net\r\nBcc: secret@example.net" },
      identity,
    ),
  );
});
test("署名は既存設定で標準区切りを使い、署名が空なら区切りも付けない", () => {
  assert.equal(formatSignature({ signature: "山田" }), "\n\n-- \n山田");
  assert.equal(formatSignature(), "");
  assert.equal(
    formatSignature({
      signature: "",
      signatureSeparator: "custom",
      customSeparator: "***",
    }),
    "",
  );
});
test("送信者別の署名区切りが送信メールに反映される", async () => {
  for (const [mode, expected] of [
    ["standard", "-- \n"],
    ["none", ""],
    ["custom", "◇ $& ◇\n"],
  ] as const) {
    const sender = {
      ...identity,
      signature: "山田",
      signatureSeparator: mode,
      customSeparator: "◇ $& ◇",
    };
    const text = "本文" + formatSignature(sender);
    const { wire } = await out.compose({ ...draft, text }, sender);
    assert.equal(
      (await mail.parse(wire)).text.replaceAll("\r\n", "\n").trimEnd(),
      "本文\n\n" + expected + "山田",
    );
  }
});
test("設定の暗号化、パスワード変更、SQLite削除からの独立", () => {
  const pass = randomUUID();
  store.login(pass);
  store.configure(
    {
      accounts: [a],
      servers: [smtp],
      identities: [
        identity,
        { ...other, signatureSeparator: "custom", customSeparator: "━━━" },
      ],
    },
    { [a.id]: "fake-imap-password", [smtp.id]: "fake-smtp-password" },
  );
  assert.ok(!readFileSync(store.file, "utf8").includes("fake-imap-password"));
  const replacement = randomUUID();
  store.passwordChange(replacement);
  assert.throws(() => store.login(pass));
  cache.reset();
  store.login(replacement);
  assert.equal(store.secrets[smtp.id], "fake-smtp-password");
  assert.equal(store.settings.identities[0].signatureSeparator, undefined);
  assert.equal(store.settings.identities[1].signatureSeparator, "custom");
  assert.equal(store.settings.identities[1].customSeparator, "━━━");
});
test("Gmailのラベル重複、検索、スレッド切り替え、本文キャッシュ", () => {
  const r = {
    account: a.id,
    path: "INBOX",
    valid: "1",
    uid: 1,
    id: "x",
    thread: "thread",
    subject: "見積",
    sender: "john",
    to: identity.address,
    cc: "",
    original: "",
    star: 1,
    seen: 0,
    files: "x.pdf",
    ts: 123,
  } as Row;
  cache.setFolders(a.id, [
    { account: a.id, path: "INBOX", role: "Inbox" },
    { account: a.id, path: "All", role: "All" },
  ]);
  cache.upsert(r);
  cache.upsert({ ...r, path: "All" });
  cache.upsert({ ...r, uid: 2, id: "y", star: 0 });
  const query = {
    account: "",
    folder: "All",
    page: 0,
    q: "",
    threads: false,
    address: "",
  };
  assert.equal(cache.listing(query).total, 2);
  assert.equal(cache.listing({ ...query, threads: true }).total, 1);
  assert.equal(
    cache.listing({ ...query, q: "subject:見積 is:starred has:attachment" })
      .total,
    1,
  );
  cache.remember("x", Buffer.from("abc"));
  assert.equal(cache.cached("x")?.toString(), "abc");
  cache.reset();
  assert.equal(cache.cached("x"), undefined);
});
test("SMTP成功後のIMAP保存失敗と保存のみ再試行", async (t) => {
  let deliveries = 0,
    appends = 0;
  t.mock.method(nodemailer, "createTransport", () => ({
    sendMail: async () => {
      deliveries++;
      return { rejected: [] };
    },
  }));
  t.mock.method(ImapFlow.prototype, "connect", async () => true);
  t.mock.method(ImapFlow.prototype, "list", async () => [
    { path: "Sent", flags: new Set(), specialUse: "\\Sent" },
  ]);
  t.mock.method(ImapFlow.prototype, "getMailboxLock", async () => ({
    release() {},
  }));
  t.mock.method(ImapFlow.prototype, "search", async () => []);
  t.mock.method(ImapFlow.prototype, "append", async () => {
    appends++;
    return appends > 1 ? { uid: 10 } : false;
  });
  const id = randomUUID();
  assert.match((await out.send(id, draft)).warning!, /保存失敗/);
  assert.equal(out.pending()[0].state, "sent");
  await assert.rejects(out.send(id, draft));
  await out.retry(id);
  await assert.rejects(out.send(id, draft));
  assert.equal(out.pending().length, 0);
  assert.equal(deliveries, 1);
  assert.equal(appends, 2);
});
test("結果不明のSMTP送信を自動再送しない", async (t) => {
  t.mock.method(nodemailer, "createTransport", () => ({
    sendMail: async () => {
      throw new Error("timeout");
    },
  }));
  const id = randomUUID();
  assert.match((await out.send(id, draft)).warning!, /不明/);
  await assert.rejects(out.retry(id));
  await assert.rejects(out.send(id, draft));
  out.dismiss(id);
});
test("下書きにはBCCと添付を含めて保存し、UIDとUIDVALIDITYを保持する", async (t) => {
  t.mock.method(ImapFlow.prototype, "connect", async () => true);
  let content = Buffer.alloc(0) as Buffer;
  t.mock.method(ImapFlow.prototype, "list", async () => [
    { path: "Drafts", flags: new Set(), specialUse: "\\Drafts" },
  ]);
  t.mock.method(
    ImapFlow.prototype,
    "append",
    async (path: string, raw: Buffer, flags: string[]) => {
      assert.equal(path, "Drafts");
      assert.ok(flags.includes("\\Draft"));
      content = raw;
      return { uid: 12, uidValidity: 54n };
    },
  );
  const result = await out.draft(draft);
  assert.deepEqual(result.previous, {
    account: a.id,
    path: "Drafts",
    uid: 12,
    valid: "54",
  });
  const restored = await mail.parse(content);
  assert.equal(restored.bcc, draft.bcc);
  assert.equal(restored.files[0].data, "YWJj");
});
test("APIは未ログイン・異なるOrigin・ログアウト済みのアクセスを拒否する", async (t) => {
  const { server } = await import("../server/index.ts");
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const origin = "http://127.0.0.1:" + addr.port;
  const password = randomUUID();
  store.passwordChange(password);
  const post = (op: string, cookie = "", o = origin) =>
    fetch(origin + "/api/" + op, {
      method: "POST",
      headers: { origin: o, cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
  assert.equal((await post("settings")).status, 401);
  assert.equal((await post("login", "", "http://other.invalid")).status, 403);
  const login = await post("login");
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const res = await post("settings", cookie);
  assert.equal(res.status, 200);
  assert.ok(res.headers.has("x-ratelimit-remaining"));
  const session = await fetch(origin + "/api/session");
  assert.ok(session.headers.has("x-ratelimit-remaining"));
  await session.json();
  for (let i = 0; i < 6; i++)
    assert.equal((await post("password", cookie)).status, 400);
  assert.equal((await post("password", cookie)).status, 429);
  assert.ok(!(await res.text()).includes("fake-smtp-password"));
  assert.equal((await post("logout", cookie)).status, 200);
  assert.equal((await post("settings", cookie)).status, 401);
});
test("IMAP 識別子と転送ヘッダーの同期、UIDVALIDITY変更後の再構築", async (t) => {
  t.mock.method(ImapFlow.prototype, "connect", async () => true);
  if (!store.settings.accounts.length) store.settings.accounts.push(a);
  const c = await mail.client(a);
  let validity = 1n;
  t.mock.method(c, "list", async () => [{ path: "INBOX", flags: new Set() }]);
  t.mock.method(c, "getMailboxLock", async () => {
    Object.assign(c, {
      mailbox: { path: "INBOX", exists: 1, uidValidity: validity },
    });
    return { release() {} };
  });
  t.mock.method(c, "fetchAll", async (range: unknown) => [
    {
      uid: 1,
      flags: new Set(["\\Seen"]),
      emailId: String(validity),
      threadId: "gmail-thread",
      envelope: { subject: "転送", to: [{ address: a.user }] },
      headers: Buffer.from(
        "X-Original-To: " +
          identity.address +
          "\r\nDelivered-To: " +
          a.user +
          "\r\n\r\n",
      ),
    },
  ]);
  await mail.sync(a);
  const row = cache.stored(a.id, "INBOX", 1)!;
  assert.equal(row.thread, "gmail-thread");
  assert.equal(choose([identity, other], row), identity.id);
  validity = 2n;
  await assert.rejects(mail.action(row, "seen"), /再同期/);
  await mail.sync(a);
  assert.equal(cache.stored(a.id, "INBOX", 1)?.valid, "2");
});
