import path from "path";
import fs from "fs";

import pixelmatch from "pixelmatch";
import sharp from "sharp";

interface CheckCanvasOptions {
  maxPixelDiff?: number;
  threshold?: number;
  includeAA?: boolean;
  overwrite?: boolean;
  mute?: boolean;
  shouldFail?: boolean;
  saveDiff?: boolean;
}

type ImageDataLike = {
  data: number[] | ArrayLike<number> | ArrayBuffer;
  width: number;
  height: number;
};

const bufferFromData = (data: ImageDataLike["data"]) => {
  if (Array.isArray(data)) {
    return Buffer.from(data);
  }

  if (data instanceof ArrayBuffer) {
    return Buffer.from(new Uint8Array(data));
  }

  if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView;
    return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
  }

  return Buffer.from(data as any);
};

// On Github Action, the image decoding is slightly different
// all tests that show images have small differences but look ok
const CI_PIXEL_DIFF_PERCENT = 0.01; // 1% tolerance on CI

const defaultCheckCanvasOptions = {
  maxPixelDiff: 0,
  threshold: 0.01,
  includeAA: false,
  overwrite: !!process.env.UPDATE_SNAPSHOT,
  mute: false,
  shouldFail: false,
  saveDiff: true,
};

type CanvasLike = {
  getImageData: () => Promise<ImageDataLike>;
};

export const checkCanvas = async (
  canvas: CanvasLike,
  relPath: string,
  opts?: CheckCanvasOptions,
) => {
  const imageData = await canvas.getImageData();
  return checkImageData(imageData, relPath, opts);
};

type PPMImageData = {
  data: Uint8Array;
  width: number;
  height: number;
};

const createPPM = (image: PPMImageData): string => {
  const { data, width, height } = image;
  let ppm = `P3\n${width} ${height}\n255\n`;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    const r = Math.round(data[i] * a);
    const g = Math.round(data[i + 1] * a);
    const b = Math.round(data[i + 2] * a);
    ppm += `${r} ${g} ${b}\n`;
  }

  return ppm;
};

export const checkPPM = async (
  image: PPMImageData,
  relPath: string,
  opts?: CheckCanvasOptions,
) => {
  const options = { ...defaultCheckCanvasOptions, ...opts };
  const { overwrite, mute, shouldFail } = options;

  const ppm = createPPM(image);
  const p = path.resolve(".", relPath);

  if (fs.existsSync(p) && !overwrite) {
    const ref = fs.readFileSync(p, "utf-8");
    const identical = ref === ppm;

    if (!mute) {
      if (!identical && !shouldFail) {
        fs.writeFileSync(`${p}.test.ppm`, ppm);
      }
      if (shouldFail) {
        expect(identical).toBe(false);
      } else {
        expect(identical).toBe(true);
      }
    }
    return identical ? 0 : 1;
  } else {
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(p, ppm);
  }
  return 0;
};

export const checkImageData = async (
  image: ImageDataLike,
  relPath: string,
  opts?: CheckCanvasOptions,
) => {
  const options = { ...defaultCheckCanvasOptions, ...opts };
  const { overwrite, threshold, includeAA, mute, shouldFail, saveDiff } =
    options;

  const { data, width, height } = image;
  const totalPixels = width * height;

  // Use percentage-based tolerance on CI, otherwise use explicit maxPixelDiff
  const maxPixelDiff = process.env.GITHUB_ACTIONS
    ? Math.max(
        options.maxPixelDiff ?? 0,
        Math.ceil(totalPixels * CI_PIXEL_DIFF_PERCENT),
      )
    : (options.maxPixelDiff ?? 0);

  // Convert data into a Buffer for PNG using Sharp (faster than pngjs)
  const buffer = bufferFromData(data);

  if (buffer.length !== width * height * 4) {
    throw new Error(
      `Unexpected buffer size. Expected ${width * height * 4}, got ${buffer.length}`,
    );
  }

  const png = await sharp(buffer, {
    raw: {
      width,
      height,
      channels: 4,
    },
  })
    .png()
    .toBuffer();
  const p = path.resolve(".", relPath);

  if (fs.existsSync(p) && !overwrite) {
    const ref = fs.readFileSync(p);
    const baseline = await sharp(ref)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const toTest = await sharp(png).raw().toBuffer({ resolveWithObject: true });

    if (
      baseline.info.width !== toTest.info.width ||
      baseline.info.height !== toTest.info.height
    ) {
      throw new Error(
        `Sizes don't match: ${baseline.info.width}x${baseline.info.height} ${toTest.info.width}x${toTest.info.height}`,
      );
    }

    const diffImage = Buffer.alloc(baseline.data.length);

    const diffPixelsCount = pixelmatch(
      baseline.data,
      toTest.data,
      diffImage,
      baseline.info.width,
      baseline.info.height,
      { threshold, includeAA },
    );

    if (!mute) {
      if (diffPixelsCount > maxPixelDiff && !shouldFail) {
        const testPng = await sharp(toTest.data, {
          raw: {
            width: toTest.info.width,
            height: toTest.info.height,
            channels: toTest.info.channels,
          },
        })
          .png()
          .toBuffer();
        fs.writeFileSync(`${p}.test.png`, testPng);
        if (saveDiff) {
          const diffPng = await sharp(diffImage, {
            raw: {
              width: baseline.info.width,
              height: baseline.info.height,
              channels: 4,
            },
          })
            .png()
            .toBuffer();
          fs.writeFileSync(`${p}.diff.png`, diffPng);
        }
      }
      if (shouldFail) {
        expect(diffPixelsCount).not.toBeLessThanOrEqual(maxPixelDiff);
      } else {
        expect(diffPixelsCount).toBeLessThanOrEqual(maxPixelDiff);
      }
    }
    return diffPixelsCount;
  } else {
    // Ensure directory exists
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(p, png);
  }
  return 0;
};
