import { createRoot } from "react-dom/client";
import { formatListDate } from "./listDate";
import { updateBadge } from "./badge";
import { useConnection } from "./connection";
import { notify } from "./notifications";
import { useState, useEffect, useRef } from "react";
import {
  Menu,
  Search,
  Settings as Cog,
  Inbox,
  Star,
  Send,
  File,
  Archive,
  Trash2,
  AlertOctagon,
  Mail,
  PenLine,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  LogOut,
  Plus,
  Paperclip,
  ArrowLeft,
  MailOpen,
  MailPlus,
  FolderInput,
  Copy,
  Folder,
  Layers,
  SlidersHorizontal,
  X,
  Check,
  MoreHorizontal,
  Sun,
  Moon,
} from "lucide-react";
import {
  labels,
  choose,
  initial,
  type Row,
  type Settings,
  type Folder as Box,
  type Content,
  type Draft,
} from "../shared";
import { api, read, report, uid, pref } from "./api";
import Preferences from "./Settings";
import { Compose, htmlText } from "./Compose";
import { Message } from "./Message";
import "./style.css";
function Brand() {
  return (
    <div className="brand">
      <span>
        <Mail strokeWidth={2.4} />
      </span>
      Hako <em>Mail</em>
    </div>
  );
}
function Start() {
  const { session, problem, reconnect, loggedIn } = useConnection();
  const [drafts, edit] = useState<{ id: string; d: Draft }[]>([]);
  const [settings, setSettings] = useState<Settings>({
    accounts: [],
    servers: [],
    identities: [],
  });
  const [note, msg] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    let t: number;
    const notice = (e: Event) => {
      msg((e as CustomEvent).detail);
      clearTimeout(t);
      t = window.setTimeout(() => msg(""), 6500);
    };
    window.addEventListener("notice", notice);
    return () => {
      clearTimeout(t);
      window.removeEventListener("notice", notice);
    };
  }, []);
  return (
    <>
      {problem && (
        <div className="connection" role="status">
          {problem}
          <button onClick={reconnect}>再接続</button>
        </div>
      )}
      {session &&
        (session.auth ? (
          <App
            session={session}
            connected={!problem}
            reconnect={reconnect}
            s={settings}
            set={setSettings}
            hasDrafts={drafts.length > 0}
            addDraft={(d) => edit((ds) => [...ds, { id: uid(), d }])}
          />
        ) : (
          <div className="login">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const values = Object.fromEntries(
                  new FormData(e.currentTarget),
                );
                if (session.setup && values.password !== values.again)
                  return report("パスワードが一致しません");
                wait(true);
                try {
                  await api("login", values);
                  loggedIn();
                  msg("");
                } catch (err) {
                  report(err);
                } finally {
                  wait(false);
                }
              }}
            >
              <Brand />
              <h1>{session.setup ? "初期設定" : "おかえりなさい"}</h1>
              <p>
                {session.setup
                  ? "メールと接続情報を保護するため、アプリ専用のパスワードを設定してください。"
                  : "パスワードを入力してメールを開きます。"}
              </p>
              <label>
                パスワード
                <input
                  autoFocus
                  name="password"
                  type="password"
                  required
                  minLength={12}
                  placeholder="12文字以上"
                  autoComplete={
                    session.setup ? "new-password" : "current-password"
                  }
                />
              </label>
              {session.setup && (
                <label>
                  パスワードを確認
                  <input
                    required
                    name="again"
                    type="password"
                    autoComplete="new-password"
                  />
                </label>
              )}
              <button className="primary" disabled={busy}>
                {session.setup ? "設定してはじめる" : "ログイン"}
                <ChevronRight />
              </button>
            </form>
          </div>
        ))}
      {drafts.map(({ id, d }, i) => (
        <Compose
          key={id}
          settings={settings}
          locked={!session?.auth}
          connected={!problem}
          index={drafts.length - 1 - i}
          seed={d}
          close={() => {
            edit((ds) => ds.filter((x) => x.id !== id));
            api("refresh").then(reconnect).catch(report);
          }}
        />
      ))}
      {note && (
        <div className="toast" onClick={() => msg("")}>
          {note}
          <X />
        </div>
      )}
    </>
  );
}
type Page = {
  items: Row[][];
  folders: Box[];
  total: number;
  unread: Record<string, number>;
  status: Record<string, string>;
  partial: boolean;
  pending: { id: string; subject: string; state: string; warning: string }[];
};
const empty = { account: "", folder: "Inbox", address: "", q: "", page: 0 };
const icons = {
  Inbox,
  Flagged: Star,
  Sent: Send,
  Drafts: File,
  All: Mail,
  Archive,
  Junk: AlertOctagon,
  Trash: Trash2,
};
function App({
  session,
  connected,
  reconnect,
  s,
  set,
  hasDrafts,
  addDraft,
}: {
  session: { auth: boolean };
  connected: boolean;
  reconnect: () => void;
  s: Settings;
  set: (s: Settings) => void;
  hasDrafts: boolean;
  addDraft: (d: Draft) => void;
}) {
  const [prefs, settings] = useState(false),
    [side, menu] = useState(innerWidth > 800),
    [v, go] = useState(empty),
    [q, input] = useState(""),
    [advanced, filter] = useState(false);
  const [data, load] = useState<Page>({
      items: [],
      folders: [],
      total: 0,
      unread: {},
      status: {},
      partial: false,
      pending: [],
    }),
    [selected, select] = useState<string[]>([]),
    [opened, open] = useState<Row[]>([]),
    [busy, wait] = useState(false);
  const [rev, bump] = useState(0),
    [version, render] = useState(0);
  const previous = useRef<Record<string, number> | null>(null);
  const update = () => bump((n) => n + 1);
  const threads = pref("threads");
  const filterButton = useRef<HTMLButtonElement>(null);
  function cancelFilter() {
    filter(false);
    filterButton.current?.focus();
  }
  useEffect(() => {
    if (!advanced) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing) cancelFilter();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [advanced]);
  useEffect(() => {
    if (!connected) return;
    let active = true;
    api("settings")
      .then((next) => {
        if (active) set(next);
      })
      .catch(report);
    const stream = new EventSource("/api/events");
    stream.onerror = reconnect;
    let timer: number;
    stream.onmessage = () => {
      clearTimeout(timer);
      timer = window.setTimeout(update, 350);
    };
    const change = () => render((n) => n + 1);
    window.addEventListener("pref", change);
    const poll = setInterval(update, 60000);
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(poll);
      stream.close();
      window.removeEventListener("pref", change);
    };
  }, [connected, reconnect, set]);
  useEffect(() => {
    if (!connected) return;
    let active = true;
    wait(true);
    api("list", { ...v, threads })
      .then((p: Page) => {
        if (!active) return;
        load(p);
        if (v.page && p.total <= v.page * 50) go({ ...v, page: v.page - 1 });
        const unread = p.unread[""] ?? 0;
        document.title = (unread ? "(" + unread + ") " : "") + "Hako Mail";
        void updateBadge(unread);
        const before = previous.current;
        previous.current = p.unread;
        for (const a of s.accounts)
          if (
            before &&
            a.notify &&
            (p.unread[a.id] || 0) > (before[a.id] || 0)
          ) {
            if (pref("notify")) void notify(a.id, a.name);
            if (pref("sound")) {
              const ctx = new AudioContext(),
                osc = ctx.createOscillator();
              osc.connect(ctx.destination);
              osc.start();
              osc.stop(ctx.currentTime + 0.12);
              osc.onended = () => ctx.close();
            }
          }
      })
      .catch(report)
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, [v, rev, threads, s, connected, session]);
  function navigate(p: Partial<typeof empty>) {
    const next = { ...empty, ...p };
    go(next);
    input(next.q);
    select([]);
    open([]);
    filter(false);
    if (innerWidth <= 800) menu(false);
  }
  function compose(row?: Row, c?: Content, type = "new") {
    if (!s.identities.length) {
      settings(true);
      report("受信・SMTP・送信者情報を登録してください");
      return;
    }
    const forward = type === "forward",
      resume = type === "draft";
    const identity = row
      ? resume
        ? s.identities.find(
            (i) => row.sender.includes(i.address) && i.account === row.account,
          )?.id || ""
        : choose(s.identities, row)
      : initial(s, v.account);
    const me = s.identities.find((i) => i.id === identity);
    const account =
      me?.account || row?.account || v.account || s.accounts[0].id;
    const d: Draft = {
      account,
      identity,
      to: "",
      cc: "",
      bcc: "",
      subject: "",
      text: "",
      html: pref("html"),
      files: [],
    };
    if (row && c) {
      const text = c.text || htmlText(c.html);
      if (resume)
        Object.assign(d, {
          previous: row,
          to: row.to,
          cc: row.cc,
          bcc: c.bcc,
          subject: row.subject,
          text: c.html || text,
          html: !!c.html,
          files: c.files,
          parent: row.refs.split(" ").at(-1),
          refs: row.refs,
        });
      else {
        d.subject =
          (forward ? "Fwd: " : /^re:/i.test(row.subject) ? "" : "Re: ") +
          row.subject;
        d.text =
          "\n\n" +
          new Date(row.ts).toLocaleString("ja-JP") +
          " " +
          row.sender +
          ":\n" +
          text
            .split("\n")
            .map((l) => "> " + l)
            .join("\n");
        if (forward) d.files = c.files;
        else {
          d.to = row.reply;
          d.parent = row.mid;
          d.refs = [row.refs, row.mid].filter(Boolean).join(" ");
          if (type === "all")
            d.cc = [...new Set((row.to + ", " + row.cc).split(/,\s*/))]
              .filter(
                (x) =>
                  x &&
                  !s.identities.some(
                    (i) => i.address.toLowerCase() === x.toLowerCase(),
                  ) &&
                  !d.to.includes(x),
              )
              .join(", ");
        }
      }
    }
    addDraft(d);
  }
  const targets = opened.length
    ? opened
    : data.items.filter((g) => selected.includes(g[0].id)).flat();
  async function action(action: string, rows = targets, path?: string) {
    if (!rows.length) return;
    if (action === "delete" && !confirm("完全に削除しますか？")) return;
    try {
      await api("action", { action, rows, path });
      if (!["seen", "star", "unstar"].includes(action)) {
        open([]);
        select([]);
      } else
        open((old) =>
          old.map((r) =>
            rows.some((x) => x.id === r.id)
              ? {
                  ...r,
                  ...(action === "seen"
                    ? { seen: 1 }
                    : { star: action === "star" ? 1 : 0 }),
                }
              : r,
          ),
        );
    } catch (e) {
      report(e);
    } finally {
      update();
    }
  }
  function view(g: Row[]) {
    const r = g[0];
    if (
      data.folders.some(
        (f) =>
          f.account === r.account && f.path === r.path && f.role === "Drafts",
      )
    ) {
      read(r)
        .then((c) => compose(r, c, "draft"))
        .catch(report);
      return;
    }
    open(g);
    if (!pref("manual"))
      void action(
        "seen",
        g.filter((m) => !m.seen),
      );
  }
  async function folder(id: string, op: string, path?: string) {
    const name =
      op === "delete"
        ? confirm("フォルダと中のメールを削除しますか？") && path
        : prompt("フォルダ名", path);
    if (name)
      try {
        await api("folder", { id, action: op, name, path });
        navigate({ account: id });
      } catch (e) {
        report(e);
      }
  }
  const title = v.q
    ? "検索結果"
    : v.address || labels[v.folder] || v.folder.slice(5);
  const button = (k: string, id = "") => {
    const Icon = icons[k as keyof typeof icons];
    return (
      <button
        key={k}
        className={
          !v.address && !v.q && v.account === id && v.folder === k ? "on" : ""
        }
        onClick={() => navigate({ folder: k, account: id })}
      >
        <Icon />
        {labels[k]}
        <b>{k === "Inbox" && data.unread[id]}</b>
      </button>
    );
  };
  const ready = s.identities.length > 0;
  return (
    <div
      className={
        "app " + (pref("dark") ? "dark " : "") + (pref("dense") ? "dense" : "")
      }
    >
      <div className="top">
        <button title="メニュー" onClick={() => menu(!side)}>
          <Menu />
        </button>
        <Brand />
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            navigate({ q });
          }}
        >
          <button title="検索">
            <Search />
          </button>
          <input
            placeholder="メールを検索"
            value={q}
            onChange={(e) => input(e.target.value)}
          />
          {q && (
            <button type="button" onClick={() => navigate({})}>
              <X />
            </button>
          )}
          <button
            ref={filterButton}
            aria-expanded={advanced}
            title="詳細検索"
            type="button"
            onClick={() => filter(!advanced)}
          >
            <SlidersHorizontal />
          </button>
        </form>
        <span className="grow" />
        <button
          title="テーマ切替"
          onClick={() => {
            localStorage.setItem("dark", String(!pref("dark")));
            render(version + 1);
          }}
        >
          {pref("dark") ? <Sun /> : <Moon />}
        </button>
        <button title="設定" onClick={() => settings(true)}>
          <Cog />
        </button>
        <button
          title="ログアウト"
          onClick={() => {
            if (
              !hasDrafts ||
              confirm("編集中の内容を閉じてログアウトしますか？")
            )
              api("logout").then(() => location.reload());
          }}
        >
          <LogOut />
        </button>
      </div>
      {advanced && (
        <div
          className="filter-backdrop"
          aria-hidden="true"
          onClick={cancelFilter}
        />
      )}
      {advanced && (
        <form
          className="advanced"
          onSubmit={(e) => {
            e.preventDefault();
            navigate({
              q: [...new FormData(e.currentTarget)]
                .filter((x) => x[1])
                .map(([k, v]) => k + ":" + v)
                .join(" "),
            });
          }}
        >
          <div className="grid">
            {["from", "to", "subject", "filename", "after", "before"].map(
              (k, n) => (
                <label key={k}>
                  {
                    [
                      "差出人",
                      "宛先",
                      "件名",
                      "添付ファイル名",
                      "開始日",
                      "終了日（当日を除く）",
                    ][n]
                  }
                  <input
                    autoFocus={n === 0}
                    name={k}
                    type={n > 3 ? "date" : "text"}
                  />
                </label>
              ),
            )}
          </div>
          <label>
            <input name="is" value="unread" type="checkbox" />
            未読のみ
          </label>
          <div className="line">
            <button type="button" onClick={cancelFilter}>
              キャンセル
            </button>
            <button type="submit" className="primary grow">
              検索
            </button>
          </div>
        </form>
      )}
      <div className="layout">
        {side && (
          <>
            <div className="scrim" onClick={() => menu(false)} />
            <aside>
              <button className="primary write" onClick={() => compose()}>
                <PenLine />
                作成
              </button>
              {Object.keys(labels).map((k) => button(k))}
              {s.identities.length > 0 && <h4>メールアドレス</h4>}
              {s.identities.map((i) => (
                <button
                  key={i.id}
                  className={v.address === i.address ? "on" : ""}
                  onClick={() =>
                    navigate({ account: i.account, address: i.address })
                  }
                >
                  <i
                    style={{
                      background: s.accounts.find((a) => a.id === i.account)
                        ?.color,
                    }}
                  />
                  <span>{i.address}</span>
                  <b>{data.unread[i.id]}</b>
                </button>
              ))}
              <h4>
                アカウント
                <button title="アカウントを追加" onClick={() => settings(true)}>
                  <Plus />
                </button>
              </h4>
              {s.accounts.map((a) => (
                <details key={a.id}>
                  <summary>
                    <i style={{ background: a.color }} />
                    {a.name}
                  </summary>
                  {Object.keys(labels).map((k) => button(k, a.id))}
                  {data.folders
                    .filter((f) => f.account === a.id && !labels[f.role])
                    .map((f) => (
                      <div key={f.path} className="line">
                        <button
                          className={
                            v.folder === "path:" + f.path && v.account === a.id
                              ? "on"
                              : ""
                          }
                          onClick={() =>
                            navigate({
                              account: a.id,
                              folder: "path:" + f.path,
                            })
                          }
                        >
                          <Folder />
                          <span>{f.path}</span>
                        </button>
                        <button
                          title="名前を変更"
                          onClick={() => folder(a.id, "rename", f.path)}
                        >
                          <PenLine />
                        </button>
                        <button
                          title="削除"
                          onClick={() => folder(a.id, "delete", f.path)}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ))}
                  <button onClick={() => folder(a.id, "create")}>
                    <Plus />
                    フォルダ作成
                  </button>
                  <small>{data.status[a.id]}</small>
                </details>
              ))}
              <div className="grow" />
              <small>
                {s.accounts.length
                  ? Object.values(data.status).join(" · ")
                  : "アカウント未設定"}
              </small>
            </aside>
          </>
        )}
        <main>
          <div className="tools line">
            {opened.length ? (
              <button
                title="一覧に戻る"
                onClick={() => {
                  open([]);
                  select([]);
                }}
              >
                <ArrowLeft />
              </button>
            ) : (
              <input
                aria-label="全選択"
                type="checkbox"
                checked={
                  !!data.items.length &&
                  data.items.every((g) => selected.includes(g[0].id))
                }
                onChange={(e) =>
                  select(e.target.checked ? data.items.map((g) => g[0].id) : [])
                }
              />
            )}
            {targets.length ? (
              <>
                {[Archive, AlertOctagon, Trash2, MailOpen, Mail, Star].map(
                  (Icon, n) => (
                    <button
                      key={n}
                      title={
                        [
                          "アーカイブ",
                          "迷惑メール",
                          v.folder === "Trash" ? "完全削除" : "削除",
                          "既読",
                          "未読",
                          "スター",
                        ][n]
                      }
                      onClick={() =>
                        action(
                          [
                            "Archive",
                            "Junk",
                            v.folder === "Trash" ? "delete" : "Trash",
                            "seen",
                            "unseen",
                            "star",
                          ][n],
                        )
                      }
                    >
                      <Icon />
                    </button>
                  ),
                )}
                {targets.every((r) => r.account === targets[0].account) &&
                  [FolderInput, Copy].map((Icon, n) => (
                    <label
                      className="picker"
                      key={n}
                      title={n ? "コピー" : "移動"}
                    >
                      <Icon />
                      <select
                        value=""
                        onChange={(e) =>
                          action(n ? "copy" : "move", targets, e.target.value)
                        }
                      >
                        <option value="" disabled>
                          {n ? "コピー" : "移動"}
                        </option>
                        {data.folders
                          .filter((f) => f.account === targets[0].account)
                          .map((f) => (
                            <option key={f.path}>{f.path}</option>
                          ))}
                      </select>
                    </label>
                  ))}
              </>
            ) : (
              <>
                <button
                  title="更新"
                  onClick={() => api("refresh").then(update).catch(report)}
                >
                  <RefreshCw className={busy ? "spin" : ""} />
                </button>
                <button
                  title="スレッド表示"
                  className={threads ? "on" : ""}
                  onClick={() => {
                    localStorage.setItem("threads", String(!threads));
                    render(version + 1);
                  }}
                >
                  <Layers />
                </button>
              </>
            )}
            <span className="grow" />
            {!opened.length && (
              <>
                <small>
                  {data.total ? v.page * 50 + 1 : 0}–
                  {Math.min(v.page * 50 + 50, data.total)} / {data.total}
                </small>
                <button
                  title="前のページ"
                  disabled={!v.page}
                  onClick={() => navigate({ ...v, page: v.page - 1 })}
                >
                  <ChevronLeft />
                </button>
                <button
                  title="次のページ"
                  disabled={(v.page + 1) * 50 >= data.total}
                  onClick={() => navigate({ ...v, page: v.page + 1 })}
                >
                  <ChevronRight />
                </button>
              </>
            )}
          </div>
          <div className="scroll" key={opened[0]?.id || JSON.stringify(v)}>
            {data.pending.map((p) => (
              <div className="warning" key={p.id}>
                {p.subject} ・{" "}
                {p.state === "sent"
                  ? "送信済み・未保存"
                  : "送信状態を確認してください"}{" "}
                {p.warning}
                {p.state === "sent" && (
                  <button
                    onClick={() =>
                      api("retry", p)
                        .then((r) => {
                          report(r.warning || "保存しました");
                          update();
                        })
                        .catch(report)
                    }
                  >
                    保存のみ再試行
                  </button>
                )}
                <button
                  onClick={() => {
                    if (
                      confirm(
                        "サーバーで送信状況を確認しましたか？ローカルの控えを破棄します。",
                      )
                    )
                      api("dismiss", p).then(update).catch(report);
                  }}
                >
                  控えを破棄
                </button>
              </div>
            ))}
            {opened.length ? (
              <>
                <h2>{opened[0].subject || "（件名なし）"}</h2>
                {opened.map((r) => (
                  <Message
                    key={r.id}
                    r={r}
                    star={() => action(r.star ? "unstar" : "star", [r])}
                    reply={(type, c) => compose(r, c, type)}
                  />
                ))}
              </>
            ) : (
              <>
                <h2>{title}</h2>
                {(data.partial || v.q) && (
                  <small className="hint">
                    同期済みのメールを検索しています。
                    {data.partial && "一部の本文を検索できませんでした。"}
                  </small>
                )}
                {!data.items.length ? (
                  <div className="empty">
                    <div className="art">
                      <MailPlus />
                    </div>
                    <h3>
                      {!ready
                        ? "メールを使い始めましょう"
                        : busy
                          ? "読み込み中…"
                          : "メールはありません"}
                    </h3>
                    {!ready && (
                      <>
                        <p>
                          受信アカウントと送信サーバーを登録して、
                          <br />
                          送信に使うアドレスを設定してください。
                        </p>
                        <button
                          className="primary"
                          onClick={() => settings(true)}
                        >
                          <Plus />
                          アカウントを設定
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  data.items.map((g) => {
                    const r = g[0],
                      checked = selected.includes(r.id);
                    return (
                      <div
                        key={r.id}
                        className={
                          "row " +
                          (g.some((m) => !m.seen) ? "unread " : "") +
                          (checked ? "chosen" : "")
                        }
                        onClick={() => view(g)}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() =>
                            select(
                              checked
                                ? selected.filter((x) => x !== r.id)
                                : [...selected, r.id],
                            )
                          }
                        />
                        <button
                          title="スター"
                          onClick={(e) => {
                            e.stopPropagation();
                            action(r.star ? "unstar" : "star", [r]);
                          }}
                        >
                          <Star className={r.star ? "gold" : ""} />
                        </button>
                        <i
                          style={{
                            background: s.accounts.find(
                              (a) => a.id === r.account,
                            )?.color,
                          }}
                        />
                        <span>
                          {v.folder === "Sent" || v.folder === "Drafts"
                            ? "To: " + r.to
                            : r.sender}
                        </span>
                        <span>
                          {g.length > 1 && "(" + g.length + ") "}
                          {r.subject || "（件名なし）"}
                        </span>
                        {r.files ? <Paperclip /> : <div />}
                        <time>{formatListDate(r.ts)}</time>
                      </div>
                    );
                  })
                )}
              </>
            )}
          </div>
        </main>
      </div>
      <button className="mobile primary" onClick={() => compose()}>
        <PenLine />
        作成
      </button>
      {prefs && (
        <Preferences
          initial={s}
          folders={data.folders}
          close={() => settings(false)}
          saved={set}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Start />);
if ("serviceWorker" in navigator)
  void navigator.serviceWorker.register("/sw.js").catch(() => {
    report("接続案内とモバイル通知を有効にできませんでした");
  });
