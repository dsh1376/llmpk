import { describe, expect, test } from "bun:test";
import { extractStream, referenceResolver } from "../../src/data/rsc.ts";

const script = (body: string) => `<script>${body}</script>`;
const push = (chunk: string) => script(`self.__next_f.push([1,${JSON.stringify(chunk)}])`);

describe("flight stream", () => {
  test("keeps a chunk of more than a megabyte", () => {
    const large = `1:${JSON.stringify({ text: 'a "quoted" word '.repeat(100_000) })}\n`;
    const page = push("0:[]\n") + push(large);
    expect(extractStream(page)).toBe(`0:[]\n${large}`);
  });

  test("joins only the text pushes, with or without script attributes", () => {
    const page = [
      script("(self.__next_f=self.__next_f||[]).push([0])"),
      `<script nonce="n">self.__next_f.push([1,"1:\\"a\\"\\n"]);</script>`,
      script("self.__next_f.push([2,null])"),
      push('2:"b"\n'),
    ].join("");
    expect(extractStream(page)).toBe('1:"a"\n2:"b"\n');
  });

  test("a push script that it cannot read is an error", () => {
    const page = push('1:"a"\n') + script('self.__next_f.push([1,"open)');
    expect(() => extractStream(page)).toThrow("push script");
  });
});

describe("back-references", () => {
  // The text row counts UTF-8 bytes and has no newline, so the next row starts right after it.
  const note = "héllo\n🌍";
  const element = ["$", "div", null, { children: ["$", "$L4", null, { items: [{ name: "$1" }] }] }];
  const stream = `:HL["/a.css","style"]\n1:T${Buffer.byteLength(note).toString(16)},${note}2:${JSON.stringify(
    { list: ["$3:props:children:props:items:0"], self: "$2:self" },
  )}\n3:${JSON.stringify(element)}\n4:I[1,[],"x"]\n5:"$6:a"\n6:{"a":"$5"}\n`;
  const resolve = referenceResolver(stream);

  test("follows rows, element props and text rows", () => {
    expect(resolve("$3:props:children:props:items:0")).toEqual({ name: "$1" });
    expect(resolve("$2:list:0:name")).toBe(note);
    expect(resolve("$1")).toBe(note);
  });

  test("leaves other values as the source means them", () => {
    for (const value of ["$", "$L4", "$Sreact.fragment", "$D2026-01-01", "$Q67", "a $1", 3, null])
      expect(resolve(value)).toBe(value);
    expect(resolve("$$12.5")).toBe("$12.5");
    expect(resolve("$$1")).toBe("$1");
    expect(resolve("$undefined")).toBeUndefined();
  });

  test("a reference to nothing or to itself is an error", () => {
    expect(() => resolve("$99")).toThrow("reference");
    expect(() => resolve("$3:props:missing")).toThrow("reference");
    expect(() => resolve("$2:self")).toThrow("reference");
    expect(() => resolve("$5")).toThrow("reference");
  });
});
