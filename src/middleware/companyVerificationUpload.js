import multer from 'multer';
import { AppError } from './errorHandler.js';

const fields = [
  { name: 'cacCertificate', maxCount: 1 },
  { name: 'memorandumArticles', maxCount: 1 },
  { name: 'cacStatusReport', maxCount: 1 },
  { name: 'authorizationLetter', maxCount: 1 },
  { name: 'boardResolution', maxCount: 1 }
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: fields.length, fields: 4 }
}).fields(fields);

export function uploadCompanyVerificationDocuments(req, _res, next) {
  upload(req, _res, (error) => {
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return next(new AppError(status, 'INVALID_KYB_UPLOAD', 'Provide up to five KYB documents, each no larger than 10 MB'));
    }
    if (error) return next(error);
    next();
  });
}
