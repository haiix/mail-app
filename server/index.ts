import express from "express";
import { rateLimit } from "express-rate-limit";
import { createServer as http } from "node:http";
import { createServer as https } from "node:https";
import { readFileSync, existsSync } from "node:fs";
import ip from "ipaddr.js";
import * as store from "./store.ts";
import * as mail from "./imap.ts";
import * as cache from "./cache.ts";
import * as out from "./send.ts";
import type { Row } from "../shared.ts";
import { check, Problem, token } from "./store.ts";
const config = {
  host: "127.0.0.1",
  port: 3000,
  allowedIPs: [] as string[],
  cert: "",
  key: "",
  ...(existsSync("data/config.json")
    ? JSON.parse(readFileSync("data/config.json", "utf8"))
    : {}),
};
const { host, port, cert, key } = config;
const local = host === "127.0.0.1",
  tls = !!(cert && key);
check(
  ip.IPv4.isValid(host) &&
    Number.isSafeInteger(port) &&
    port > 0 &&
    port <= 65535,
);
check(
  local || (tls && config.allowedIPs.length && store.configured()),
  "先にローカルで初期設定を行い、HTTPS証明書と接続元IPを指定してください",
);
const allowed = config.allowedIPs.map((s: string) =>
  ip.parseCIDR(s.includes("/") ? s : s + "/32"),
);
const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  const peer = ip.process(req.socket.remoteAddress!);
  const name = req.hostname;
  if (
    !local &&
    !allowed.some(
      ([net, bits]: [ip.IPv4, number]) =>
        peer.kind() === "ipv4" && (peer as ip.IPv4).match(net, bits),
    )
  )
    return res.sendStatus(403);
  if (!(
    name === host ||
    (local && name === "localhost") ||
    (host === "0.0.0.0" && name === req.socket.localAddress)
  ))
    return res.sendStatus(403);
  if (
    req.method === "POST" &&
    (req.get("origin") !== (tls ? "https" : "http") + "://" + req.get("host") ||
      !req.is("application/json"))
  )
    return res.sendStatus(403);
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; frame-src 'self' blob:; form-action 'none'",
    "Cache-Control": "no-store",
  });
  next();
});
const sessions = new Map<string, number>();
const sid = (req: express.Request) =>
  req.headers.cookie?.match(/(?:^|; )hako=([a-f0-9]+)/)?.[1] || "";
const authed = (req: express.Request) =>
  (sessions.get(sid(req)) || 0) > Date.now();
app.use(
  "/api",
  rateLimit({
    windowMs: 60000,
    limit: 600,
    message: { error: "1分後にお試しください" },
  }),
);
app.get("/api/session", (req, res) =>
  res.json({ setup: !store.configured(), auth: authed(req), local }),
);
const passwordLimit = () =>
  rateLimit({
    windowMs: 60000,
    limit: 6,
    skipSuccessfulRequests: true,
    message: { error: "1分後にお試しください" },
  });
app.post(
  "/api/login",
  passwordLimit(),
  express.json({ limit: "4kb" }),
  (req, res) => {
    const first = !store.key;
    store.login(req.body.password);
    const id = token();
    sessions.set(id, Date.now() + 86400000);
    res.cookie("hako", id, {
      httpOnly: true,
      secure: tls,
      sameSite: "strict",
      maxAge: 86400000,
    });
    if (first) mail.refresh();
    res.json({});
  },
);
app.use("/api", (req, res, next) => {
  if (!authed(req))
    return res.status(401).json({ error: "再ログインしてください" });
  next();
});
app.get("/api/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", Connection: "keep-alive" });
  res.flushHeaders();
  const change = () => {
    if (!authed(req)) res.end();
    else res.write("data: update\n\n");
  };
  const timer = setInterval(() => res.write(": ping\n\n"), 25000);
  mail.events.on("change", change);
  res.on("close", () => {
    clearInterval(timer);
    mail.events.off("change", change);
  });
});
function oauth(id: string) {
  check(local, "OAuth認証時はループバックで起動してください");
  const a = mail.account(id);
  check(a.oauth && a.host === "imap.gmail.com");
  const state = token();
  return new Promise<string>((resolve, reject) => {
    let redirect_uri = "";
    const listener = http(async (req, res) => {
      const params = new URL(req.url!, "http://localhost").searchParams;
      if (params.get("state") !== state || !params.get("code"))
        return res.writeHead(400).end();
      listener.close();
      try {
        const data = await mail.google(a, {
          code: params.get("code")!,
          redirect_uri,
          grant_type: "authorization_code",
        });
        check(data.refresh_token && store.settings.accounts.includes(a));
        store.secrets[id + "refresh"] = data.refresh_token;
        store.persist();
        mail.disconnect();
        mail.refresh();
        res.end("Authorized. Return to Hako Mail.");
      } catch {
        res.end("Authorization failed. Check settings.");
      }
    });
    listener.on("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const addr = listener.address();
      if (!addr || typeof addr === "string") return reject();
      redirect_uri = "http://127.0.0.1:" + addr.port + "/";
      resolve(
        "https://accounts.google.com/o/oauth2/v2/auth?" +
          new URLSearchParams({
            client_id: a.clientId,
            redirect_uri,
            state,
            response_type: "code",
            access_type: "offline",
            prompt: "consent",
            scope: "https://mail.google.com/",
            login_hint: a.user,
          }),
      );
    });
    setTimeout(() => listener.close(), 300000).unref();
  });
}
app.post(
  "/api/password",
  passwordLimit(),
  express.json({ limit: "4kb" }),
  (req, res) => {
    store.login(req.body.current);
    store.passwordChange(req.body.password);
    sessions.clear();
    res.json({});
  },
);
app.post("/api/:op", express.json({ limit: "40mb" }), async (req, res) => {
  const b = req.body,
    id = b.id;
  const json = (v: unknown = {}) => res.json(v);
  switch (req.params.op) {
    case "logout":
      sessions.delete(sid(req));
      res.clearCookie("hako");
      return json();
    case "settings":
      return json(store.settings);
    case "configure": {
      const old = store.settings;
      store.configure(b.settings, b.changes);
      mail.disconnect();
      for (const a of old.accounts)
        if (
          !store.settings.accounts.some(
            (x) =>
              x.id === a.id &&
              x.host === a.host &&
              x.user === a.user &&
              x.port === a.port,
          )
        )
          cache.reset(a.id);
      mail.refresh();
      mail.events.emit("change");
      return json();
    }
    case "authorize":
      return json({ url: await oauth(id) });
    case "test": {
      const smtp = store.settings.servers.find((x) => x.id === id);
      if (smtp) await out.transport(smtp).verify();
      else await (await mail.client(mail.account(id))).noop();
      return json();
    }
    case "list": {
      const result = await mail.search(b.q || "");
      return json({
        ...cache.listing(b, result.hits),
        partial: result.partial,
        status: mail.status,
        pending: out.pending(),
      });
    }
    case "refresh":
      mail.refresh();
      return json();
    case "reset":
      cache.reset(id);
      mail.refresh();
      return json();
    case "body":
      return json(await mail.parse(await mail.source(b.row)));
    case "source":
      return res
        .type("application/octet-stream")
        .send(await mail.source(b.row));
    case "action": {
      for (const row of b.rows as Row[])
        await mail.action(row, b.action, b.path);
      if (!["seen", "unseen", "star", "unstar"].includes(b.action))
        mail.refresh();
      return json();
    }
    case "folder": {
      const c = await mail.client(mail.account(id));
      if (b.action === "create") await c.mailboxCreate(b.name);
      else if (b.action === "rename") await c.mailboxRename(b.path, b.name);
      else if (b.action === "delete") await c.mailboxDelete(b.path);
      mail.refresh();
      return json();
    }
    case "draft":
      return json(await out.draft(b.draft));
    case "send":
      return json(await out.send(id, b.draft));
    case "retry":
      return json(await out.retry(id));
    case "dismiss":
      out.dismiss(id);
      return json();
    default:
      res.sendStatus(404);
  }
});
app.use(express.static("dist"));
app.use(
  (
    e: any,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res
      .status(400)
      .json({
        error:
          e instanceof Problem
            ? e.message
            : e.type === "entity.too.large"
              ? "添付サイズが大きすぎます"
              : "処理に失敗しました。接続先、認証情報、同期状態をご確認ください",
      });
  },
);
export const server = tls
  ? https({ cert: readFileSync(cert), key: readFileSync(key) }, app)
  : http(app);
if (import.meta.main)
  server.listen(port, host, () =>
    console.log(
      "Hako Mail  " + (tls ? "https" : "http") + "://" + host + ":" + port,
    ),
  );
setInterval(() => {
  for (const [s, t] of sessions) if (t <= Date.now()) sessions.delete(s);
  if (store.key) mail.refresh();
}, 120000).unref();
