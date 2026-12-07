import { color, colors } from "../colors";

// Colors are made on the CPU: a name or hex becomes a vector before it crosses.
test("names and hex", () => {
  expect(color("cyan")).toEqual({ x: 0, y: 1, z: 1, w: 1 });
  expect(color("#f0f")).toEqual({ x: 1, y: 0, z: 1, w: 1 });
  expect(color("#ff000080")).toEqual({ x: 1, y: 0, z: 0, w: 128 / 255 });
  expect(color("#0000")).toEqual({ x: 0, y: 0, z: 0, w: 0 });
});

test("a tuple keeps its length", () => {
  const [a, b, c] = colors(["white", "black", "#808080"]);
  expect([a.x, b.x, c.x]).toEqual([1, 0, 128 / 255]);
});

test("not a color", () => {
  expect(() => color("#12")).toThrow("not a color: #12");
  // @ts-expect-error not a name
  expect(() => color("cyna")).toThrow("not a color: cyna");
});
