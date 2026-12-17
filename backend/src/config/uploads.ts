import fs from 'fs';
import path from 'path';

// Resolves to backend/uploads in both src and compiled dist layouts.
export const UPLOADS_DIR = path.resolve(__dirname, '../../uploads');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
