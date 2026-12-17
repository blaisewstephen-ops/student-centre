import assert from 'node:assert/strict';
import test from 'node:test';
import { Buffer } from 'buffer';

import { inspectAttachment } from '../../src/utils/attachment-mime';

test('recognizes JPEG images for inline display', () => {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00]);

  assert.deepEqual(
    inspectAttachment(bytes, 'photo.jpg', 'image/jpeg'),
    { mimeType: 'image/jpeg', inline: true }
  );
});

test('recognizes PNG images for inline display', () => {
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  assert.deepEqual(
    inspectAttachment(bytes, 'photo.png'),
    { mimeType: 'image/png', inline: true }
  );
});

test('recognizes PDF but does not allow inline display', () => {
  const bytes = Buffer.from('%PDF-1.7');

  assert.deepEqual(
    inspectAttachment(bytes, 'document.pdf', 'application/pdf'),
    { mimeType: 'application/pdf', inline: false }
  );
});

test('does not trust a declared image MIME for unknown bytes', () => {
  const bytes = Buffer.from('<script>not an image</script>');

  assert.deepEqual(
    inspectAttachment(bytes, 'photo.jpg', 'image/jpeg'),
    { mimeType: 'application/octet-stream', inline: false }
  );
});

test('recognizes plain text only when its bytes are safe text', () => {
  const safe = Buffer.from('Student Centre notes\nSecond line');
  const unsafe = Buffer.from([0x00, 0x41, 0x42]);

  assert.deepEqual(
    inspectAttachment(safe, 'notes.txt', 'text/plain'),
    { mimeType: 'text/plain', inline: false }
  );

  assert.deepEqual(
    inspectAttachment(unsafe, 'notes.txt', 'text/plain'),
    { mimeType: 'application/octet-stream', inline: false }
  );
});

test('unknown formats default to non-inline binary content', () => {
  const bytes = Buffer.from([0x01, 0x02, 0x03, 0x04]);

  assert.deepEqual(
    inspectAttachment(bytes, 'unknown.bin'),
    { mimeType: 'application/octet-stream', inline: false }
  );
});
