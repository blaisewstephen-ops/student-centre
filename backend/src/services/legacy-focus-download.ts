import type { Response } from 'express';

export interface LegacyFocusDownloadRequest {
  filename: string;
  downloadName: string;
  mimeType?: string;
}

export type LegacyFocusDownloadHandler = (
  request: LegacyFocusDownloadRequest,
  response: Response
) => Promise<unknown>;

let handler: LegacyFocusDownloadHandler = async (_request, response) =>
  response.status(503).json({
    message: 'This legacy attachment is unavailable on this hosting platform.',
  });

export function registerLegacyFocusDownloadHandler(
  nextHandler: LegacyFocusDownloadHandler
): void {
  handler = nextHandler;
}

export function downloadLegacyFocusAttachment(
  request: LegacyFocusDownloadRequest,
  response: Response
): Promise<unknown> {
  return handler(request, response);
}
