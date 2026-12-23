export function balanced(source: string, start: number): string {
  const stack: string[] = [];
  let quote = "";
  for (let i = start; i < source.length; i++) {
    const c = source[i] ?? "";
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if ("\"'`".includes(c)) quote = c;
    else if (c === "[" || c === "{") stack.push(c);
    else if (c === "]" || c === "}") {
      if (stack.pop() !== (c === "]" ? "[" : "{")) throw new Error("unbalanced data");
      if (!stack.length) return source.slice(start, i + 1);
    }
  }
  throw new Error("unterminated data");
}

/** Text of the Next.js data stream that the page's scripts push. */
export function extractStream(html: string): string {
  let stream = "";
  // The end of each script is found with indexOf: a regex that matches a whole very large
  // string can fail without an error.
  for (const open of html.matchAll(/<script\b[^>]*>\s*self\.__next_f\.push\(/g)) {
    const start = open.index + open[0].length;
    const end = html.indexOf("</script>", start);
    const call = html.slice(start, end).trimEnd().replace(/;$/, "");
    let push: unknown;
    try {
      if (end < 0 || !call.endsWith(")")) throw new SyntaxError("unterminated call");
      push = JSON.parse(call.slice(0, -1));
    } catch (error) {
      throw new Error("unreadable Next.js push script", { cause: error });
    }
    if (Array.isArray(push) && push[0] === 1) {
      if (typeof push[1] !== "string") throw new Error("unreadable Next.js push script");
      stream += push[1];
    }
  }
  if (!stream) throw new Error("no Next.js data stream found");
  return stream;
}

/** Rows of a data stream by ID. A text row counts its UTF-8 bytes and has no newline. */
export function streamRows(stream: string): Map<string, { literal: boolean; body: string }> {
  const bytes = new TextEncoder().encode(stream);
  const decoder = new TextDecoder();
  const rows = new Map<string, { literal: boolean; body: string }>();
  for (let start = 0; start < bytes.length; ) {
    const colon = bytes.indexOf(":".charCodeAt(0), start);
    if (colon < 0) break;
    const id = decoder.decode(bytes.subarray(start, colon));
    const literal = bytes[colon + 1] === "T".charCodeAt(0);
    let from = colon + 1;
    let end = bytes.indexOf("\n".charCodeAt(0), from);
    if (literal) {
      const comma = bytes.indexOf(",".charCodeAt(0), from);
      const length = Number.parseInt(decoder.decode(bytes.subarray(from + 1, comma)), 16);
      if (comma < 0 || Number.isNaN(length)) throw new Error("unreadable data stream row");
      from = comma + 1;
      end = from + length;
      start = end;
    } else {
      if (end < 0) end = bytes.length;
      start = end + 1;
    }
    rows.set(id, { literal, body: decoder.decode(bytes.subarray(from, end)) });
  }
  return rows;
}

// `$<row>` or `$<row>:key:key`. Other special values of React start with an uppercase letter or
// spell a word, and React doubles the "$" of a literal string.
const REFERENCE = /^\$([0-9a-f]+)((?::[^:]+)*)$/;
/** An element is written as ["$", type, key, props]. */
const ELEMENT_PARTS: Record<string, number> = { type: 1, key: 2, props: 3 };

/**
 * A decoder of single values from a data stream. It follows a back-reference and removes the
 * escape of a literal string. Other values come back unchanged.
 */
export function referenceResolver(stream: string): (value: unknown) => unknown {
  let rows: ReturnType<typeof streamRows> | undefined;
  const parsed = new Map<string, unknown>();
  const resolve = (value: unknown, open: Set<string>): unknown => {
    if (typeof value !== "string" || !value.startsWith("$")) return value;
    if (value.startsWith("$$")) return value.slice(1);
    if (value === "$undefined") return undefined;
    const [, id, path = ""] = REFERENCE.exec(value) ?? [];
    if (id === undefined) return value;
    const missing = () => new Error(`unresolved data reference ${value}`);
    if (open.has(value)) throw new Error(`data reference ${value} leads back to itself`);
    rows ??= streamRows(stream);
    const row = rows.get(id);
    if (!row || (row.literal && path)) throw missing();
    if (row.literal) return row.body;
    if (!parsed.has(id)) {
      try {
        parsed.set(id, JSON.parse(row.body));
      } catch {
        throw missing();
      }
    }
    open.add(value);
    let target = parsed.get(id);
    for (const key of path.split(":").slice(1)) {
      const node = resolve(target, open);
      if (typeof node !== "object" || node === null) throw missing();
      const index = Array.isArray(node) && node[0] === "$" ? (ELEMENT_PARTS[key] ?? key) : key;
      if (!Object.hasOwn(node, index)) throw missing();
      target = (node as Record<string | number, unknown>)[index];
    }
    const result = resolve(target, open);
    open.delete(value);
    return result;
  };
  return (value) => resolve(value, new Set());
}

export function afterKey(source: string, key: string, opener: "[" | "{"): string {
  const match = new RegExp(`"${key}"\\s*:\\s*([\\[{])`).exec(source);
  if (!match || match[1] !== opener) throw new Error(`no ${key} data found`);
  return balanced(source, match.index + match[0].length - 1);
}

export function objectsWith(source: string, key: string): unknown[] {
  const stack: { start: number; hasMatch: boolean }[] = [];
  const spans: { start: number; body: string }[] = [];
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") stack.push({ start: i, hasMatch: false });
    else if (c === "}") {
      const span = stack.pop();
      if (!span) continue;
      const body = source.slice(span.start, i + 1);
      if (body.includes(`"${key}":`)) {
        if (!span.hasMatch) spans.push({ start: span.start, body });
        for (const parent of stack) parent.hasMatch = true;
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start).map((span) => JSON.parse(span.body));
}
