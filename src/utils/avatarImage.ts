export const AVATAR_SIZE = 512;
export const AVATAR_JPEG_QUALITY = 0.85;

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const INVALID_IMAGE_FILE_ERROR =
  'File yang dipilih bukan gambar. Silakan pilih file foto (JPG, PNG, atau WebP) dari galeri.';
const READ_IMAGE_ERROR =
  'Gagal membaca file gambar. Pastikan file tidak rusak dan coba pilih foto lain.';

export interface LoadedAvatarImage {
  image: HTMLImageElement;
  objectUrl: string;
  width: number;
  height: number;
}

export interface AvatarCropTransform {
  offsetX: number;
  offsetY: number;
  zoom: number;
  viewportSize: number;
}

export interface AvatarCropMetrics {
  baseScale: number;
  effectiveScale: number;
  baseWidth: number;
  baseHeight: number;
  displayWidth: number;
  displayHeight: number;
  maxOffsetX: number;
  maxOffsetY: number;
}

/**
 * Computes cover-fit image dimensions and pan boundaries for a square crop viewport.
 */
export function getAvatarCropMetrics(
  naturalWidth: number,
  naturalHeight: number,
  viewportSize: number,
  zoom: number,
): AvatarCropMetrics {
  const safeZoom = Math.max(1, zoom);
  const baseScale = Math.max(
    viewportSize / naturalWidth,
    viewportSize / naturalHeight,
  );
  const effectiveScale = baseScale * safeZoom;
  const baseWidth = naturalWidth * baseScale;
  const baseHeight = naturalHeight * baseScale;
  const displayWidth = baseWidth * safeZoom;
  const displayHeight = baseHeight * safeZoom;
  const maxOffsetX = Math.max(0, (displayWidth - viewportSize) / 2);
  const maxOffsetY = Math.max(0, (displayHeight - viewportSize) / 2);

  return {
    baseScale,
    effectiveScale,
    baseWidth,
    baseHeight,
    displayWidth,
    displayHeight,
    maxOffsetX,
    maxOffsetY,
  };
}

/**
 * Clamps drag offsets so the image always covers the entire crop frame.
 */
export function clampAvatarOffset(
  offsetX: number,
  offsetY: number,
  maxOffsetX: number,
  maxOffsetY: number,
): { offsetX: number; offsetY: number } {
  return {
    offsetX: Math.min(maxOffsetX, Math.max(-maxOffsetX, offsetX)),
    offsetY: Math.min(maxOffsetY, Math.max(-maxOffsetY, offsetY)),
  };
}

/**
 * Validates and loads an uploaded image file into an HTMLImageElement and object URL.
 * The caller owns the returned objectUrl and should revoke it once no longer needed.
 */
export function loadAvatarImageFile(file: File): Promise<LoadedAvatarImage> {
  const isImageMime = file.type.startsWith('image/');
  const isFallbackImageExt =
    !file.type && IMAGE_EXTENSION_RE.test(file.name);

  if (!isImageMime && !isFallbackImageExt) {
    return Promise.reject(new Error(INVALID_IMAGE_FILE_ERROR));
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(READ_IMAGE_ERROR));
        return;
      }

      resolve({
        image: img,
        objectUrl,
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(READ_IMAGE_ERROR));
    };

    img.src = objectUrl;
  });
}

/**
 * Renders the exact visible crop region onto a 512x512 white-backed HTML5 Canvas
 * and exports a compressed JPEG data URL (quality 0.85).
 */
export function cropAvatarToDataUrl(
  image: HTMLImageElement,
  transform: AvatarCropTransform,
): string {
  if (
    image.naturalWidth <= 0 ||
    image.naturalHeight <= 0 ||
    transform.viewportSize <= 0
  ) {
    throw new Error(READ_IMAGE_ERROR);
  }

  const metrics = getAvatarCropMetrics(
    image.naturalWidth,
    image.naturalHeight,
    transform.viewportSize,
    transform.zoom,
  );
  const clamped = clampAvatarOffset(
    transform.offsetX,
    transform.offsetY,
    metrics.maxOffsetX,
    metrics.maxOffsetY,
  );

  const imgLeft =
    (transform.viewportSize - metrics.displayWidth) / 2 + clamped.offsetX;
  const imgTop =
    (transform.viewportSize - metrics.displayHeight) / 2 + clamped.offsetY;
  const scaleToOutput = AVATAR_SIZE / transform.viewportSize;

  const dx = imgLeft * scaleToOutput;
  const dy = imgTop * scaleToOutput;
  const dw = metrics.displayWidth * scaleToOutput;
  const dh = metrics.displayHeight * scaleToOutput;

  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error(READ_IMAGE_ERROR);
  }

  // Fill white canvas first so transparent PNG/WebP areas do not turn black in JPEG
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, dx, dy, dw, dh);

  const dataUrl = canvas.toDataURL('image/jpeg', AVATAR_JPEG_QUALITY);
  if (!dataUrl.startsWith('data:image/jpeg')) {
    throw new Error(READ_IMAGE_ERROR);
  }

  return dataUrl;
}

/**
 * Validates an uploaded image file, center-crops it to a square,
 * resizes to 512x512 via HTML5 Canvas, and returns a compressed JPEG data URL.
 */
export async function processAvatarFile(file: File): Promise<string> {
  const loaded = await loadAvatarImageFile(file);
  try {
    return cropAvatarToDataUrl(loaded.image, {
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
      viewportSize: AVATAR_SIZE,
    });
  } finally {
    URL.revokeObjectURL(loaded.objectUrl);
  }
}
