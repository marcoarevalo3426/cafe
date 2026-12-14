import { AppError, assert } from "./domain";
import {
  BANNER_STORED_HEIGHT,
  BANNER_MAX_DIMENSION,
  BANNER_UPLOAD_BYTES,
  BANNER_STORED_BYTES,
} from "../src/cafe-banner";

function dimensions(width: number | undefined, height: number | undefined) {
  assert(
    width &&
      height &&
      width <= BANNER_MAX_DIMENSION &&
      height <= BANNER_MAX_DIMENSION,
    "Choose a banner no larger than 2000px on either side.",
  );
}

export async function prepareCafeBanner(value: unknown) {
  assert(typeof value === "string", "Choose a banner image.");
  assert(
    value.length <= Math.ceil(BANNER_UPLOAD_BYTES / 3) * 4 + 80,
    "Choose a banner smaller than 4 MB.",
    413,
  );
  const match =
    /^data:image\/(webp|jpe?g|png|heic|heif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      value,
    );
  assert(match, "Choose a WebP, JPEG, JPG, HEIC or PNG image.");
  const input = Buffer.from(match[2], "base64");
  assert(
    input.length && input.length <= BANNER_UPLOAD_BYTES,
    "Choose a banner smaller than 4 MB.",
    413,
  );
  assert(
    input.toString("base64") === match[2],
    "This banner image could not be read.",
  );
  try {
    const { default: sharp } = await import("sharp");
    let image: import("sharp").Sharp;
    let width: number;
    let height: number;
    if (["heic", "heif"].includes(match[1])) {
      const { default: decode } = await import("heic-decode");
      const images = await decode.all({ buffer: input });
      try {
        const first = images[0];
        assert(first, "This HEIC image could not be read.");
        dimensions(first.width, first.height);
        const decoded = await first.decode();
        width = decoded.width;
        height = decoded.height;
        image = sharp(Buffer.from(decoded.data), {
          raw: { width, height, channels: 4 },
        });
      } finally {
        images.dispose();
      }
    } else {
      image = sharp(input, {
        limitInputPixels: BANNER_MAX_DIMENSION ** 2,
        failOn: "warning",
      });
      const metadata = await image.metadata();
      assert(
        ["jpeg", "png", "webp"].includes(metadata.format ?? ""),
        "Choose a WebP, JPEG, JPG, HEIC or PNG image.",
      );
      assert(
        (metadata.pages ?? 1) === 1,
        "Choose a still banner image, not an animation.",
      );
      dimensions(metadata.width, metadata.height);
      const rotated = [5, 6, 7, 8].includes(metadata.orientation ?? 1);
      width = (rotated ? metadata.height : metadata.width)!;
      height = (rotated ? metadata.width : metadata.height)!;
      image = image.rotate();
    }
    const targetWidth = Math.max(
      1,
      Math.min(
        BANNER_MAX_DIMENSION,
        Math.round((width * BANNER_STORED_HEIGHT) / height),
      ),
    );
    const resized = image.resize(targetWidth, BANNER_STORED_HEIGHT, {
      fit: "cover",
      position: "centre",
    });
    let output = await resized
      .clone()
      .webp({ quality: 80, effort: 4 })
      .toBuffer();
    if (output.length > BANNER_STORED_BYTES)
      output = await resized.webp({ quality: 45, effort: 6 }).toBuffer();
    assert(
      output.length <= BANNER_STORED_BYTES,
      "This banner could not be reduced enough. Choose a simpler image.",
    );
    return {
      image: `data:image/webp;base64,${output.toString("base64")}`,
      width: targetWidth,
      height: BANNER_STORED_HEIGHT,
      bytes: output.length,
      originalBytes: input.length,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      "This banner image could not be read. Choose a valid WebP, JPEG, JPG, HEIC or PNG image up to 2000px.",
    );
  }
}
