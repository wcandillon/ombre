import { load } from "./setup/Programs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let program: any;

beforeAll(async () => {
  ({ program } = await load("src/__tests__/fixtures/functions.tsx"));
});

const filled = (v: number) => ({ x: v, y: v, z: v, w: v });

test("a function passed from the CPU, next to a closure of its type", async () => {
  const [unit, circle] = program.both();
  expect((await unit).values).toEqual([filled(-1), filled(0)]);
  expect((await circle).values).toEqual([filled(-2), filled(-1)]);
});

test("a function given to a variable on the GPU", async () => {
  expect((await program.gpu()).values).toEqual([filled(-1), filled(0)]);
});
