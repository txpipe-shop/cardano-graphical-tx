const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Decode named, decimal, and hexadecimal HTML character references. */
export function decodeEntities(value) {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g,
    (match, entity) => {
      if (entity[0] === "#") {
        const isHex = entity[1] === "x" || entity[1] === "X";
        const codePoint = Number.parseInt(
          entity.slice(isHex ? 2 : 1),
          isHex ? 16 : 10,
        );
        if (Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
          return String.fromCodePoint(codePoint);
        }
        return match;
      }
      const lower = entity.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)
        ? NAMED_ENTITIES[lower]
        : match;
    },
  );
}

function stripNonVisibleBlocks(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ");
}

/** Extract title, meta description, visible body text, and sorted unique body links. */
export function extractPageContent(html) {
  const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  const head = headMatch ? headMatch[1] : "";

  const titleMatch = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeEntities(titleMatch[1].replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim()
    : "";

  let description = "";
  const metaRegex = /<meta\b([^>]*)>/gi;
  let metaMatch;
  while ((metaMatch = metaRegex.exec(head)) !== null) {
    const attrs = metaMatch[1];
    if (/\bname\s*=\s*(?:"description"|'description'|description(?:\s|$))/i.test(attrs)) {
      const contentMatch = attrs.match(
        /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
      );
      if (contentMatch) {
        description = decodeEntities(
          contentMatch[1] ?? contentMatch[2] ?? contentMatch[3] ?? "",
        );
        break;
      }
    }
  }

  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const cleanedBody = stripNonVisibleBlocks(bodyMatch ? bodyMatch[1] : html);

  const linkSet = new Set();
  const anchorRegex = /<a\b([^>]*)>/gi;
  let anchorMatch;
  while ((anchorMatch = anchorRegex.exec(cleanedBody)) !== null) {
    const attrs = anchorMatch[1];
    const hrefMatch = attrs.match(
      /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
    );
    if (hrefMatch) {
      linkSet.add(
        decodeEntities(hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? ""),
      );
    }
  }
  const links = [...linkSet].sort();

  const visibleText = decodeEntities(cleanedBody.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

  return { title, description, visibleText, links };
}
