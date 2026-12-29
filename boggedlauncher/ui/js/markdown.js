const MAX_MARKDOWN_CHARS = 200000;
const MAX_BLOCKQUOTE_DEPTH = 8;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeUrl(url, httpsOnly = false) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (/[\x00-\x1f\x7f\s"'<>\\]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return false;
    if (httpsOnly) return parsed.protocol === "https:";
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function sanitizeEscapedUrl(escapedUrl) {
  // Reject URLs that originally contained quotes or angle brackets before escapeHtml().
  if (/&(?:quot|#39|lt|gt);/i.test(escapedUrl)) return null;
  const raw = escapedUrl.replace(/&amp;/g, "&");
  if (!isSafeUrl(raw, false)) return null;
  return escapeHtml(raw);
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

  s = s.replace(/\[!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)\]\((https?:\/\/[^\s)]+)\)/g, (full, alt, imgUrl, href) => {
    if (!isSafeUrl(imgUrl, true) || !isSafeUrl(href, false)) return full;
    const safeImg = escapeHtml(imgUrl);
    const safeHref = escapeHtml(href);
    return stash(`<a href="#" class="md-link" data-ext-url="${safeHref}"><img src="${safeImg}" alt="${escapeHtml(alt)}" loading="lazy" style="max-height:42px;vertical-align:middle;margin:2px;"></a>`);
  });

  s = s.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (full, alt, imgUrl) => {
    if (!isSafeUrl(imgUrl, true)) return full;
    const safeImg = escapeHtml(imgUrl);
    return stash(`<img src="${safeImg}" alt="${escapeHtml(alt)}" loading="lazy" style="max-width:100%;border-radius:8px;">`);
  });

  s = s.replace(/<img\s+[^>]*src=["'](https?:\/\/[^"']+)["'][^>]*\/?>/gi, (full, imgUrl) => {
    if (!isSafeUrl(imgUrl, true)) return "";
    const safeImg = escapeHtml(imgUrl);
    const altMatch = full.match(/alt=["']([^"']*)["']/i);
    const alt = altMatch ? escapeHtml(altMatch[1]) : "";
    return stash(`<img src="${safeImg}" alt="${alt}" loading="lazy" style="max-width:100%;border-radius:8px;vertical-align:middle;">`);
  });

  s = s.replace(/<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (full, href, inner) => {
    if (!isSafeUrl(href, false)) return escapeHtml(inner.replace(/<[^>]+>/g, ""));
    // Strip closed tags AND escape remaining text so unclosed tags cannot inject HTML while stashed tokens survive.
    const cleaned = escapeHtml(inner.replace(/<[^>]+>/g, ""));
    const safeHref = escapeHtml(href);
    return stash(`<a href="#" class="md-link" data-ext-url="${safeHref}" title="${safeHref}">${cleaned}</a>`);
  });

  s = s.replace(/<br\s*\/?>/gi, () => stash("<br>"));
  // Escape inner content inside inline formatting tags (two passes support nested <b><i>...</i></b> safely).
  for (let pass = 0; pass < 2; pass++) {
    s = s.replace(/<(?:i|em)(?:\s[^>]*)?>([\s\S]*?)<\/(?:i|em)>/gi, (_, inner) =>
      stash(`<em>${escapeHtml(inner)}</em>`)
    );
    s = s.replace(/<(?:b|strong)(?:\s[^>]*)?>([\s\S]*?)<\/(?:b|strong)>/gi, (_, inner) =>
      stash(`<strong>${escapeHtml(inner)}</strong>`)
    );
  }
  s = s.replace(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/gi, (_, inner) => stash(`<code class="md-code">${escapeHtml(inner)}</code>`));
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<\/?(?:center|div|span|p|details|summary|picture|source|table|thead|tbody|tr|th|td|ul|ol|li|sup|sub|small|kbd|hr|h[1-6]|a)(?:\s[^>]*)?>/gi, "");

  s = escapeHtml(s);

  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (full, label, url) => {
    const safeUrl = sanitizeEscapedUrl(url);
    if (!safeUrl) return full;
    return stash(
      `<a href="#" class="md-link" data-ext-url="${safeUrl}" title="${safeUrl}">${formatEmphasis(label)}</a>`
    );
  });

  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>)]+)/g, (full, lead, rawUrl) => {
    const trimmed = rawUrl.replace(/[.,;:!?]+$/, "");
    const trail = rawUrl.slice(trimmed.length);
    const safeUrl = sanitizeEscapedUrl(trimmed);
    if (!safeUrl) return full;
    return (
      lead +
      stash(
        `<a href="#" class="md-link" data-ext-url="${safeUrl}" title="${safeUrl}">${safeUrl}</a>`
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

export function renderMarkdown(input, depth = 0) {
  const capped = String(input ?? "").slice(0, MAX_MARKDOWN_CHARS);
  const src = capped
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>\s*([\s\S]*?)\s*<\/a>/gi, (_, href, inner) => {
      if (!isSafeUrl(href, false)) return inner.replace(/\n+/g, " ").trim();
      const compact = inner.replace(/\n+/g, " ").trim();
      return `<a href="${href}">${compact}</a>`;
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
      if (depth >= MAX_BLOCKQUOTE_DEPTH) {
        out.push(`<blockquote class="md-quote"><p class="md-p">${renderInline(quoteLines.join(" "))}</p></blockquote>`);
      } else {
        out.push(`<blockquote class="md-quote">${renderMarkdown(quoteLines.join("\n"), depth + 1)}</blockquote>`);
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
              `<span class="md-check" aria-hidden="true">${checked ? "✓" : ""}</span>` + `<span>${renderInline(task[2])}</span>` +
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