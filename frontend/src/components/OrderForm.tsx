import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Coffee,
  CupSoda,
  Flame,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { DrinkSize, DrinkType } from '../types';
import {
  CUSTOMIZATION_OPTIONS,
  DRINK_OPTIONS,
  MAX_CUSTOMIZATIONS,
  SIZE_OPTIONS,
} from '../utils/constants';
import { capitalizeWord, formatDrinkLabel } from '../utils/format';

interface OrderFormProps {
  storeOpen: boolean;
  completedCount: number;
  maxOrdersPerAttendee: number;
  submitting: boolean;
  hasActiveOrder: boolean;
  errorMessage: string | null;
  onSubmit: (payload: {
    drinkType: DrinkType;
    size: DrinkSize;
    customizations: string[];
  }) => Promise<void>;
}

const DRINK_ICONS: Record<DrinkType, typeof Coffee> = {
  latte: Coffee,
  cappuccino: Sparkles,
  espresso: Flame,
  americano: CupSoda,
};

export function OrderForm({
  storeOpen,
  completedCount,
  maxOrdersPerAttendee,
  submitting,
  hasActiveOrder,
  errorMessage,
  onSubmit,
}: OrderFormProps) {
  const [drinkType, setDrinkType] = useState<DrinkType>('latte');
  const [size, setSize] = useState<DrinkSize>('medium');
  const [customizations, setCustomizations] = useState<string[]>([]);

  const limitReached =
    maxOrdersPerAttendee > 0 && completedCount >= maxOrdersPerAttendee;
  const nearLimit =
    !limitReached &&
    maxOrdersPerAttendee > 0 &&
    maxOrdersPerAttendee - completedCount === 1;

  const isDisabled = !storeOpen || limitReached || hasActiveOrder || submitting;

  const toggleCustomization = (item: string) => {
    setCustomizations((prev) => {
      if (prev.includes(item)) {
        return prev.filter((c) => c !== item);
      }
      if (prev.length >= MAX_CUSTOMIZATIONS) {
        return prev;
      }
      return [...prev, item];
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isDisabled) return;
    await onSubmit({ drinkType, size, customizations });
  };

  const selectedSize = SIZE_OPTIONS.find((s) => s.id === size);

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-[#D4A574]/35 bg-white p-5 shadow-sm shadow-[#4A2C2A]/5 sm:p-6"
    >
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            className="text-xl font-bold text-[#4A2C2A]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Craft Your Drink
          </h2>
          <p className="mt-0.5 text-sm text-[#6F4E37]">
            Freshly pulled to order by our baristas.
          </p>
        </div>
        <span className="inline-flex items-center rounded-full bg-[#F5EDE4] px-3 py-1 text-xs font-semibold text-[#4A2C2A] ring-1 ring-[#D4A574]/40">
          Today: {completedCount} / {maxOrdersPerAttendee} orders
        </span>
      </div>

      {/* Daily limit warnings */}
      {limitReached && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">Daily order limit reached</p>
            <p className="text-xs text-rose-700">
              You have completed {completedCount} of {maxOrdersPerAttendee}{' '}
              allowed drinks today. Please check back tomorrow!
            </p>
          </div>
        </div>
      )}

      {nearLimit && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p className="text-xs leading-relaxed">
            <span className="font-semibold">Last drink available today:</span>{' '}
            you have 1 order remaining out of your daily limit of{' '}
            {maxOrdersPerAttendee}.
          </p>
        </div>
      )}

      {errorMessage && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <p className="text-xs leading-relaxed">{errorMessage}</p>
        </div>
      )}

      {/* 1. Drink Selector */}
      <div className="mb-6">
        <label className="mb-2.5 block text-xs font-semibold uppercase tracking-wider text-[#6F4E37]">
          1. Choose Your Roast
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {DRINK_OPTIONS.map((drink) => {
            const active = drinkType === drink.id;
            const Icon = DRINK_ICONS[drink.id];
            return (
              <button
                key={drink.id}
                type="button"
                onClick={() => setDrinkType(drink.id)}
                className={`group flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${active
                  ? 'border-[#4A2C2A] bg-[#F5EDE4]/70 ring-2 ring-[#D4A574]'
                  : 'border-[#EBDDCB] bg-white hover:border-[#D4A574] hover:bg-[#F5EDE4]/30'
                  }`}
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition ${active
                    ? 'bg-[#4A2C2A] text-[#D4A574]'
                    : 'bg-[#F5EDE4] text-[#6F4E37] group-hover:bg-[#EBDDCB]'
                    }`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#2C1810]">
                      {drink.name}
                    </span>
                    {active && (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#4A2C2A] text-white">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-[#6F4E37]">
                    {drink.tagline}
                  </p>
                  <p className="mt-1 text-[11px] text-[#6F4E37]/75">
                    {drink.notes}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Size Selector */}
      <div className="mb-6">
        <label className="mb-2.5 block text-xs font-semibold uppercase tracking-wider text-[#6F4E37]">
          2. Select Cup Size
        </label>
        <div className="grid grid-cols-3 gap-2.5">
          {SIZE_OPTIONS.map((opt) => {
            const active = size === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSize(opt.id)}
                className={`flex flex-col items-center justify-center rounded-xl border px-3 py-3 text-center transition ${active
                  ? 'border-[#4A2C2A] bg-[#4A2C2A] text-white shadow-sm'
                  : 'border-[#EBDDCB] bg-white text-[#4A2C2A] hover:border-[#D4A574] hover:bg-[#F5EDE4]/40'
                  }`}
              >
                <span className="text-sm font-semibold">{opt.label}</span>
                <span
                  className={`mt-0.5 text-xs ${active ? 'text-[#E8C9A6]' : 'text-[#6F4E37]'
                    }`}
                >
                  {opt.ounces}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Customizations */}
      <div className="mb-6">
        <div className="mb-2.5 flex items-center justify-between">
          <label className="text-xs font-semibold uppercase tracking-wider text-[#6F4E37]">
            3. Customizations
          </label>
          <span
            className={`text-xs font-medium ${customizations.length >= MAX_CUSTOMIZATIONS
              ? 'text-amber-700'
              : 'text-[#6F4E37]'
              }`}
          >
            {customizations.length} / {MAX_CUSTOMIZATIONS} selected
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {CUSTOMIZATION_OPTIONS.map((item) => {
            const selected = customizations.includes(item);
            const maxedOut =
              !selected && customizations.length >= MAX_CUSTOMIZATIONS;
            return (
              <button
                key={item}
                type="button"
                disabled={maxedOut}
                onClick={() => toggleCustomization(item)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${selected
                  ? 'border-[#4A2C2A] bg-[#D4A574]/25 text-[#4A2C2A] ring-1 ring-[#D4A574]'
                  : maxedOut
                    ? 'cursor-not-allowed border-[#EBDDCB]/60 bg-[#F5EDE4]/40 text-[#6F4E37]/40'
                    : 'border-[#EBDDCB] bg-white text-[#6F4E37] hover:border-[#D4A574] hover:text-[#4A2C2A]'
                  }`}
              >
                {selected && <Check className="h-3 w-3 text-[#4A2C2A]" />}
                {capitalizeWord(item)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Order Summary */}
      <div className="mb-5 rounded-xl border border-[#D4A574]/40 bg-[#F5EDE4]/70 p-4">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6F4E37]">
          Order Summary
        </p>
        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-base font-bold text-[#4A2C2A]">
            {selectedSize?.label} {formatDrinkLabel(drinkType)}{' '}
            <span className="text-xs font-normal text-[#6F4E37]">
              ({selectedSize?.ounces})
            </span>
          </p>
          <span className="text-xs font-medium text-[#6F4E37]">
            Complimentary
          </span>
        </div>
        <p className="mt-1 text-xs text-[#6F4E37]">
          {customizations.length > 0
            ? customizations.map(capitalizeWord).join(' • ')
            : 'Classic preparation (no extras)'}
        </p>
      </div>

      <button
        type="submit"
        disabled={isDisabled}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4A2C2A] px-5 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#341D1B] disabled:cursor-not-allowed disabled:bg-[#4A2C2A]/40"
      >
        {submitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Sending Order to Barista...
          </>
        ) : !storeOpen ? (
          'Store is Currently Closed'
        ) : limitReached ? (
          'Daily Order Limit Reached'
        ) : hasActiveOrder ? (
          'Active Order in Progress'
        ) : (
          <>
            <Coffee className="h-4 w-4 text-[#D4A574]" />
            Place Coffee Order
          </>
        )}
      </button>
    </form>
  );
}
