/**
 * The GPU errors no error scope caught since the last call, oldest first.
 * jest.setup.mjs collects them from the device's `uncapturederror` event.
 */
export const takeGpuErrors = async (): Promise<string[]> => {
  const { device, gpuErrors } = globalThis as unknown as {
    device?: GPUDevice;
    gpuErrors?: string[];
  };
  if (!device || !gpuErrors) {
    return [];
  }
  // An error is reported once the device has processed the call behind it.
  await device.queue.onSubmittedWorkDone();
  return gpuErrors.splice(0);
};
