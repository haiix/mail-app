import { useState, useEffect, useRef } from "react";
import {
  X,
  Maximize2,
  Minus,
  Paperclip,
  Trash2,
  Bold,
  Italic,
  Underline,
  Send,
} from "lucide-react";
import DOMPurify from "dompurify";
import { api, report, pref, uid } from "./api";
import {
  formatSignature,
  type Draft,
  type Settings,
  type FileData,
} from "../shared";
function escape(s: string) {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML.replaceAll("\n", "<br>");
}
export function htmlText(s: string) {
  return (
    new DOMParser().parseFromString(
      DOMPurify.sanitize(s.replace(/<br\s*\/?>/gi, "\n"), { ALLOWED_TAGS: [] }),
      "text/html",
    ).body.textContent || ""
  );
}
const safe = (s: string) =>
  DOMPurify.sanitize(s, {
    ALLOWED_TAGS: [
      "br",
      "div",
      "p",
      "b",
      "i",
      "em",
      "strong",
      "u",
      "blockquote",
      "ul",
      "li",
      "ol",
      "span",
      "img",
    ],
    ALLOWED_ATTR: ["src", "alt"],
    ALLOWED_URI_REGEXP: /^data:image\/(jpeg|png|gif|webp);base64,/i,
  });
export function Compose({
  settings,
  seed,
  close,
  index,
  locked,
  connected,
}: {
  settings: Settings;
  seed: Draft;
  close: () => void;
  index: number;
  locked: boolean;
  connected: boolean;
}) {
  const [d, set] = useState(() => {
    const sign = formatSignature(
      settings.identities.find((i) => i.id === seed.identity),
    );
    const text = seed.previous ? seed.text : sign + seed.text;
    return {
      ...seed,
      text: seed.html ? (seed.previous ? safe(text) : escape(text)) : text,
    };
  });
  const [mini, min] = useState(false),
    [large, max] = useState(false),
    [cc, more] = useState(!!(d.cc || d.bcc)),
    [busy, wait] = useState(false),
    [status, info] = useState("");
  const editor = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  const saved = useRef(d.previous),
    latest = useRef(d),
    dirty = useRef(false),
    writing = useRef<Promise<void> | null>(null),
    id = useRef(uid());
  function edit(p: Partial<Draft>) {
    latest.current = { ...latest.current, ...p };
    set(latest.current);
    dirty.current = true;
    info("未保存");
  }
  useEffect(() => {
    if (editor.current) editor.current.innerHTML = safe(d.text);
  }, [d.html, locked]);
  async function save() {
    while (writing.current) await writing.current;
    if (!dirty.current) return;
    dirty.current = false;
    info("保存中…");
    const promise = api("draft", {
      draft: { ...latest.current, previous: saved.current },
    })
      .then((r) => {
        saved.current = r.previous;
        info(r.warning || (dirty.current ? "未保存" : "下書き保存済み"));
      })
      .catch((e) => {
        dirty.current = true;
        info("未保存・" + e.message);
        throw e;
      })
      .finally(() => {
        writing.current = null;
      });
    writing.current = promise;
    await promise;
  }
  useEffect(() => {
    if (locked || !connected || busy) return;
    const autosave = () => {
      if (dirty.current) void save().catch(() => {});
    };
    const background = () => {
      if (document.visibilityState === "hidden") autosave();
    };
    const t = setTimeout(autosave, 6500);
    document.addEventListener("visibilitychange", background);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", background);
    };
  }, [d, busy, locked, connected]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current || writing.current || busy) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  async function finish(mode: string) {
    if (busy) return;
    if (
      mode === "send" &&
      (!d.subject || pref("confirm")) &&
      !confirm((d.subject || "件名なし") + " で送信しますか？")
    )
      return;
    if (mode === "discard" && !confirm("この下書きを破棄しますか？")) return;
    wait(true);
    try {
      if (writing.current) await writing.current.catch(() => {});
      if (mode === "save") await save();
      if (mode === "discard" && saved.current)
        await api("action", { action: "discard", rows: [saved.current] });
      if (mode === "send") {
        const r = await api("send", {
          draft: { ...d, previous: saved.current },
          id: id.current,
        });
        report(r.warning || "メールを送信しました");
      }
      close();
    } catch (e) {
      report(e);
      wait(false);
    }
  }
  async function attach(files: FileList) {
    const added = await Promise.all(
      Array.from(files).map(
        (file) =>
          new Promise<FileData>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({
                name: file.name,
                type: file.type,
                data: String(reader.result).split(",")[1],
              });
            reader.onerror = reject;
            reader.readAsDataURL(file);
          }),
      ),
    );
    edit({ files: [...d.files, ...added] });
  }
  if (locked) return null;
  return (
    <section
      className={"compose " + (mini ? "mini" : large ? "large" : "")}
      style={{ right: 18 + index * (mini ? 255 : 520) }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!busy) void attach(e.dataTransfer.files);
      }}
    >
      <header>
        <b onClick={() => min(!mini)}>{d.subject || "新規メッセージ"}</b>
        <button title="最小化" onClick={() => min(!mini)}>
          <Minus />
        </button>
        <button
          title="サイズ変更"
          onClick={() => {
            min(false);
            max(!large);
          }}
        >
          <Maximize2 />
        </button>
        <button title="保存して閉じる" onClick={() => finish("save")}>
          <X />
        </button>
      </header>
      <fieldset disabled={busy} hidden={mini}>
        <div className="line">
          <span>From</span>
          <select
            value={d.identity}
            onChange={(e) => {
              const i = settings.identities.find(
                (x) => x.id === e.target.value,
              );
              const old = formatSignature(
                  settings.identities.find((x) => x.id === d.identity),
                ),
                next = formatSignature(i);
              const before = d.html ? escape(old) : old,
                after = d.html ? escape(next) : next;
              const quote = seed.previous
                ? ""
                : d.html
                  ? escape(seed.text)
                  : seed.text;
              const suffix = quote && d.text.endsWith(quote) ? quote : "";
              const content = d.text.slice(0, d.text.length - suffix.length);
              const text =
                (before && content.includes(before)
                  ? content.replace(before, () => after)
                  : content + after) + suffix;
              edit({
                identity: e.target.value,
                account: i?.account || d.account,
                text,
              });
              if (editor.current) editor.current.innerHTML = safe(text);
            }}
          >
            <option value="">送信者を選択してください</option>
            {settings.identities.map((i) => (
              <option value={i.id} key={i.id}>
                {i.name} &lt;{i.address}&gt;
              </option>
            ))}
          </select>
          <button onClick={() => more(!cc)}>Cc Bcc</button>
        </div>
        {(["to", "cc", "bcc", "subject"] as const).map(
          (k, n) =>
            (cc || n === 0 || n === 3) && (
              <input
                key={k}
                placeholder={["宛先", "Cc", "Bcc", "件名"][n]}
                value={d[k]}
                onChange={(e) => edit({ [k]: e.target.value })}
              />
            ),
        )}
        {d.html ? (
          <div
            ref={editor}
            className="editor"
            contentEditable={!busy}
            onPaste={(e) => {
              e.preventDefault();
              const image = e.clipboardData.files[0];
              if (image && /^image\/(png|gif|jpeg|webp)$/.test(image.type)) {
                const r = new FileReader();
                r.onload = () =>
                  document.execCommand("insertImage", false, String(r.result));
                r.readAsDataURL(image);
              } else
                document.execCommand(
                  "insertText",
                  false,
                  e.clipboardData.getData("text/plain"),
                );
            }}
            onInput={(e) => edit({ text: safe(e.currentTarget.innerHTML) })}
          />
        ) : (
          <textarea
            placeholder="本文を入力"
            value={d.text}
            onChange={(e) => edit({ text: e.target.value })}
          />
        )}
        <div className="line wrap">
          {d.files.map((f, n) => (
            <button
              key={n}
              onClick={() => edit({ files: d.files.filter((_, i) => n !== i) })}
            >
              {f.name}
              <X />
            </button>
          ))}
        </div>
        <small role="status">{status}</small>
        <div className="line wrap">
          <button
            className="primary"
            disabled={!connected || !d.identity || !(d.to || d.cc || d.bcc)}
            onClick={() => finish("send")}
          >
            <Send />
            送信
          </button>
          <input
            hidden
            ref={input}
            type="file"
            multiple
            onChange={(e) => {
              if (e.target.files) void attach(e.target.files);
              e.target.value = "";
            }}
          />
          <button title="ファイルを添付" onClick={() => input.current?.click()}>
            <Paperclip />
          </button>
          <button
            onClick={() =>
              edit({
                html: !d.html,
                text: d.html ? htmlText(d.text) : escape(d.text),
              })
            }
          >
            {d.html ? "HTML" : "テキスト"}
          </button>
          {d.html &&
            [Bold, Italic, Underline].map((Icon, n) => (
              <button
                key={n}
                onMouseDown={(e) => {
                  e.preventDefault();
                  document.execCommand(["bold", "italic", "underline"][n]);
                }}
              >
                <Icon />
              </button>
            ))}
          <span className="grow" />
          <button title="破棄" onClick={() => finish("discard")}>
            <Trash2 />
          </button>
        </div>
      </fieldset>
    </section>
  );
}
