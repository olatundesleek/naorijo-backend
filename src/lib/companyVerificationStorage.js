import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

let s3;

function s3Client() {
  if (!env.AWS_REGION || !env.AWS_S3_BUCKET) {
    throw new AppError(503, 'DOCUMENT_STORAGE_UNAVAILABLE', 'Private document storage is not configured');
  }
  if (!s3) s3 = new S3Client({ region: env.AWS_REGION });
  return s3;
}

function cloudinaryConfigured() {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}

function configureCloudinary() {
  if (!cloudinaryConfigured()) {
    throw new AppError(503, 'DOCUMENT_STORAGE_UNAVAILABLE', 'Private document storage is not configured');
  }
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET
  });
}

function storageProvider() {
  return env.PRODUCT_IMAGE_STORAGE_PROVIDER;
}

export async function uploadCompanyVerificationDocument({ companyId, buffer, contentType, extension }) {
  const provider = storageProvider();
  const key = `company-kyb/${companyId}/${randomUUID()}.${extension}`;
  try {
    if (provider === 'S3') {
      await s3Client().send(new PutObjectCommand({
        Bucket: env.AWS_S3_BUCKET,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        ContentDisposition: 'attachment',
        CacheControl: 'private, no-store',
        ServerSideEncryption: 'AES256'
      }));
    } else {
      configureCloudinary();
      await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
          public_id: key,
          resource_type: 'raw',
          type: 'private',
          overwrite: false,
          format: extension
        }, (error, result) => {
          if (error) return reject(error);
          if (!result?.public_id) return reject(new Error('Cloudinary returned incomplete document metadata'));
          resolve();
        });
        stream.end(buffer);
      });
    }
    return `${provider.toLowerCase()}://${key}`;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error(`Company verification document upload failed using ${provider}:`, error.message);
    throw new AppError(503, 'DOCUMENT_UPLOAD_FAILED', 'A verification document could not be uploaded');
  }
}

function parseReference(reference) {
  const match = /^(s3|cloudinary):\/\/(.+)$/.exec(reference);
  if (!match) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Verification document was not found');
  return { provider: match[1].toUpperCase(), key: match[2] };
}

export async function openCompanyVerificationDocument(reference) {
  const { provider, key } = parseReference(reference);
  if (provider === 'S3') {
    const response = await s3Client().send(new GetObjectCommand({
      Bucket: env.AWS_S3_BUCKET,
      Key: key
    }));
    return { stream: response.Body, contentType: response.ContentType ?? 'application/octet-stream' };
  }

  configureCloudinary();
  const extension = key.split('.').pop();
  const url = cloudinary.utils.private_download_url(key, extension, {
    resource_type: 'raw',
    type: 'private',
    expires_at: Math.floor(Date.now() / 1000) + 300,
    attachment: true
  });
  return { redirectUrl: url };
}

export async function deleteCompanyVerificationDocument(reference) {
  const { provider, key } = parseReference(reference);
  try {
    if (provider === 'S3') {
      await s3Client().send(new DeleteObjectCommand({ Bucket: env.AWS_S3_BUCKET, Key: key }));
      return;
    }
    configureCloudinary();
    const result = await cloudinary.uploader.destroy(key, { resource_type: 'raw', type: 'private' });
    if (!['ok', 'not found'].includes(result.result)) throw new Error('Cloudinary did not delete the verification document');
  } catch (error) {
    console.error('Could not remove a verification document after a failed submission:', error.message);
  }
}
