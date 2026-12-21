import React, { useEffect, useRef } from 'react';

interface OtpCodeInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  idPrefix?: string;
  hasError?: boolean;
  onComplete?: (code: string) => void;
}

export function OtpCodeInput({
  value,
  onChange,
  length = 6,
  disabled = false,
  autoFocus = false,
  idPrefix = 'otp-digit',
  hasError = false,
  onComplete,
}: OtpCodeInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const normalized = value.replace(/\D/g, '').slice(0, length);
  const digits = Array.from({ length }, (_, idx) => normalized[idx] ?? '');

  useEffect(() => {
    if (!autoFocus || disabled) return;
    const timer = window.setTimeout(() => {
      const firstEmptyIdx = digits.findIndex((d) => !d);
      const targetIdx = firstEmptyIdx === -1 ? length - 1 : firstEmptyIdx;
      inputRefs.current[targetIdx]?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
    // Focus only on mount / when autoFocus turns on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus]);

  const commitDigits = (nextDigits: string[], focusIndex?: number) => {
    const joined = nextDigits.join('').replace(/\D/g, '').slice(0, length);
    onChange(joined);
    if (typeof focusIndex === 'number') {
      const clamped = Math.max(0, Math.min(length - 1, focusIndex));
      window.requestAnimationFrame(() => {
        const el = inputRefs.current[clamped];
        if (el) {
          el.focus();
          el.select();
        }
      });
    }
    if (joined.length === length && onComplete && !disabled) {
      onComplete(joined);
    }
  };

  const handleChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      commitDigits(next);
      return;
    }

    // Handle multi-digit input (e.g. mobile SMS/email one-time-code autofill or paste via onChange)
    if (cleaned.length > 1) {
      const next = [...digits];
      let writeIdx = cleaned.length === length ? 0 : index;
      for (const ch of cleaned) {
        if (writeIdx >= length) break;
        next[writeIdx] = ch;
        writeIdx += 1;
      }
      commitDigits(next, Math.min(writeIdx, length - 1));
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    const nextFocus = index < length - 1 ? index + 1 : index;
    commitDigits(next, nextFocus);
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        e.preventDefault();
        const next = [...digits];
        next[index] = '';
        commitDigits(next, index);
      } else if (index > 0) {
        e.preventDefault();
        const next = [...digits];
        next[index - 1] = '';
        commitDigits(next, index - 1);
      }
      return;
    }

    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
      inputRefs.current[index - 1]?.select();
      return;
    }

    if (e.key === 'ArrowRight' && index < length - 1) {
      e.preventDefault();
      inputRefs.current[index + 1]?.focus();
      inputRefs.current[index + 1]?.select();
      return;
    }

    if (e.key === 'Home') {
      e.preventDefault();
      inputRefs.current[0]?.focus();
      inputRefs.current[0]?.select();
      return;
    }

    if (e.key === 'End') {
      e.preventDefault();
      inputRefs.current[length - 1]?.focus();
      inputRefs.current[length - 1]?.select();
    }
  };

  const handlePaste = (index: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted) return;
    e.preventDefault();

    const next = [...digits];
    let writeIdx = pasted.length >= length ? 0 : index;
    for (const ch of pasted) {
      if (writeIdx >= length) break;
      next[writeIdx] = ch;
      writeIdx += 1;
    }
    commitDigits(next, Math.min(writeIdx, length - 1));
  };

  return (
    <div
      className="flex items-center justify-center gap-1.5"
      role="group"
      aria-label={`${length}-digit verification code`}
    >
      {digits.map((digit, index) => {
        const isFilled = Boolean(digit);
        return (
          <input
            key={`${idPrefix}-${index}`}
            ref={(el) => {
              inputRefs.current[index] = el;
            }}
            id={`${idPrefix}-${index}`}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            aria-label={`Digit ${index + 1} of ${length}`}
            disabled={disabled}
            value={digit}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => handleChange(index, e.target.value)}
            onKeyDown={(e) => handleKeyDown(index, e)}
            onPaste={(e) => handlePaste(index, e)}
            className={`w-8 h-8 sm:w-9 sm:h-9 shrink-0 p-0 text-center text-sm sm:text-base font-mono font-bold leading-none rounded-md border transition-all duration-150 focus:outline-none disabled:opacity-50 ${
              hasError
                ? 'bg-red-50/50 dark:bg-red-950/30 border-[#DC2626] dark:border-red-500 text-[#172033] dark:text-white focus:ring-2 focus:ring-red-500/20'
                : isFilled
                  ? 'bg-blue-50/50 dark:bg-blue-950/40 border-[#2563EB] dark:border-blue-500 text-[#172033] dark:text-white shadow-xs focus:ring-2 focus:ring-[#2563EB]/25'
                  : 'bg-white dark:bg-[#0B1320] border-[#CBD5E1] dark:border-slate-700 text-[#172033] dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-500 focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20'
            }`}
          />
        );
      })}
    </div>
  );
}
