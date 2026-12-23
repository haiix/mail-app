import { useState } from "react";
import { X, Plus, Trash2, ChevronUp, ChevronDown } from "lucide-react";
import {
  labels,
  type Settings,
  type Account,
  type SMTP,
  type Identity,
  type Folder,
} from "../shared";
import { api, uid, report, pref } from "./api";
const tabs = [
  "受信アカウント",
  "SMTPサーバー",
  "送信者情報",
  "表示・通知",
  "セキュリティ",
];
export default function Preferences({
  initial,
  folders,
  close,
  saved,
}: {
  initial: Settings;
  folders: Folder[];
  close: () => void;
  saved: (s: Settings) => void;
}) {
  const [s, set] = useState(() => structuredClone(initial)),
    [tab, select] = useState(0),
    [changes, change] = useState<Record<string, string>>({}),
    [busy, wait] = useState(false);
  const lists = [s.accounts, s.servers, s.identities];
  const update = () => set({ ...s });
  function add() {
    const base = { id: uid(), name: "" };
    if (tab === 0)
      s.accounts.push({
        ...base,
        host: "imap.gmail.com",
        port: 993,
        user: "",
        gmail: true,
        oauth: false,
        clientId: "",
        disabled: false,
        notify: true,
        color: "#3675e5",
        folders: {},
        sentAuto: false,
      });
    if (tab === 1) s.servers.push({ ...base, host: "", port: 587, user: "" });
    if (tab === 2)
      s.identities.push({
        ...base,
        address: "",
        account: s.accounts[0]?.id || "",
        smtp: s.servers[0]?.id || "",
        signature: "",
        replyTo: "",
        default: !s.identities.length,
      });
    update();
  }
  async function save(op?: string, id?: string) {
    const invalid = s.identities.find(
      (i) => i.signatureSeparator === "custom" && !i.customSeparator?.length,
    );
    if (invalid) {
      select(2);
      report(
        (invalid.address || "送信者情報") +
          " の署名の区切り文字を入力してください",
      );
      return;
    }
    wait(true);
    try {
      await api("configure", { settings: s, changes });
      change({});
      saved(structuredClone(s));
      if (op === "authorize") {
        const r = await api(op, { id });
        window.open(r.url, "_blank", "noopener");
        report("Googleの認証画面を開きました。ポップアップを許可してください");
      } else if (op) {
        await api(op, { id });
        report(op === "test" ? "接続できました" : "キャッシュを削除しました");
      } else report("設定を保存しました");
    } catch (e) {
      report(e);
    } finally {
      wait(false);
    }
  }
  function field<T extends Account | SMTP | Identity>(
    item: T,
    k: keyof T,
    label: string,
    type = "text",
  ) {
    return (
      <label>
        {label}
        <input
          type={type}
          value={String(item[k])}
          onChange={(e) => {
            Object.assign(item, {
              [k]: type === "number" ? Number(e.target.value) : e.target.value,
            });
            update();
          }}
        />
      </label>
    );
  }
  return (
    <div className="shade">
      <section className="modal">
        <header>
          <h2>設定</h2>
          <button onClick={close} title="閉じる">
            <X />
          </button>
        </header>
        <nav>
          {tabs.map((t, n) => (
            <button
              key={t}
              className={tab === n ? "on" : ""}
              onClick={() => select(n)}
            >
              {t}
            </button>
          ))}
        </nav>
        <div className="scroll">
          {tab < 3 && (
            <>
              <p>
                {
                  [
                    "Gmailで転送メールを受け取ります。OAuthの場合はデスクトップ用クライアントを使用します。",
                    "独自ドメインの送信サーバーを登録します。465 は TLS、その他は STARTTLS です。",
                    "受信アカウントと送信サーバーを、返信に使うアドレスに関連付けます。",
                  ][tab]
                }
              </p>
              {(lists[tab] as (Account | SMTP | Identity)[]).map((x, n) => (
                <article key={x.id}>
                  <div className="line">
                    <b>{x.name || tabs[tab] + " " + (n + 1)}</b>
                    <span className="grow" />
                    {[-1, 1].map((d) => (
                      <button
                        key={d}
                        title="並び替え"
                        disabled={!lists[tab][n + d]}
                        onClick={() => {
                          const l = lists[tab];
                          [l[n], l[n + d]] = [l[n + d], l[n]];
                          update();
                        }}
                      >
                        {d < 0 ? <ChevronUp /> : <ChevronDown />}
                      </button>
                    ))}
                    <button
                      title="登録解除"
                      onClick={() => {
                        if (confirm("この登録を解除しますか？")) {
                          lists[tab].splice(n, 1);
                          update();
                        }
                      }}
                    >
                      <Trash2 />
                    </button>
                  </div>
                  <div className="grid">
                    {field(x, "name", "表示名")}
                    {"address" in x ? (
                      <>
                        {field(x, "address", "メールアドレス", "email")}
                        <label>
                          受信・下書き・送信済み
                          <select
                            value={x.account}
                            onChange={(e) => {
                              x.account = e.target.value;
                              update();
                            }}
                          >
                            <option value="">選択</option>
                            {s.accounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          SMTPサーバー
                          <select
                            value={x.smtp}
                            onChange={(e) => {
                              x.smtp = e.target.value;
                              update();
                            }}
                          >
                            <option value="">選択</option>
                            {s.servers.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        {field(x, "replyTo", "返信先（任意）")}
                        <label>
                          <input
                            type="checkbox"
                            checked={x.default}
                            onChange={(e) => {
                              s.identities.forEach((i) => (i.default = false));
                              x.default = e.target.checked;
                              update();
                            }}
                          />
                          デフォルトで使用
                        </label>
                        <label>
                          署名の区切り文字
                          <select
                            value={x.signatureSeparator ?? "standard"}
                            onChange={(e) => {
                              x.signatureSeparator = e.target
                                .value as Identity["signatureSeparator"];
                              update();
                            }}
                          >
                            <option value="standard">
                              標準（-- ＋ 半角スペース）
                            </option>
                            <option value="none">なし</option>
                            <option value="custom">任意の文字列</option>
                          </select>
                        </label>
                        {x.signatureSeparator === "custom" && (
                          <label>
                            区切り文字
                            <input
                              value={x.customSeparator ?? ""}
                              placeholder="例：──────────"
                              onChange={(e) => {
                                x.customSeparator = e.target.value;
                                update();
                              }}
                            />
                          </label>
                        )}
                        <label className="wide">
                          署名
                          <textarea
                            value={x.signature}
                            onChange={(e) => {
                              x.signature = e.target.value;
                              update();
                            }}
                          />
                        </label>
                      </>
                    ) : (
                      <>
                        {"gmail" in x && (
                          <label>
                            サービス
                            <select
                              value={x.gmail ? "gmail" : "other"}
                              onChange={(e) => {
                                x.gmail = e.target.value === "gmail";
                                x.host = x.gmail ? "imap.gmail.com" : "";
                                x.oauth = false;
                                update();
                              }}
                            >
                              <option value="gmail">Gmail</option>
                              <option value="other">その他のIMAP</option>
                            </select>
                          </label>
                        )}
                        {field(x, "host", "ホスト名")}
                        {field(x, "port", "ポート番号", "number")}
                        {field(x, "user", "メールアドレス / ユーザー名")}
                        {"gmail" in x && x.gmail && (
                          <>
                            <label>
                              認証方式
                              <select
                                value={x.oauth ? "oauth" : "password"}
                                onChange={(e) => {
                                  x.oauth = e.target.value === "oauth";
                                  update();
                                }}
                              >
                                <option value="password">
                                  アプリパスワード
                                </option>
                                <option value="oauth">OAuth 2.0</option>
                              </select>
                            </label>
                            {x.oauth &&
                              field(x, "clientId", "Google クライアントID")}
                          </>
                        )}
                        <label>
                          {"oauth" in x && x.oauth
                            ? "クライアントシークレット"
                            : "パスワード"}
                          <input
                            type="password"
                            autoComplete="new-password"
                            placeholder="保存後は変更時のみ入力"
                            value={changes[x.id] || ""}
                            onChange={(e) =>
                              change({ ...changes, [x.id]: e.target.value })
                            }
                          />
                        </label>
                        {"gmail" in x && (
                          <>
                            {field(x, "color", "識別色", "color")}
                            {(["notify", "disabled", "sentAuto"] as const).map(
                              (k, j) => (
                                <label key={k}>
                                  <input
                                    type="checkbox"
                                    checked={x[k]}
                                    onChange={(e) => {
                                      x[k] = e.target.checked;
                                      update();
                                    }}
                                  />
                                  {
                                    [
                                      "新着を通知",
                                      "受信を無効にする",
                                      "SMTP側で送信済みを自動保存",
                                    ][j]
                                  }
                                </label>
                              ),
                            )}
                            <details className="wide">
                              <summary>特殊フォルダを指定</summary>
                              <div className="grid">
                                {[
                                  "Sent",
                                  "Drafts",
                                  "Junk",
                                  "Trash",
                                  "Archive",
                                ].map((k) => (
                                  <label key={k}>
                                    {labels[k]}
                                    <select
                                      value={x.folders[k] || ""}
                                      onChange={(e) => {
                                        x.folders[k] = e.target.value;
                                        update();
                                      }}
                                    >
                                      <option value="">自動検出</option>
                                      {folders
                                        .filter((f) => f.account === x.id)
                                        .map((f) => (
                                          <option key={f.path}>{f.path}</option>
                                        ))}
                                    </select>
                                  </label>
                                ))}
                              </div>
                            </details>
                          </>
                        )}
                      </>
                    )}
                  </div>
                  {"host" in x && (
                    <div className="line wrap">
                      <button
                        disabled={busy}
                        onClick={() => save("test", x.id)}
                      >
                        保存して接続テスト
                      </button>
                      {"gmail" in x && (
                        <>
                          {x.oauth && (
                            <button
                              disabled={busy}
                              onClick={() => save("authorize", x.id)}
                            >
                              保存してGoogleで認証
                            </button>
                          )}
                          <button
                            disabled={busy}
                            onClick={() => save("reset", x.id)}
                          >
                            保存して再同期
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </article>
              ))}
              <button className="sub" onClick={add}>
                <Plus />
                {tabs[tab]}を追加
              </button>
            </>
          )}
          {tab === 3 && (
            <>
              {Object.entries({
                dark: "ダークテーマ",
                threads: "スレッド表示",
                dense: "コンパクト表示",
                images:
                  "外部画像を常に読み込む（送信者に閲覧が伝わる場合があります）",
                notify: "新着通知",
                sound: "通知音",
                manual: "開いたメールを自動で既読にしない",
                html: "HTML形式で作成",
                confirm: "送信前に確認する",
              }).map(([k, v]) => (
                <p key={k}>
                  <label>
                    <input
                      type="checkbox"
                      defaultChecked={pref(k)}
                      onChange={(e) => {
                        localStorage.setItem(k, String(e.target.checked));
                        if (
                          k === "notify" &&
                          e.target.checked &&
                          "Notification" in window
                        )
                          void Notification.requestPermission().catch(report);
                        window.dispatchEvent(new Event("pref"));
                      }}
                    />
                    {v}
                  </label>
                </p>
              ))}
              <button
                className="sub"
                onClick={() =>
                  api("reset")
                    .then(() => report("再同期を開始しました"))
                    .catch(report)
                }
              >
                全キャッシュを削除して再同期
              </button>
            </>
          )}
          {tab === 4 && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api(
                    "password",
                    Object.fromEntries(new FormData(e.currentTarget)),
                  );
                  location.reload();
                } catch (err) {
                  report(err);
                }
              }}
            >
              <label>
                現在のパスワード
                <input name="current" type="password" required />
              </label>
              <label>
                新しいパスワード
                <input
                  name="password"
                  type="password"
                  required
                  minLength={12}
                />
              </label>
              <button className="sub">変更して全端末からログアウト</button>
            </form>
          )}
        </div>
        <footer>
          <button onClick={close}>閉じる</button>
          {tab < 3 && (
            <button className="primary" disabled={busy} onClick={() => save()}>
              設定を保存
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
