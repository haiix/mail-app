const quotedLine = /^[ \t　]*[>＞]/;
const attribution =
  /^(?:On .+ wrote:|.+(?:さん)?(?:は書きました|のメッセージ)[:：]|\d{4}\/\d{1,2}\/\d{1,2} .+[:：])$/i;

// Keep interleaved replies outside the folded ranges.
export function quoteRanges(lines: string[]) {
  const ranges: { start: number; end: number }[] = [];
  for (let i = 0; i < lines.length;) {
    if (!quotedLine.test(lines[i])) {
      i++;
      continue;
    }
    let start = i;
    const previous = i > 0 && !lines[i - 1].trim() ? i - 2 : i - 1;
    if (
      previous >= 0 &&
      attribution.test(lines[previous].trim()) &&
      !quotedLine.test(lines[previous])
    )
      start = previous;
    let end = ++i;
    while (i < lines.length) {
      if (quotedLine.test(lines[i])) end = i + 1;
      else if (lines[i].trim()) break;
      i++;
    }
    ranges.push({ start, end });
  }
  return ranges;
}

// Work only on the sanitized, detached body. Native details need no scripts
// or access to the parent page inside the sandbox.
export function foldHtmlQuotes(root: Element) {
  function fold(nodes: Node[]) {
    const details = root.ownerDocument.createElement("details");
    const summary = root.ownerDocument.createElement("summary");
    summary.textContent = "引用を開閉";
    nodes[0].parentNode!.insertBefore(details, nodes[0]);
    details.append(summary, ...nodes);
  }
  const selector = "blockquote, .gmail_quote, .yahoo_quoted, .protonmail_quote";
  const blocks = Array.from(root.querySelectorAll(selector)).filter(
    (el) => !el.parentElement?.closest(selector),
  );
  // A Gmail wrapper can contain several nested blockquotes.
  for (const el of blocks) fold([el]);

  // Hako Mail also sends HTML with escaped ">" lines separated by <br>.
  for (const container of [root, ...root.querySelectorAll("div, p")]) {
    if (container.closest("details") || !container.querySelector(":scope > br"))
      continue;
    const lines: Node[][] = [[]];
    for (const child of container.childNodes) {
      if (child.nodeName === "BR") lines.push([]);
      lines[lines.length - 1].push(child);
    }
    const text = lines.map((line) =>
      line.map((node) => node.textContent).join(""),
    );
    for (const { start, end } of quoteRanges(text)) {
      const nodes = lines.slice(start, end).flat();
      if (nodes.some((node) => node.nodeType === 1 && node.nodeName !== "BR"))
        continue;
      fold(nodes);
    }
  }
}
