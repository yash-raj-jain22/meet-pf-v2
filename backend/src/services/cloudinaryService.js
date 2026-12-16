import { v2 as cloudinary } from 'cloudinary';
import { env, isCloudinaryConfigured } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

let configured = false;

function ensureCloudinary() {
  if (!isCloudinaryConfigured()) {
    throw ApiError.serviceUnavailable(
      'Cloudinary is not configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.',
      'CLOUDINARY_UNCONFIGURED'
    );
  }
  if (!configured) {
    cloudinary.config({
      cloud_name: env.cloudinary.cloudName,
      api_key: env.cloudinary.apiKey,
      api_secret: env.cloudinary.apiSecret,
      secure: true,
    });
    configured = true;
  }
  return cloudinary;
}

export function resolveCloudinaryResourceType(mimeType) {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/') || mimeType.startsWith('audio/')) return 'video';
  return 'raw';
}

export function createSignedUploadParams({ folder, publicId, resourceType = 'auto', deliveryType = 'authenticated' }) {
  const sdk = ensureCloudinary();
  const timestamp = Math.floor(Date.now() / 1000);
  const paramsToSign = {
    timestamp,
    folder,
    public_id: publicId,
    type: deliveryType,
  };

  const signature = sdk.utils.api_sign_request(paramsToSign, env.cloudinary.apiSecret);

  return {
    cloudName: env.cloudinary.cloudName,
    apiKey: env.cloudinary.apiKey,
    timestamp,
    signature,
    folder,
    publicId,
    resourceType,
    deliveryType,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.cloudinary.cloudName}/${resourceType}/upload`,
  };
}

export function getSignedAuthenticatedUrl({ publicId, resourceType = 'raw', deliveryType = 'authenticated', format = '', expiresInSec = 900, attachment = false }) {
  const sdk = ensureCloudinary();
  const expiresAt = Math.floor(Date.now() / 1000) + expiresInSec;

  if (deliveryType === 'private') {
    return sdk.utils.private_download_url(publicId, format || undefined, {
      resource_type: resourceType,
      type: 'private',
      expires_at: expiresAt,
      attachment,
    });
  }

  return sdk.url(publicId, {
    resource_type: resourceType,
    type: 'authenticated',
    sign_url: true,
    secure: true,
    expires_at: expiresAt,
    ...(attachment ? { flags: 'attachment' } : {}),
    ...(format ? { format } : {}),
  });
}

export async function deleteCloudinaryAsset({ publicId, resourceType = 'raw', deliveryType = 'authenticated' }) {
  if (!isCloudinaryConfigured() || !publicId) return null;
  const sdk = ensureCloudinary();
  return sdk.uploader.destroy(publicId, {
    resource_type: resourceType,
    type: deliveryType,
    invalidate: true,
  });
}

export async function uploadRemoteFileToCloudinary({ url, folder, publicId, resourceType = 'video', deliveryType = 'authenticated' }) {
  const sdk = ensureCloudinary();
  return sdk.uploader.upload(url, {
    folder,
    public_id: publicId,
    resource_type: resourceType,
    type: deliveryType,
    overwrite: true,
  });
}
