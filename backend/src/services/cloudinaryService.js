import { v2 as cloudinary } from 'cloudinary';
import { env, isCloudinaryConfigured } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

let configured = false;
let testOverrides = null;

export function setCloudinaryTestOverrides(overrides = null) {
  testOverrides = overrides;
}

function ensureCloudinary() {
  if (!isCloudinaryConfigured() && !testOverrides) {
    throw ApiError.serviceUnavailable(
      'Cloudinary is not configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.',
      'CLOUDINARY_UNCONFIGURED'
    );
  }
  if (!configured && isCloudinaryConfigured()) {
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

export function createSignedUploadParams({ folder, publicId, resourceType = 'auto', deliveryType = 'authenticated', eager = '' }) {
  const sdk = ensureCloudinary();
  const timestamp = Math.floor(Date.now() / 1000);
  const cloudName = env.cloudinary.cloudName || testOverrides?.cloudName || 'demo';
  const apiKey = env.cloudinary.apiKey || testOverrides?.apiKey || 'demo-key';
  const apiSecret = env.cloudinary.apiSecret || testOverrides?.apiSecret || 'demo-secret';

  const paramsToSign = {
    timestamp,
    folder,
    public_id: publicId,
    type: deliveryType,
    ...(eager ? { eager } : {}),
  };

  const signature = sdk.utils.api_sign_request(paramsToSign, apiSecret);

  return {
    cloudName,
    apiKey,
    timestamp,
    signature,
    folder,
    publicId,
    resourceType,
    deliveryType,
    ...(eager ? { eager } : {}),
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`,
  };
}

export function getSignedAuthenticatedUrl({ publicId, resourceType = 'raw', deliveryType = 'authenticated', format = '', expiresInSec = 900, attachment = false }) {
  const sdk = ensureCloudinary();
  const expiresAt = Math.floor(Date.now() / 1000) + expiresInSec;

  if (deliveryType === 'private' || (resourceType === 'raw' && attachment)) {
    return sdk.utils.private_download_url(publicId, format || undefined, {
      resource_type: resourceType,
      type: deliveryType,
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
    ...(attachment && resourceType !== 'raw' ? { flags: 'attachment' } : {}),
    ...(format ? { format } : {}),
  });
}

export function resolveCloudinaryResourceType(mimeType) {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/') || mimeType.startsWith('audio/')) return 'video';
  return 'raw';
}

export async function deleteCloudinaryAsset({ publicId, resourceType = 'raw', deliveryType = 'authenticated' }) {
  if (testOverrides?.destroy) {
    return testOverrides.destroy({ publicId, resourceType, deliveryType });
  }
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
