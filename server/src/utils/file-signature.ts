import path from 'node:path';

const PDF_SIGNATURE = Buffer.from('%PDF-');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const GIF87A_SIGNATURE = Buffer.from('GIF87a');
const GIF89A_SIGNATURE = Buffer.from('GIF89a');
const RIFF_SIGNATURE = Buffer.from('RIFF');
const WEBP_SIGNATURE = Buffer.from('WEBP');
const OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.txt': 'text/plain',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

function startsWith(buffer: Buffer, signature: Buffer): boolean {
  return buffer.byteLength >= signature.byteLength && buffer.subarray(0, signature.byteLength).equals(signature);
}

function isPlainTextBuffer(buffer: Buffer): boolean {
  if (buffer.byteLength === 0) return false;
  // Reject NUL bytes (common in binary executables, PDFs, images, archives).
  if (buffer.includes(0x00)) return false;
  // Reject common binary signatures disguised as .txt.
  if (
    startsWith(buffer, PDF_SIGNATURE) ||
    startsWith(buffer, PNG_SIGNATURE) ||
    startsWith(buffer, JPEG_SIGNATURE) ||
    startsWith(buffer, GIF87A_SIGNATURE) ||
    startsWith(buffer, GIF89A_SIGNATURE) ||
    startsWith(buffer, OLE_SIGNATURE) ||
    startsWith(buffer, ZIP_SIGNATURE) ||
    (buffer.byteLength >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) // MZ executable
  ) {
    return false;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return false;
  }
  return true;
}

/**
 * Checks whether the raw file bytes match the claimed MIME type.
 */
export function matchesMimeSignature(content: Buffer, mimeType: string): boolean {
  switch (mimeType) {
    case 'application/pdf':
      return startsWith(content, PDF_SIGNATURE);
    case 'image/png':
      return startsWith(content, PNG_SIGNATURE);
    case 'image/jpeg':
      return startsWith(content, JPEG_SIGNATURE);
    case 'image/gif':
      return startsWith(content, GIF87A_SIGNATURE) || startsWith(content, GIF89A_SIGNATURE);
    case 'image/webp':
      return (
        content.byteLength >= 12 &&
        startsWith(content, RIFF_SIGNATURE) &&
        content.subarray(8, 12).equals(WEBP_SIGNATURE)
      );
    case 'application/msword':
    case 'application/vnd.ms-powerpoint':
      return startsWith(content, OLE_SIGNATURE);
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
      return startsWith(content, ZIP_SIGNATURE);
    case 'text/plain':
      return isPlainTextBuffer(content);
    default:
      return false;
  }
}

/**
 * Validates that a file's extension (when present and recognized) and actual
 * magic bytes agree with the resolved MIME type.
 */
export function validateAttachmentContent(
  fileName: string,
  mimeType: string,
  content: Buffer,
): { valid: true } | { valid: false; reason: string } {
  const ext = path.extname(fileName.trim().toLowerCase());
  const expectedMimeForExt = EXTENSION_MIME_MAP[ext];
  if (expectedMimeForExt && expectedMimeForExt !== mimeType) {
    return {
      valid: false,
      reason: `${fileName}: file extension does not match declared file type.`,
    };
  }

  if (!matchesMimeSignature(content, mimeType)) {
    return {
      valid: false,
      reason: `${fileName}: file content does not match the declared file type.`,
    };
  }

  return { valid: true };
}
