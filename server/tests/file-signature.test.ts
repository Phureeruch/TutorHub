import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  matchesMimeSignature,
  validateAttachmentContent,
} from '../src/utils/file-signature.js';

const VALID_PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_GIF = Buffer.from('GIF89a\x01\x00\x01\x00');
const VALID_WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x04, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from('VP8 '),
]);
const VALID_OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
const VALID_ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
const VALID_TEXT = Buffer.from('Lesson notes for chapter 1.\n', 'utf8');
const FAKE_EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
const FAKE_HTML = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');

describe('file signature validation', () => {
  it('accepts valid content matching declared MIME type and extension', () => {
    assert.deepEqual(validateAttachmentContent('slides.pdf', 'application/pdf', VALID_PDF), {
      valid: true,
    });
    assert.deepEqual(validateAttachmentContent('diagram.png', 'image/png', VALID_PNG), {
      valid: true,
    });
    assert.deepEqual(validateAttachmentContent('photo.jpg', 'image/jpeg', VALID_JPEG), {
      valid: true,
    });
    assert.deepEqual(validateAttachmentContent('anim.gif', 'image/gif', VALID_GIF), {
      valid: true,
    });
    assert.deepEqual(validateAttachmentContent('img.webp', 'image/webp', VALID_WEBP), {
      valid: true,
    });
    assert.deepEqual(validateAttachmentContent('doc.doc', 'application/msword', VALID_OLE), {
      valid: true,
    });
    assert.deepEqual(
      validateAttachmentContent(
        'deck.pptx',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        VALID_ZIP,
      ),
      { valid: true },
    );
    assert.deepEqual(validateAttachmentContent('notes.txt', 'text/plain', VALID_TEXT), {
      valid: true,
    });
  });

  it('rejects spoofed files whose content does not match the declared MIME type', () => {
    const htmlAsPdf = validateAttachmentContent('fake.pdf', 'application/pdf', FAKE_HTML);
    assert.equal(htmlAsPdf.valid, false);

    const exeAsPng = validateAttachmentContent('payload.png', 'image/png', FAKE_EXE);
    assert.equal(exeAsPng.valid, false);

    const textAsJpeg = validateAttachmentContent('not-a-photo.jpg', 'image/jpeg', VALID_TEXT);
    assert.equal(textAsJpeg.valid, false);

    const pngAsPdf = validateAttachmentContent('image.pdf', 'application/pdf', VALID_PNG);
    assert.equal(pngAsPdf.valid, false);

    const exeAsTxt = validateAttachmentContent('run.txt', 'text/plain', FAKE_EXE);
    assert.equal(exeAsTxt.valid, false);
  });

  it('rejects mismatched file extension and declared MIME type even if content matches MIME', () => {
    const pngNamedPdf = validateAttachmentContent('image.pdf', 'image/png', VALID_PNG);
    assert.equal(pngNamedPdf.valid, false);

    const pdfNamedTxt = validateAttachmentContent('file.txt', 'application/pdf', VALID_PDF);
    assert.equal(pdfNamedTxt.valid, false);
  });

  it('rejects empty buffers, invalid UTF-8 text, and unsupported MIME types', () => {
    assert.equal(matchesMimeSignature(Buffer.alloc(0), 'text/plain'), false);
    const invalidUtf8 = Buffer.from([0xff, 0xfe, 0xfd, 0x80]);
    assert.equal(validateAttachmentContent('binary.txt', 'text/plain', invalidUtf8).valid, false);
    assert.equal(matchesMimeSignature(VALID_PDF, 'application/x-msdownload'), false);
  });
});
