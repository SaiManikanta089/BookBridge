export default function BrandLogo({ variant = 'dark', size = 'md' }) {
  const iconDim = size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-11 w-11' : 'h-9 w-9';
  const textSize = size === 'sm' ? 'text-lg' : size === 'lg' ? 'text-2xl' : 'text-xl';
  const textColor = variant === 'light' ? 'text-white' : 'text-slate-900';
  const subColor = variant === 'light' ? 'text-indigo-200' : 'text-indigo-600';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className={`${iconDim} rounded-xl bg-gradient-to-br from-indigo-500 to-indigo-700 p-1.5 shadow-md shadow-indigo-900/20 flex items-center justify-center shrink-0`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 32 32" fill="none" className="w-full h-full">
          {/* Open book wings forming a bridge arch */}
          <path
            d="M4 22.5C8.5 18.5 12.2 17 16 17C19.8 17 23.5 18.5 28 22.5"
            stroke="white"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M5 11.5C9.5 11.5 13 12.8 16 15.2C19 12.8 22.5 11.5 27 11.5V20.5C23 20.5 19.2 21.8 16 24C12.8 21.8 9 20.5 5 20.5V11.5Z"
            fill="white"
            fillOpacity="0.18"
            stroke="white"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path
            d="M16 15.2V24"
            stroke="white"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          {/* Subtle campus keystone dot */}
          <circle cx="16" cy="7.5" r="2" fill="#A5B4FC" />
        </svg>
      </div>
      <div className="flex flex-col leading-none">
        <span className={`font-display font-extrabold tracking-tight ${textSize} ${textColor}`}>
          BookBridge
        </span>
        <span className={`text-[10px] font-semibold uppercase tracking-[0.14em] mt-0.5 ${subColor}`}>
          ANITS Edition
        </span>
      </div>
    </div>
  );
}
