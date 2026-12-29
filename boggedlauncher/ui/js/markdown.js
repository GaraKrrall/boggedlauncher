const MAX_MD_INPUT_CHARS = 200_000;
const MAX_BLOCKQUOTE_DEPTH = 6;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeBasicEntities(str) {
  return String(str ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function parseSafeUrl(raw, { httpsOnly = false } = {}) {
  const cleaned = decodeBasicEntities(String(raw ?? "").trim());
  if (!cleaned || /[\s"'<>\\\u0000-\u001f]/.test(cleaned)) return null;
  try {
    const parsed = new URL(cleaned);
    if (httpsOnly) {
      if (parsed.protocol !== "https:") return null;
    } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function escapeKeepingTokens(str) {
  return String(str ?? "")
    .split(/(\u0000T\d+\u0000)/g)
    .map((part) => (/^\u0000T\d+\u0000$/.test(part) ? part : escapeHtml(part)))
    .join("");
}

function stripRawTagsKeepingTokens(str) {
  return String(str ?? "")
    .split(/(\u0000T\d+\u0000)/g)
    .map((part) => {
      if (/^\u0000T\d+\u0000$/.test(part)) return part;
      const withoutTags = part.replace(/<[^>]*>/g, "");
      return escapeHtml(withoutTags);
    })
    .join("");
}

function formatEmphasis(text) {
  return text
    .replace(/\*\*\*([^*\n]+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/___([^_\n]+?)___/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<![\w])__([^_\n]+?)__(?![\w])/g, "<strong>$1</strong>")
    .replace(/~~([^~\n]+?)~~/g, "<del>$1</del>")
    .replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, "<em>$1</em>")
    .replace(/(?<![\w])_(?!\s)([^_\n]+?)(?<!\s)_(?![\w])/g, "<em>$1</em>");
}

function renderInline(raw) {
  const tokens = [];
  const stash = (html) => {
    const id = tokens.length;
    tokens.push(html);
    return `\u0000T${id}\u0000`;
  };

  let s = String(raw ?? "").replace(/\u0000/g, "");

  s = s.replace(/`([^`\n]+)`/g, (_, code) =>
    stash(`<code class="md-code">${escapeHtml(code)}</code>`)
  );

  s = s.replace(/\[!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)\]\((https?:\/\/[^\s)]+)\)/g, (full, alt, imgRaw, hrefRaw) => {
    const imgUrl = parseSafeUrl(imgRaw, { httpsOnly: true });
    const href = parseSafeUrl(hrefRaw, { httpsOnly: false });
    if (!imgUrl || !href) return full;
    const escHref = escapeHtml(href);
    const escImg = escapeHtml(imgUrl);
    return stash(
      `<a href="#" class="md-link" data-ext-url="${escHref}" title="${escHref}"><img src="${escImg}" alt="${escapeHtml(alt)}" loading="lazy" style="max-height:42px;vertical-align:middle;margin:2px;"></a>`
    );
  });

  s = s.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (full, alt, imgRaw) => {
    const imgUrl = parseSafeUrl(imgRaw, { httpsOnly: true });
    if (!imgUrl) return full;
    return stash(
      `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(alt)}" loading="lazy" style="max-width:100%;border-radius:8px;">`
    );
  });

  s = s.replace(/<img\s+[^>]*src=["'](https?:\/\/[^"']+)["'][^>]*\/?>/gi, (full, imgRaw) => {
    const imgUrl = parseSafeUrl(imgRaw, { httpsOnly: true });
    if (!imgUrl) return "";
    const altMatch = full.match(/alt=["']([^"']*)["']/i);
    const alt = altMatch ? escapeHtml(altMatch[1]) : "";
    return stash(
      `<img src="${escapeHtml(imgUrl)}" alt="${alt}" loading="lazy" style="max-width:100%;border-radius:8px;vertical-align:middle;">`
    );
  });

  s = s.replace(/<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, hrefRaw, inner) => {
    const href = parseSafeUrl(hrefRaw, { httpsOnly: false });
    const cleaned = stripRawTagsKeepingTokens(inner);
    if (!href) return cleaned;
    const escHref = escapeHtml(href);
    return stash(`<a href="#" class="md-link" data-ext-url="${escHref}" title="${escHref}">${cleaned}</a>`);
  });

  s = s.replace(/<br\s*\/?>/gi, () => stash("<br>"));
  s = s.replace(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/gi, (_, inner) =>
    stash(`<code class="md-code">${escapeHtml(inner)}</code>`)
  );
  s = s.replace(/<(?:b|strong)(?:\s[^>]*)?>([\s\S]*?)<\/(?:b|strong)>/gi, (_, inner) =>
    stash(`<strong>${stripRawTagsKeepingTokens(inner)}</strong>`)
  );
  s = s.replace(/<(?:i|em)(?:\s[^>]*)?>([\s\S]*?)<\/(?:i|em)>/gi, (_, inner) =>
    stash(`<em>${stripRawTagsKeepingTokens(inner)}</em>`)
  );
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<\/?(?:center|div|span|p|details|summary|picture|source|table|thead|tbody|tr|th|td|ul|ol|li|sup|sub|small|kbd|hr|h[1-6]|a)(?:\s[^>]*)?>/gi, "");

  s = escapeKeepingTokens(s);

  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (full, label, rawUrl) => {
    const url = parseSafeUrl(rawUrl, { httpsOnly: false });
    if (!url) return full;
    const escUrl = escapeHtml(url);
    return stash(
      `<a href="#" class="md-link" data-ext-url="${escUrl}" title="${escUrl}">${formatEmphasis(label)}</a>`
    );
  });

  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>)]+)/g, (full, lead, rawUrl) => {
    const trimmed = rawUrl.replace(/[.,;:!?]+$/, "");
    const trail = rawUrl.slice(trimmed.length);
    const url = parseSafeUrl(trimmed, { httpsOnly: false });
    if (!url) return full;
    const escUrl = escapeHtml(url);
    return (
      lead +
      stash(
        `<a href="#" class="md-link" data-ext-url="${escUrl}" title="${escUrl}">${escUrl}</a>`
      ) +
      trail
    );
  });

  s = formatEmphasis(s);

  for (let pass = 0; pass < 3 && /\u0000T\d+\u0000/.test(s); pass++) {
    s = s.replace(/\u0000T(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? "");
  }

  return s;
}

function renderMarkdownInternal(input, depth) {
  const limited = String(input ?? "").slice(0, MAX_MD_INPUT_CHARS);
  const src = limited
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>\s*([\s\S]*?)\s*<\/a>/gi, (_, href, inner) => {
      const compact = inner.replace(/\n+/g, " ").trim();
      const safeHref = parseSafeUrl(href, { httpsOnly: false });
      return safeHref ? `<a href="${escapeHtml(safeHref)}">${compact}</a>` : compact;
    })
    .replace(/<h([1-6])(?:\s[^>]*)?>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => {
      const hashes = "#".repeat(Number(lvl) || 2);
      return `\n${hashes} ${inner.replace(/\n+/g, " ").trim()}\n`;
    })
    .replace(/<li(?:\s[^>]*)?>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${inner.replace(/\n+/g, " ").trim()}`)
    .replace(/<\/?(?:center|details|summary|div|p|ul|ol|picture|source)(?:\s[^>]*)?>/gi, "\n")
    .trim();
  if (!src) return "";

  const lines = src.split("\n");
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(/^(`{3,}|~{3,})\s*([\w+-]*)\s*$/);
    if (fence) {
      const marker = fence[1][0];
      const minLen = fence[1].length;
      const lang = fence[2] ? escapeHtml(fence[2]) : "";
      const codeLines = [];
      i++;
      while (i < lines.length) {
        const end = lines[i].match(new RegExp(`^${marker}{${minLen},}\\s*$`));
        if (end) {
          i++;
          break;
        }
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      out.push(
        `<pre class="md-pre"${lang ? ` data-lang="${lang}"` : ""}><code>${codeLines.join("\n")}</code></pre>`
      );
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)\s*$/.test(line.trim())) {
      out.push(`<hr class="md-hr">`);
      i++;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h4 class="md-h md-h${level}">${renderInline(heading[2])}</h4>`);
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      if (depth < MAX_BLOCKQUOTE_DEPTH) {
        out.push(`<blockquote class="md-quote">${renderMarkdownInternal(quoteLines.join("\n"), depth + 1)}</blockquote>`);
      } else {
        out.push(`<blockquote class="md-quote"><p class="md-p">${quoteLines.map((l) => renderInline(l)).join("<br>")}</p></blockquote>`);
      }
      continue;
    }

    const ulMatch = line.match(/^(\s*)[-*+]\s+(.+)$/);
    if (ulMatch) {
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)[-*+]\s+(.+)$/);
        if (!m) break;
        const indent = m[1].replace(/\t/g, "  ").length;
        const nested = indent >= 2;
        const body = m[2];
        const task = body.match(/^\[( |x|X)\]\s+(.+)$/);
        if (task) {
          const checked = task[1].toLowerCase() === "x";
          items.push(
            `<li class="md-task${nested ? " md-nested" : ""}${checked ? " checked" : ""}">` +
              `<span class="md-check" aria-hidden="true">${checked ? "✓" : ""}</span>` +
              `<span>${renderInline(task[2])}</span>` +
            `</li>`
          );
        } else {
          items.push(`<li${nested ? ` class="md-nested"` : ""}>${renderInline(body)}</li>`);
        }
        i++;
      }
      out.push(`<ul class="md-ul">${items.join("")}</ul>`);
      continue;
    }

    const olMatch = line.match(/^(\s*)\d+[.)]\s+(.+)$/);
    if (olMatch) {
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)\d+[.)]\s+(.+)$/);
        if (!m) break;
        const indent = m[1].replace(/\t/g, "  ").length;
        items.push(`<li${indent >= 2 ? ` class="md-nested"` : ""}>${renderInline(m[2])}</li>`);
        i++;
      }
      out.push(`<ol class="md-ol">${items.join("")}</ol>`);
      continue;
    }

    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(`{3,}|~{3,})/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^(\s*)[-*+]\s+/.test(lines[i]) &&
      !/^(\s*)\d+[.)]\s+/.test(lines[i]) &&
      !/^(?:---+|\*\*\*+|___+)\s*$/.test(lines[i].trim())
    ) {
      para.push(renderInline(lines[i].trim()));
      i++;
    }
    if (para.length) {
      out.push(`<p class="md-p">${para.join("<br>")}</p>`);
    }
  }

  return out.join("");
}

export function renderMarkdown(input) {
  return renderMarkdownInternal(input, 0);
}
