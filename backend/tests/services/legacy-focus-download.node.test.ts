import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'fs';
import path from 'path';
import { UPLOADS_DIR } from '../../src/config/uploads';
import { downloadLegacyFocusAttachment } from '../../src/services/legacy-focus-download';
import '../../src/services/legacy-focus-download.node';

function responseMock() {
  const result: any = {
    statusCode: 200,
    body: undefined,
    headers: {},
    downloaded: undefined,
  };
  result.status = (code: number) => {
    result.statusCode = code;
    return result;
  };
  result.json = (body: unknown) => {
    result.body = body;
    return result;
  };
  result.setHeader = (name: string, value: string) => {
    result.headers[name] = value;
    return result;
  };
  result.download = (file: string, name: string) => {
    result.downloaded = { file, name };
    return result;
  };
  return result;
}

test('Node adapter serves an existing legacy upload with its safe download name and MIME type', async (t) => {
  t.mock.method(fs.promises, 'stat', async () => ({
    isFile: () => true,
  }) as any);

  const response = responseMock();

  await downloadLegacyFocusAttachment({
    filename: 'legacy.pdf',
    downloadName: 'course-notes.pdf',
    mimeType: 'application/pdf',
  }, response as any);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.downloaded, {
    file: path.resolve(UPLOADS_DIR, 'legacy.pdf'),
    name: 'course-notes.pdf',
  });
  assert.equal(response.headers['Content-Type'], 'application/pdf');
});

test('Node adapter rejects an unsafe filename before accessing the filesystem', async (t) => {
  let statCalled = false;

  t.mock.method(fs.promises, 'stat', async () => {
    statCalled = true;
    throw new Error('Filesystem must not be accessed');
  });

  const response = responseMock();

  await downloadLegacyFocusAttachment({
    filename: '../private.pdf',
    downloadName: 'private.pdf',
  }, response as any);

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, 'Invalid attachment filename.');
  assert.equal(statCalled, false);
});

test('Node adapter returns 404 when a legacy upload does not exist', async (t) => {
  t.mock.method(fs.promises, 'stat', async () => {
    throw new Error('ENOENT');
  });

  const response = responseMock();

  await downloadLegacyFocusAttachment({
    filename: 'missing.pdf',
    downloadName: 'missing.pdf',
  }, response as any);

  assert.equal(response.statusCode, 404);
  assert.equal(
    response.body.message,
    'The attachment file is unavailable.'
  );
});
