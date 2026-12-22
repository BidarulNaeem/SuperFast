import React, { useRef, useState } from 'react';
import { Camera, Lock, RefreshCw, Trash2, Upload } from 'lucide-react';
import { CustomerPhotoCategory } from '../../types';
import {
  CompressedPhotoResult,
  compressPrivateImage,
  formatBytes,
} from '../../lib/photos';

interface PrivatePhotoUploadProps {
  category: CustomerPhotoCategory;
  label: string;
  helperText: string;
  value: CompressedPhotoResult | null;
  onChange: (next: CompressedPhotoResult | null) => void;
}

export const PrivatePhotoUpload: React.FC<PrivatePhotoUploadProps> = ({
  category,
  label,
  helperText,
  value,
  onChange,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessing(true);
    setError('');
    try {
      const compressed = await compressPrivateImage(file, category);
      onChange(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-2.5 flex flex-col">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
            <Camera className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span className="truncate">{label}</span>
            <span className="text-red-600">*</span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{helperText}</p>
        </div>
        <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-label="Private photo" />
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => void handleFile(e)}
        className="hidden"
      />

      {value ? (
        <div className="space-y-2 mt-auto">
          <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100 h-32">
            <img
              src={value.dataUrl}
              alt={label}
              className="w-full h-full object-cover"
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-500 font-mono">{formatBytes(value.sizeBytes)}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1 text-emerald-700 font-medium hover:underline cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Replace
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange(null);
                  setError('');
                }}
                className="inline-flex items-center gap-1 text-red-600 font-medium hover:underline cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                Remove
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={processing}
          onClick={() => inputRef.current?.click()}
          className="mt-auto h-32 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-emerald-50/40 hover:border-emerald-600/60 transition-colors flex flex-col items-center justify-center gap-1.5 text-xs text-slate-600 cursor-pointer disabled:opacity-60"
        >
          <Upload className="w-5 h-5 text-slate-400" />
          <span className="font-medium">{processing ? 'Compressing...' : 'Upload JPG, PNG, WebP'}</span>
          <span className="text-[10px] text-slate-400">Max 5 MB · Stored privately</span>
        </button>
      )}

      {error && (
        <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-md px-2.5 py-1.5">
          {error}
        </p>
      )}
    </div>
  );
};
