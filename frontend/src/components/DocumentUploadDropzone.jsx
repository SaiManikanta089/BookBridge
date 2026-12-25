import { useRef, useState } from 'react';
import { FileText, Image as ImageIcon, UploadCloud, X } from 'lucide-react';
import { formatBytes } from '../lib/routing.js';
import { FieldError } from './AuthLayout.jsx';

const ACCEPTED_EXTS = ['.jpg', '.jpeg', '.png', '.pdf'];
const ACCEPTED_MIMES = ['image/jpeg', 'image/png', 'application/pdf'];

export default function DocumentUploadDropzone({
  id,
  label,
  hint,
  required = false,
  file,
  onSelectFile,
  error,
  maxBytes = 5 * 1024 * 1024,
}) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState('');

  function validateAndPick(candidate) {
    setLocalError('');
    if (!candidate) return;

    const ext = `.${candidate.name.split('.').pop()?.toLowerCase() || ''}`;
    if (!ACCEPTED_EXTS.includes(ext) && !ACCEPTED_MIMES.includes(candidate.type)) {
      setLocalError('Only JPG, JPEG, PNG, and PDF files are allowed.');
      return;
    }

    if (candidate.size > maxBytes) {
      const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
      setLocalError(`File exceeds the ${maxMb} MB maximum size.`);
      return;
    }

    onSelectFile(candidate);
  }

  const displayError = error || localError;
  const isImage = file && file.type.startsWith('image/');

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label htmlFor={id} className="block text-sm font-medium text-slate-800">
          {label}
          {required && <span className="text-rose-500 ml-0.5" aria-hidden="true">*</span>}
          {!required && <span className="ml-1.5 text-xs font-normal text-slate-400">(Optional)</span>}
        </label>
      </div>

      {hint && <p className="text-xs text-slate-500 mb-2 leading-snug">{hint}</p>}

      {!file ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            validateAndPick(e.dataTransfer.files?.[0]);
          }}
          onClick={() => inputRef.current?.click()}
          className={`relative rounded-xl border-2 border-dashed px-5 py-6 text-center cursor-pointer transition-colors
            ${displayError
              ? 'border-rose-400 bg-rose-50/40'
              : dragging
                ? 'border-indigo-500 bg-indigo-50/60'
                : 'border-slate-300 bg-slate-50/60 hover:border-indigo-400 hover:bg-indigo-50/30'
            }`}
        >
          <input
            ref={inputRef}
            id={id}
            name={id}
            type="file"
            accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
            onChange={(e) => {
              validateAndPick(e.target.files?.[0]);
              e.target.value = '';
            }}
            className="sr-only"
          />
          <div className="mx-auto h-11 w-11 rounded-xl bg-white border border-slate-200 shadow-2xs flex items-center justify-center mb-3 text-indigo-600">
            <UploadCloud className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-slate-800">
            Click to upload or drag and drop
          </p>
          <p className="mt-1 text-xs text-slate-500">
            JPG, JPEG, PNG or PDF &middot; Max {(maxBytes / (1024 * 1024)).toFixed(0)} MB
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-lg bg-white border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
              {isImage ? (
                <ImageIcon className="h-5 w-5" aria-hidden="true" />
              ) : (
                <FileText className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 truncate">{file.name}</p>
              <p className="text-xs text-slate-500">
                {formatBytes(file.size)} &middot; Ready for secure upload
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setLocalError('');
              onSelectFile(null);
            }}
            aria-label={`Remove ${file.name}`}
            className="h-8 w-8 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <FieldError id={`${id}-error`} message={displayError} />
    </div>
  );
}
