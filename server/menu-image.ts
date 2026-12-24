import { AppError, assert } from "./domain";
import { MENU_IMAGE_UPLOAD_BYTES, MENU_IMAGE_STORED_BYTES } from "../src/tiers";

export async function prepareMenuImage(value: unknown) {
  assert(typeof value === "string", "Choose a menu image.");
  assert(
    value.length <= Math.ceil(MENU_IMAGE_UPLOAD_BYTES / 3) * 4 + 80,
    "Choose an image no larger than 8 MB.",
    413,
  );
  const match =
    /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  assert(match, "Choose a PNG, JPEG or WebP menu image.");
  const input = Buffer.from(match[2], "base64");
  assert(
    input.length > 0 && input.length <= MENU_IMAGE_UPLOAD_BYTES,
    "Choose an image no larger than 8 MB.",
    413,
  );
  assert(
    input.toString("base64") === match[2],
    "This menu image could not be read.",
  );
  try {
    const { default: sharp } = await import("sharp");
    const image = sharp(input, {
      limitInputPixels: 40000000,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    assert(
      ["png", "jpeg", "webp"].includes(metadata.format ?? "") &&
        (metadata.pages ?? 1) === 1,
      "Choose a still PNG, JPEG or WebP image.",
    );
    const resized = image
      .rotate()
      .resize({
        width: 2000,
        height: 2000,
        fit: "inside",
        withoutEnlargement: true,
      });
    let output = await resized.clone().webp({ quality: 85 }).toBuffer();
    if (output.length > MENU_IMAGE_STORED_BYTES)
      output = await resized.clone().webp({ quality: 60 }).toBuffer();
    if (output.length > MENU_IMAGE_STORED_BYTES)
      output = await image
        .rotate()
        .resize({
          width: 1000,
          height: 1000,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 50 })
        .toBuffer();
    assert(
      output.length <= MENU_IMAGE_STORED_BYTES,
      "This image could not be reduced to 1 MB. Choose a smaller image.",
    );
    return {
      image: `data:image/webp;base64,${output.toString("base64")}`,
      bytes: output.length,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      "This menu image could not be read. Choose a valid PNG, JPEG or WebP image.",
    );
  }
}
