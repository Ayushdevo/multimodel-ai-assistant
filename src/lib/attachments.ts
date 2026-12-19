export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];

export function validateImage(file: File): void {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('Choose a PNG, JPEG, WebP, HEIC or HEIF image.');
  if (!file.size) throw new Error('The image is empty.');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Images must be 10 MB or smaller.');
}

export function readImage(file: File): Promise<string> {
  validateImage(file);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the image. Please select it again.'));
    reader.onabort = () => reject(new Error('Image reading was cancelled.'));
    reader.onload = () => {
      const result = reader.result;
      // The SDK receives base64 bytes separately from their MIME type. Reject
      // data URLs that do not encode the selected image or are malformed.
      const match = typeof result === 'string' && /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(result);
      if (!match || match[1].toLowerCase() !== file.type.toLowerCase() ||
          match[2].length % 4 !== 0 || match[2].replace(/=+$/, '').length % 4 === 1) {
        reject(new Error('Could not read image data.'));
        return;
      }
      resolve(result);
    };
    reader.readAsDataURL(file);
  });
}

