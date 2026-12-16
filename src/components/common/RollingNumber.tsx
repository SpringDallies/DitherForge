import React, { useState } from 'react';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

export interface RollingNumberProps {
  value: number | string;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}

/**
 * Apple-style odometer/rolling number display.
 * Unchanged digits stay stationary; only changed digits roll smoothly
 * along a GPU-composited vertical strip with `tabular-nums`.
 */
export const RollingNumber: React.FC<RollingNumberProps> = ({
  value,
  decimals,
  prefix = '',
  suffix = '',
  className = '',
}) => {
  const formatted =
    typeof value === 'number' && decimals !== undefined
      ? value.toFixed(decimals)
      : String(value);

  const fullStr = `${prefix}${formatted}${suffix}`;
  const chars = fullStr.split('');

  return (
    <span className={`rolling-number ${className}`} aria-label={fullStr}>
      {chars.map((ch, idx) => {
        const isDigit = ch >= '0' && ch <= '9';
        // Key numeric positions from the right (ones, tens, etc.) if no decimal,
        // or relative to the decimal point so unchanged places never shift keys.
        const dotIdx = fullStr.indexOf('.');
        const placeKey =
          dotIdx >= 0
            ? `p-${idx - dotIdx}`
            : `r-${chars.length - idx}`;

        if (!isDigit) {
          return (
            <span key={`c-${placeKey}-${ch}`} className="rolling-char">
              {ch}
            </span>
          );
        }

        const digitNum = Number(ch);
        return (
          <span key={`d-${placeKey}`} className="rolling-digit-slot">
            <span
              className="rolling-digit-strip"
              style={{ transform: `translate3d(0, -${digitNum * 10}%, 0)` }}
            >
              {DIGITS.map((d) => (
                <span key={d} className="rolling-digit-cell">
                  {d}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
};

export interface RollingNumberInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value'> {
  value?: number | string;
  decimals?: number;
}

/**
 * Drop-in replacement for `<input type="number" className="control-num-input" />`
 * that displays a smooth `RollingNumber` when idle/dragging sliders and
 * switches to the native number input on click/focus for direct typing.
 */
export const RollingNumberInput: React.FC<RollingNumberInputProps> = ({
  className = 'control-num-input',
  value,
  decimals,
  disabled,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}) => {
  const [isEditing, setIsEditing] = useState(false);

  if (isEditing) {
    return (
      <input
        type="number"
        className={className}
        value={value}
        disabled={disabled}
        autoFocus
        onFocus={onFocus}
        onBlur={(e) => {
          setIsEditing(false);
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            (e.currentTarget as HTMLInputElement).blur();
          }
          onKeyDown?.(e);
        }}
        {...rest}
      />
    );
  }

  return (
    <button
      type="button"
      className={`${className} rolling-num-display`}
      disabled={disabled}
      onClick={() => {
        if (!disabled) setIsEditing(true);
      }}
      onFocus={() => {
        if (!disabled) setIsEditing(true);
      }}
      title="Click to edit value"
    >
      <RollingNumber value={value ?? 0} decimals={decimals} />
    </button>
  );
};
