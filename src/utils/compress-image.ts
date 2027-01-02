const MAX_DIMENSION = 1600; // Max width or height in pixels
export const MAX_FILE_SIZE = 2 * 1024 * 1024; // 2MB after compression
const QUALITY = 0.82; // WebP quality

/**
 * Compress an image client-side using canvas.
 * Resizes to MAX_DIMENSION, converts to WebP, targets under MAX_FILE_SIZE.
 */
export async function compressImage(file: File): Promise<{ blob: Blob; name: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);

      let { width, height } = img;

      // Scale down if larger than max dimension
      if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
        if (width > height) {
          height = Math.round(height * (MAX_DIMENSION / width));
          width = MAX_DIMENSION;
        } else {
          width = Math.round(width * (MAX_DIMENSION / height));
          height = MAX_DIMENSION;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('Canvas not supported')); return; }

      ctx.drawImage(img, 0, 0, width, height);

      // Try WebP first, fall back to JPEG
      canvas.toBlob(
        (blob) => {
          if (!blob) { reject(new Error('Compression failed')); return; }

          // If still too large, reduce quality further
          if (blob.size > MAX_FILE_SIZE) {
            canvas.toBlob(
              (smallerBlob) => {
                if (!smallerBlob) { reject(new Error('Compression failed')); return; }
                const ext = smallerBlob.type === 'image/webp' ? 'webp' : 'jpg';
                const name = file.name.replace(/\.[^.]+$/, '') + '.' + ext;
                resolve({ blob: smallerBlob, name });
              },
              'image/webp',
              0.6,
            );
          } else {
            const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
            const name = file.name.replace(/\.[^.]+$/, '') + '.' + ext;
            resolve({ blob, name });
          }
        },
        'image/webp',
        QUALITY,
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image'));
    };

    img.src = url;
  });
}
