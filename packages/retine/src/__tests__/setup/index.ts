import { configure } from "../../runtime";

import { takeGpuErrors } from "./GpuErrors";

// The passes of every test run on the device jest.setup.mjs created.
configure({
  device: (globalThis as unknown as { device: GPUDevice }).device,
});

// A GPU error no test caught fails the test that caused it.
afterEach(async () => {
  const errors = await takeGpuErrors();
  if (errors.length > 0) {
    throw new Error(`uncaptured GPU error:\n${errors.join("\n")}`);
  }
});
