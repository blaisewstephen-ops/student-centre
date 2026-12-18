import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadLegacyFocusAttachment } from '../../src/services/legacy-focus-download';

function responseMock() {
  const result: any = { statusCode: 200, body: undefined };
  result.status = (code: number) => {
    result.statusCode = code;
    return result;
  };
  result.json = (body: unknown) => {
    result.body = body;
    return result;
  };
  return result;
}

test('shared legacy download handler returns 503 when no platform adapter is registered', async () => {
  const response = responseMock();

  await downloadLegacyFocusAttachment({
    filename: 'legacy.pdf',
    downloadName: 'legacy.pdf',
  }, response as any);

  assert.equal(response.statusCode, 503);
  assert.equal(
    response.body.message,
    'This legacy attachment is unavailable on this hosting platform.'
  );
});
