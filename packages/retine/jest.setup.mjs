// Global setup function for Jest
export default async function globalSetup() {
  // Dynamic import to handle ES module
  const webgpu = await import("webgpu");
  const { create, globals } = webgpu;
  // Assign WebGPU globals to the global scope
  Object.assign(global, globals);

  if (!global.navigator) {
    global.navigator = {};
  }

  // DAWN_DUMP=1 prints every translated shader (MSL on Metal) to stdout.
  const dump = process.env.DAWN_DUMP
    ? ["enable-dawn-features=dump_shaders,allow_unsafe_apis"]
    : [];
  // Dawn rounds timestamps to 65.5 us (2^16 ns) by default: benches read exact ones.
  const exactTimestamps = "disable-dawn-features=timestamp_quantization";
  const candidates = [
    ["backend=metal", exactTimestamps, ...dump],
    ["backend=vulkan", exactTimestamps, ...dump],
  ];

  let gpu = null;
  let adapter = null;
  let selectedBackendOptions = null;

  for (const options of candidates) {
    try {
      const candidateGpu = create(options);
      const candidateAdapter = await candidateGpu.requestAdapter();
      if (candidateAdapter) {
        gpu = candidateGpu;
        adapter = candidateAdapter;
        selectedBackendOptions = options;
        break;
      }
    } catch (error) {
      // Try next backend option if available
      continue;
    }
  }

  if (!gpu || !adapter) {
    throw new Error(
      "Failed to acquire a WebGPU adapter in Jest environment. Tried backends: metal, vulkan, null."
    );
  }

  global.navigator.gpu = gpu;
  global.adaptor = adapter;
  global.__webgpuBackendOptions = selectedBackendOptions;
  global.__webgpuUsesNullBackend = Array.isArray(selectedBackendOptions)
    ? selectedBackendOptions.includes("backend=null")
    : false;

  if (adapter.info && adapter.info.description) {
    console.log("\n👾 " + adapter.info.description);
  } else {
    console.log("\n👾 WebGPU adapter initialised for tests");
  }

  const requiredFeatures = [];
  if (adapter.features.has("timestamp-query")) {
    requiredFeatures.push("timestamp-query");
  }

  const MAX_STORAGE_BUFFER_SIZE_BYTES = 1024 * 1024 * 1024; // 1GB
  global.device = await adapter.requestDevice({
    requiredFeatures,
    requiredLimits: {
      maxBufferSize: Math.min(
        adapter.limits.maxBufferSize,
        MAX_STORAGE_BUFFER_SIZE_BYTES,
      ),
      maxStorageBufferBindingSize: Math.min(
        adapter.limits.maxStorageBufferBindingSize,
        MAX_STORAGE_BUFFER_SIZE_BYTES,
      ),
    },
  });

  // Collected here, and taken by an afterEach that fails the test that caused
  // them: see src/__tests__/setup/GpuErrors.ts.
  global.gpuErrors = [];
  const handleUncapturedError = (event) => {
    const {error} = event;
    global.gpuErrors.push(error ? error.message : "Unknown GPU error");
  };

  if (typeof global.device.addEventListener === "function") {
    global.device.addEventListener("uncapturederror", handleUncapturedError);
  } else {
    global.device.onuncapturederror = handleUncapturedError;
  }
}
