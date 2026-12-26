import { stripWebpMetadataChunks } from "./exif";

export const DISPLAY_VARIANT_TIERS = ["480", "960", "1200", "1600"] as const;
export type DisplayVariantTier = (typeof DISPLAY_VARIANT_TIERS)[number];
export const DEFAULT_DISPLAY_VARIANT_TIER: DisplayVariantTier = "960";

export const TIER_MAX_WIDTHS: Record<DisplayVariantTier, number> = {
  "480": 480,
  "960": 960,
  "1200": 1200,
  "1600": 1600,
};

export interface ImageDimensions {
  format: string;
  width: number;
  height: number;
}

export interface GeneratedWebpVariant {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface ImageProcessor {
  inspect(bytes: Uint8Array): Promise<ImageDimensions>;
  toWebpVariant(
    bytes: Uint8Array,
    options: { maxWidth: number; animated?: boolean },
  ): Promise<GeneratedWebpVariant>;
}

function bytesToStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

export class CloudflareImageProcessor implements ImageProcessor {
  constructor(private readonly images: ImagesBinding) {}

  async inspect(bytes: Uint8Array): Promise<ImageDimensions> {
    const info = await this.images.info(bytesToStream(bytes));
    if (!("width" in info) || info.width <= 0 || info.height <= 0) {
      throw new Error("Unsupported or non-bitmap image dimensions");
    }
    return {
      format: info.format,
      width: info.width,
      height: info.height,
    };
  }

  async toWebpVariant(
    bytes: Uint8Array,
    options: { maxWidth: number; animated?: boolean },
  ): Promise<GeneratedWebpVariant> {
    const result = await this.images
      .input(bytesToStream(bytes))
      .transform({ width: options.maxWidth, fit: "scale-down" })
      .output({
        format: "image/webp",
        quality: 75,
        ...(options.animated ? { anim: true } : {}),
      });
    const rawWebp = new Uint8Array(await result.response().arrayBuffer());
    const cleanWebp = stripWebpMetadataChunks(rawWebp);
    const outInfo = await this.inspect(cleanWebp);
    return {
      bytes: cleanWebp,
      width: outInfo.width,
      height: outInfo.height,
    };
  }
}
