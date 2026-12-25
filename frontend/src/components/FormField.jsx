import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { FieldError } from './AuthLayout.jsx';

export function TextField({
  id,
  name,
  label,
  type = 'text',
  value,
  onChange,
  onBlur,
  error,
  hint,
  required = false,
  autoComplete,
  placeholder,
  disabled = false,
  readOnly = false,
  inputMode,
  enterKeyHint,
  spellCheck,
  autoCorrect,
  autoCapitalize,
  maxLength,
  min,
  max,
  list,
  leftIcon: LeftIcon,
  rightBadge,
  className = '',
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <label htmlFor={id} className="block text-sm font-medium text-slate-800">
          {label}
          {required && <span className="text-rose-500 ml-0.5" aria-hidden="true">*</span>}
        </label>
        {rightBadge}
      </div>

      {hint && (
        <p id={hintId} className="text-xs text-slate-500 mb-1.5 leading-snug">
          {hint}
        </p>
      )}

      <div className="relative">
        {LeftIcon && (
          <LeftIcon
            className="pointer-events-none h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
        )}
        <input
          id={id}
          name={name || id}
          type={type}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          required={required}
          disabled={disabled}
          readOnly={readOnly}
          autoComplete={autoComplete}
          placeholder={placeholder}
          inputMode={inputMode}
          enterKeyHint={enterKeyHint}
          spellCheck={spellCheck}
          autoCorrect={autoCorrect}
          autoCapitalize={autoCapitalize}
          maxLength={maxLength}
          min={min}
          max={max}
          list={list}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={describedBy}
          className={`w-full min-h-[48px] rounded-xl border bg-white px-3.5 py-2.5 text-slate-900 placeholder:text-slate-400 transition-colors shadow-2xs
            ${LeftIcon ? 'pl-10' : ''}
            ${readOnly || disabled ? 'bg-slate-50 text-slate-600 cursor-not-allowed border-slate-200' : ''}
            ${error
              ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
              : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
            }`}
        />
      </div>

      <FieldError id={errorId} message={error} />
    </div>
  );
}

export function PasswordField({
  id,
  name,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  required = true,
  autoComplete = 'current-password',
  placeholder = 'Enter your password',
  enterKeyHint = 'done',
  childrenAboveInput,
  className = '',
}) {
  const [visible, setVisible] = useState(false);
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-slate-800 mb-1">
        {label}
        {required && <span className="text-rose-500 ml-0.5" aria-hidden="true">*</span>}
      </label>

      {hint && (
        <p id={hintId} className="text-xs text-slate-500 mb-1.5 leading-snug">
          {hint}
        </p>
      )}

      {childrenAboveInput}

      <div className="relative">
        <input
          id={id}
          name={name || id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          required={required}
          autoComplete={autoComplete}
          placeholder={placeholder}
          enterKeyHint={enterKeyHint}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={describedBy}
          className={`w-full min-h-[48px] rounded-xl border bg-white pl-3.5 pr-12 py-2.5 text-slate-900 placeholder:text-slate-400 transition-colors shadow-2xs
            ${error
              ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/15 focus:outline-none'
              : 'border-slate-300 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 focus:outline-none'
            }`}
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-pressed={visible}
          aria-label={visible ? 'Hide password' : 'Show password'}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
        >
          {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>

      <FieldError id={errorId} message={error} />
    </div>
  );
}
