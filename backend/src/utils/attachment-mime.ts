import { Buffer } from 'buffer';

export interface AttachmentInspection {
  mimeType: string;
  inline: boolean;
}

const INLINE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'video/mp4',
  'video/webm',
  'video/ogg',
]);

export function inspectAttachment(
  bytes: Buffer,
  originalName: string,
  declaredMime = '',
): AttachmentInspection {
  const name = originalName.toLowerCase();
  const declared = declaredMime.split(';')[0].trim().toLowerCase();
  let mimeType = 'application/octet-stream';

  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    mimeType = 'image/jpeg';
  } else if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    mimeType = 'image/png';
  } else if (bytes.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/)) {
    mimeType = 'image/gif';
  } else if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    mimeType = 'image/webp';
  } else if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 4, 8) === 'ftyp'
  ) {
    const brands = bytes.toString('ascii', 8, Math.min(bytes.length, 40));
    if (/\b(avif|avis)\b/.test(brands)) {
      mimeType = 'image/avif';
    } else if (
      name.endsWith('.m4a') ||
      declared === 'audio/mp4' ||
      declared === 'audio/m4a'
    ) {
      mimeType = 'audio/mp4';
    } else {
      mimeType = 'video/mp4';
    }
  } else if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WAVE'
  ) {
    mimeType = 'audio/wav';
  } else if (bytes.subarray(0, 3).toString('ascii') === 'ID3') {
    mimeType = 'audio/mpeg';
  } else if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1] & 0xe0) === 0xe0
  ) {
    mimeType = 'audio/mpeg';
  } else if (bytes.subarray(0, 4).toString('ascii') === 'OggS') {
    mimeType = 'audio/ogg';
  } else if (
    bytes.length >= 4 &&
    bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
  ) {
    mimeType = declared === 'audio/webm' ? 'audio/webm' : 'video/webm';
  } else if (
    bytes.length >= 5 &&
    bytes.subarray(0, 5).toString('ascii') === '%PDF-'
  ) {
    mimeType = 'application/pdf';
  } else if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04 &&
    name.endsWith('.docx') &&
    declared === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  } else if (
    declared === 'text/plain' &&
    !bytes.includes(0) &&
    !bytes.toString('utf8').includes('\ufffd') &&
    [...bytes].every((value) =>
      value === 9 || value === 10 || value === 13 || value >= 32
    )
  ) {
    mimeType = 'text/plain';
  }

  return {
    mimeType,
    inline: INLINE_TYPES.has(mimeType),
  };
}
