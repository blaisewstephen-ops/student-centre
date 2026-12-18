import fs from 'fs';
import path from 'path';
import type { Response } from 'express';
import { UPLOADS_DIR } from '../config/uploads';
import {
  registerLegacyFocusDownloadHandler,
  type LegacyFocusDownloadRequest,
} from './legacy-focus-download';

async function downloadFromNode(
  request: LegacyFocusDownloadRequest,
  response: Response
): Promise<unknown> {
  const filename = request.filename;

  if (!filename || path.basename(filename) !== filename ||
      filename.includes('..') || filename.includes('\\')) {
    return response.status(400).json({ message: 'Invalid attachment filename.' });
  }

  const uploadDirectory = path.resolve(UPLOADS_DIR);
  const filePath = path.resolve(uploadDirectory, filename);

  if (!filePath.startsWith(uploadDirectory + path.sep)) {
    return response.status(400).json({ message: 'Invalid attachment path.' });
  }

  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return response.status(404).json({
      message: 'The attachment file is unavailable.',
    });
  }

  if (!stat.isFile()) {
    return response.status(404).json({
      message: 'The attachment file is unavailable.',
    });
  }

  if (request.mimeType) {
    response.setHeader('Content-Type', request.mimeType);
  }

  return response.download(filePath, request.downloadName);
}

registerLegacyFocusDownloadHandler(downloadFromNode);
