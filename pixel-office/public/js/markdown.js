/* Markdown -> DOM for agent answers.
   The text is untrusted (it can quote any file or web page), so nothing here
   ever parses HTML: every node is made with createElement and textContent, raw
   HTML stays visible as text, images become links and only http(s) links work. */
"use strict";

const renderMarkdown = (() => {
  const MAX_TEXT = 200000, MAX_DEPTH = 8;
  const LINK = /!?\[([^\[\]\n]{0,500})\]\(<?([^()\s<>]{1,2000})>?(?:\s+"[^"\n]{0,300}")?\)/y;
  const URL_RE = /https?:\/\/[^\s<>"'`|]{1,2000}/y;
  const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
  const HEAD = /^\s{0,3}(#{1,6})\s+(.*)$/;
  const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
  const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function link(href) {
    let url;
    try { url = new URL(href); } catch { return null; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const a = el("a");
    a.href = url.href;
    a.title = url.href;                       // the text can say something else
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  /** inline markup of one block */
  function inline(parent, text, depth = 0) {
    let plain = "", i = 0;
    const missing = new Set();                // delimiters with no pair further on
    const flush = () => { if (plain) parent.append(plain); plain = ""; };
    const wrapped = (mark, tag) => {
      if (!text.startsWith(mark, i) || missing.has(mark) || depth >= MAX_DEPTH) return false;
      const from = i + mark.length, end = text.indexOf(mark, from + 1);
      if (end < 0) { missing.add(mark); return false; }
      if (/\s/.test(text[from]) || /\s/.test(text[end - 1])) return false;
      // snake_case and 2*3*4 are not emphasis
      if (mark.length === 1 && (/[\p{L}\p{N}]/u.test(text[i - 1] || "") || /[\p{L}\p{N}]/u.test(text[end + 1] || ""))) return false;
      flush();
      const node = el(tag);
      inline(node, text.slice(from, end), depth + 1);
      parent.append(node);
      i = end + mark.length;
      return true;
    };
    while (i < text.length) {
      const ch = text[i];
      if (ch === "\\" && /[!-/:-@[-`{-~]/.test(text[i + 1] || "")) { plain += text[i + 1]; i += 2; continue; }
      if (ch === "\n") { flush(); parent.append(el("br")); i++; continue; }
      if (ch === "`") {
        const mark = /^`+/.exec(text.slice(i, i + 20))[0];
        const end = missing.has(mark) ? -1 : text.indexOf(mark, i + mark.length);
        if (end > 0) {
          flush();
          parent.append(el("code", "", text.slice(i + mark.length, end).replace(/^ (.+) $/, "$1")));
          i = end + mark.length;
        } else { missing.add(mark); plain += mark; i += mark.length; }
        continue;
      }
      if (ch === "[" || (ch === "!" && text[i + 1] === "[")) {
        LINK.lastIndex = i;
        const m = LINK.exec(text);
        if (m) {
          flush();
          const label = (ch === "!" ? "Картинка: " : "") + (m[1] || m[2]);
          const a = link(m[2]);
          if (a) { a.textContent = label; parent.append(a); }
          else { parent.append(label + " "); parent.append(el("code", "", m[2])); }
          i = LINK.lastIndex;
          continue;
        }
      }
      if (ch === "h") {
        URL_RE.lastIndex = i;
        const m = URL_RE.exec(text);
        const href = m && m[0].replace(/[.,;:!?)\]}*_»]+$/, "");
        const a = href && link(href);
        if (a) { flush(); a.textContent = href; parent.append(a); i += href.length; continue; }
      }
      if (ch === "*" || ch === "_" || ch === "~") {
        if (ch !== "~" && wrapped(ch + ch, "strong")) continue;
        if (ch === "~" ? wrapped("~~", "del") : wrapped(ch, "em")) continue;
        // a run without a pair is plain text
        let n = 1;
        while (text[i + n] === ch) n++;
        plain += text.slice(i, i + n); i += n;
        continue;
      }
      plain += ch; i++;
    }
    flush();
    return parent;
  }

  function cells(line) {
    const out = [""];
    let code = false;
    line = line.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1");
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "\\" && line[i + 1] === "|") { out[out.length - 1] += "|"; i++; continue; }
      if (line[i] === "`") code = !code;
      if (line[i] === "|" && !code) out.push("");
      else out[out.length - 1] += line[i];
    }
    return out.map(c => c.trim());
  }

  function table(lines) {
    const align = cells(lines[1]).map(c => /^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : "");
    const node = el("table"), head = el("thead"), body = el("tbody");
    lines.forEach((line, n) => {
      if (n === 1) return;
      const row = el("tr"), items = cells(line);
      align.forEach((side, i) => row.append(inline(el(n ? "td" : "th", side && "md-" + side), items[i] || "")));
      (n ? body : head).append(row);
    });
    node.append(head, body);
    const wrap = el("div", "md-table");
    wrap.tabIndex = 0;                        // wide tables scroll from the keyboard
    wrap.append(node);
    return wrap;
  }

  function list(lines, depth) {
    const first = ITEM.exec(lines[0]);
    const ordered = /\d/.test(first[2]);
    const node = el(ordered ? "ol" : "ul");
    if (ordered) node.start = parseInt(first[2], 10);
    const base = first[1].length;
    let item = null;
    const flush = () => {
      if (!item) return;
      const li = el("li"), box = /^\[([ xX])\]\s+/.exec(item[0]);
      if (box) item[0] = (box[1] === " " ? "☐ " : "☑ ") + item[0].slice(box[0].length);
      blocks(li, item, depth + 1);
      // a single paragraph needs no paragraph spacing
      if (li.firstChild && li.firstChild.tagName === "P") li.firstChild.className = "md-tight";
      node.append(li);
    };
    for (const line of lines) {
      const m = ITEM.exec(line);
      if (m && m[1].length <= base + 1) { flush(); item = [m[3]]; }
      else item.push(line.replace(new RegExp(`^\\s{0,${base + 2}}`), ""));
    }
    flush();
    return node;
  }

  function blocks(parent, lines, depth = 0) {
    if (depth > MAX_DEPTH) { parent.append(el("p", "", lines.join("\n"))); return parent; }
    let i = 0;
    const isTable = n => lines[n].includes("|") && n + 1 < lines.length
      && lines[n + 1].includes("-") && lines[n + 1].length < 5000 && DIVIDER.test(lines[n + 1])
      && cells(lines[n]).length === cells(lines[n + 1]).length;
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (!line.trim()) { i++; continue; }
      if ((m = FENCE.exec(line))) {
        const code = [];
        for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) code.push(lines[i]);
        i++;
        const pre = el("pre");
        pre.tabIndex = 0;
        pre.append(el("code", "", code.join("\n")));
        parent.append(pre);
      } else if ((m = HEAD.exec(line))) {
        // the window has its own h2
        parent.append(inline(el("h" + Math.min(6, m[1].length + 2), "md-h" + m[1].length), m[2].replace(/\s+#+\s*$/, "")));
        i++;
      } else if (RULE.test(line)) { parent.append(el("hr")); i++; }
      else if (isTable(i)) {
        const from = i;
        for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++);
        parent.append(table(lines.slice(from, i)));
      } else if (/^\s{0,3}>/.test(line)) {
        const quote = [];
        for (; i < lines.length && /^\s{0,3}>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
        parent.append(blocks(el("blockquote"), quote, depth + 1));
      } else if ((m = ITEM.exec(line))) {
        const from = i, base = m[1].length, ordered = /\d/.test(m[2]);
        for (i++; i < lines.length; i++) {
          const next = ITEM.exec(lines[i]);
          if (next && next[1].length <= base + 1) { if (/\d/.test(next[2]) !== ordered) break; continue; }
          if (/^\s/.test(lines[i]) && lines[i].trim()) continue;
          if (!lines[i].trim()) {               // a blank line ends the list unless it goes on
            const after = lines[i + 1] || "";
            if (ITEM.test(after) || /^\s{2,}\S/.test(after)) continue;
          }
          break;
        }
        parent.append(list(lines.slice(from, i), depth));
      } else {
        const text = [line.trim()];
        for (i++; i < lines.length && lines[i].trim() && !HEAD.test(lines[i]) && !FENCE.test(lines[i])
          && !ITEM.test(lines[i]) && !RULE.test(lines[i]) && !/^\s{0,3}>/.test(lines[i]) && !isTable(i); i++) text.push(lines[i].trim());
        parent.append(inline(el("p"), text.join("\n")));
      }
    }
    return parent;
  }

  return function render(target, text) {
    text = String(text || "").replace(/\r\n?/g, "\n");
    const cut = text.length > MAX_TEXT;
    target.replaceChildren();
    target.classList.add("md");
    blocks(target, (cut ? text.slice(0, MAX_TEXT) : text).split("\n"));
    if (cut) target.append(el("p", "md-cut", "Текст очень длинный, показано только начало."));
  };
})();
