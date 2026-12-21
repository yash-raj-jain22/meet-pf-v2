import React, { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Trash2, Upload, ZoomIn } from 'lucide-react';
import { toast } from 'sonner';
import { usersApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { UserAvatar } from '@/components/ui/UserAvatar';

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 5 * 1024 * 1024;

export function AvatarUploaderCard({ user, onUserUpdated }) {
  const fileInputRef = useRef(null);
  const canvasRef = useRef(null);

  const [dragActive, setDragActive] = useState(false);
  const [sourceImg, setSourceImg] = useState(null);
  const [selectedFileMeta, setSelectedFileMeta] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);

  const handleFile = (file) => {
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      toast.error('Please upload a JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error('Avatar image must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        setSourceImg(img);
        setSelectedFileMeta({ mimeType: file.type, sizeBytes: file.size });
        setZoom(1);
        setOffsetX(0);
        setOffsetY(0);
      };
      img.onerror = () => toast.error('Could not decode selected image.');
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceImg) return;
    const ctx = canvas.getContext('2d');
    const size = 240;
    canvas.width = size;
    canvas.height = size;

    ctx.clearRect(0, 0, size, size);
    const minDim = Math.min(sourceImg.width, sourceImg.height);
    const baseScale = size / minDim;
    const drawW = sourceImg.width * baseScale * zoom;
    const drawH = sourceImg.height * baseScale * zoom;

    const dx = (size - drawW) / 2 + offsetX;
    const dy = (size - drawH) / 2 + offsetY;
    ctx.drawImage(sourceImg, dx, dy, drawW, drawH);
  }, [sourceImg, zoom, offsetX, offsetY]);

  const handleUploadCropped = async () => {
    if (!canvasRef.current || !selectedFileMeta) return;
    setUploading(true);
    try {
      const blob = await new Promise((resolve) =>
        canvasRef.current.toBlob(resolve, 'image/webp', 0.9)
      );
      if (!blob) throw new Error('Could not export cropped avatar image');

      const sign = await usersApi.getAvatarSignature({
        mimeType: 'image/webp',
        sizeBytes: blob.size,
        width: 240,
        height: 240,
      });

      const form = new FormData();
      form.append('file', blob, 'avatar.webp');
      form.append('api_key', sign.apiKey);
      form.append('timestamp', String(sign.timestamp));
      form.append('signature', sign.signature);
      form.append('folder', sign.folder);
      form.append('public_id', sign.publicId);
      form.append('type', sign.deliveryType);

      const uploadRes = await fetch(sign.uploadUrl, { method: 'POST', body: form });
      if (!uploadRes.ok) {
        const errBody = await uploadRes.text().catch(() => '');
        throw new Error(`Cloudinary upload failed (${uploadRes.status}) ${errBody.slice(0, 120)}`);
      }
      const uploaded = await uploadRes.json();

      const saved = await usersApi.saveAvatar({
        avatarUrl: uploaded.secure_url,
        publicId: uploaded.public_id,
      });
      onUserUpdated?.(saved.user);
      setSourceImg(null);
      setSelectedFileMeta(null);
      toast.success('Profile avatar updated');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Avatar upload failed — previous avatar kept safely.'));
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setRemoving(true);
    try {
      const res = await usersApi.removeAvatar();
      onUserUpdated?.(res.user);
      setSourceImg(null);
      toast.success('Avatar removed');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <UserAvatar
            name={user?.name}
            avatarUrl={user?.avatarUrl}
            avatarColor={user?.avatarColor}
            size="xl"
          />
          <div>
            <h3 className="text-sm font-semibold">Profile photo</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Upload, crop, and preview your avatar via Cloudinary (JPEG, PNG, or WebP up to 5 MB).
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              handleFile(f);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Camera className="h-3.5 w-3.5" />
            {user?.avatarUrl ? 'Replace photo' : 'Upload photo'}
          </Button>
          {user?.avatarUrl && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={removing}
              onClick={handleRemoveAvatar}
              className="text-[var(--danger)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </Button>
          )}
        </div>
      </div>

      {!sourceImg ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            handleFile(e.dataTransfer?.files?.[0]);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`flex items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-4 text-xs cursor-pointer transition-colors ${
            dragActive
              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]/50 text-[var(--accent-primary)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-surface-subtle)]/40 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
          }`}
        >
          <ImagePlus className="h-4 w-4 shrink-0" />
          <span>Drag and drop an image here or click to select from device</span>
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="relative h-36 w-36 shrink-0 overflow-hidden rounded-full border-2 border-[var(--accent-primary)] bg-black shadow-sm">
              <canvas ref={canvasRef} className="h-full w-full" />
            </div>

            <div className="flex-1 w-full space-y-3 text-xs">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1">
                    <ZoomIn className="h-3.5 w-3.5" />
                    Zoom
                  </span>
                  <span>{Math.round(zoom * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={2.6}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="w-full accent-[var(--accent-primary)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-[var(--text-muted)]">Horizontal position</span>
                  <input
                    type="range"
                    min={-80}
                    max={80}
                    step={2}
                    value={offsetX}
                    onChange={(e) => setOffsetX(Number(e.target.value))}
                    className="w-full accent-[var(--accent-primary)]"
                  />
                </div>
                <div className="space-y-1">
                  <span className="text-[var(--text-muted)]">Vertical position</span>
                  <input
                    type="range"
                    min={-80}
                    max={80}
                    step={2}
                    value={offsetY}
                    onChange={(e) => setOffsetY(Number(e.target.value))}
                    className="w-full accent-[var(--accent-primary)]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button type="button" size="sm" loading={uploading} onClick={handleUploadCropped}>
                  <Upload className="h-3.5 w-3.5" />
                  Save avatar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={uploading}
                  onClick={() => {
                    setSourceImg(null);
                    setSelectedFileMeta(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
