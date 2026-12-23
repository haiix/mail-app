import { useEffect, useState } from "react";
import {
  Reply,
  ReplyAll,
  Forward,
  Paperclip,
  Download,
  Star,
} from "lucide-react";
import DOMPurify from "dompurify";
import { download, request, read, report, pref } from "./api";
import { foldHtmlQuotes, quoteRanges } from "./quotes";
import type { Content, Row } from "../shared";

function TextBody({ text }: { text: string }) {
  const lines = text.split(/\r\n?|\n/);
  const parts = [];
  let offset = 0;
  for (const { start, end } of quoteRanges(lines)) {
    if (start > offset)
      parts.push(
        <pre key={offset}>{lines.slice(offset, start).join("\n")}</pre>,
      );
    parts.push(
      <details className="quote" key={start}>
        <summary>引用を開閉（{end - start}行）</summary>
        <pre>{lines.slice(start, end).join("\n")}</pre>
      </details>,
    );
    offset = end;
  }
  if (offset < lines.length)
    parts.push(<pre key={offset}>{lines.slice(offset).join("\n")}</pre>);
  return parts;
}
function frame(c: Content, images: boolean) {
  const doc = DOMPurify.sanitize(c.html, {
    RETURN_DOM: true,
    FORBID_TAGS: [
      "style",
      "form",
      "input",
      "button",
      "video",
      "audio",
      "source",
      "svg",
      "math",
    ],
    FORBID_ATTR: ["style", "srcset", "background"],
  })!;
  for (const img of doc.querySelectorAll("img")) {
    const src = img.getAttribute("src") || "";
    if (src.startsWith("cid:")) {
      const f = c.files.find((f) => f.cid === src.slice(4));
      if (f && /^image\/(png|gif|jpeg|webp)$/i.test(f.type))
        img.src = "data:" + f.type + ";base64," + f.data;
      else img.remove();
    } else if (!images || !src.startsWith("https://")) img.remove();
  }
  for (const a of doc.querySelectorAll("a")) {
    if (!/^https?:\/\//i.test(a.getAttribute("href") || ""))
      a.removeAttribute("href");
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  foldHtmlQuotes(doc);
  return (
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: ' +
    (images ? "https:" : "") +
    '; style-src \'unsafe-inline\'"><meta name="referrer" content="no-referrer"><style>body{font:15px/1.7 sans-serif;overflow-wrap:anywhere}img{max-width:100%}details{margin:10px 0}summary{cursor:pointer;width:fit-content;background:#e9eff9;color:#415572;border-radius:12px;padding:3px 10px;font-size:13px}summary:hover{background:#dae8ff}</style>' +
    doc.innerHTML
  );
}
export function Message({
  r,
  reply,
  star,
}: {
  r: Row;
  reply: (type: string, c: Content) => void;
  star: () => void;
}) {
  const [body, set] = useState<Content>(),
    [images, show] = useState(pref("images")),
    [plain, toggle] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    read(r)
      .then(set)
      .catch((e) => fail(e.message));
  }, [r.id]);
  return (
    <article className="message">
      <div className="line">
        <b>{r.sender}</b>
        <span className="grow" />
        <small>{new Date(r.ts).toLocaleString("ja-JP")}</small>
        <button title="スター" onClick={star}>
          <Star className={r.star ? "gold" : ""} />
        </button>
      </div>
      <small>
        To {r.to} {r.cc && "　Cc " + r.cc} {body?.bcc && "　Bcc " + body.bcc}
      </small>
      {body ? (
        <>
          <div className="line wrap">
            {body.html && (
              <>
                <button onClick={() => toggle(!plain)}>
                  {plain ? "HTML表示" : "テキスト表示"}
                </button>
                {!images && (
                  <button onClick={() => show(true)}>外部画像を表示</button>
                )}
              </>
            )}
            <button
              onClick={async () => {
                try {
                  download(
                    await (await request("source", { row: r })).blob(),
                    "message.eml",
                  );
                } catch (e) {
                  report(e);
                }
              }}
            >
              <Download />
              .eml
            </button>
          </div>
          <details>
            <summary>ヘッダーを表示</summary>
            <pre>{body.headers}</pre>
          </details>
          {body.html && !plain ? (
            <iframe
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              title="メール本文"
              referrerPolicy="no-referrer"
              srcDoc={frame(body, images)}
            />
          ) : (
            <TextBody text={body.text || "テキスト本文がありません"} />
          )}
          <div className="line wrap">
            {body.files.map((f, n) => (
              <button
                className="sub"
                key={n}
                onClick={() =>
                  download(
                    new Blob([
                      Uint8Array.from(atob(f.data), (s) => s.charCodeAt(0)),
                    ]),
                    f.name,
                  )
                }
              >
                <Paperclip />
                {f.name}
              </button>
            ))}
          </div>
          <div className="line wrap">
            {[Reply, ReplyAll, Forward].map((Icon, n) => (
              <button
                key={n}
                className="outline"
                onClick={() => reply(["reply", "all", "forward"][n], body)}
              >
                <Icon />
                {["返信", "全員に返信", "転送"][n]}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p>{error || "本文を読み込み中…"}</p>
      )}
    </article>
  );
}
