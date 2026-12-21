"use client";

/**
 * Full-screen "we're on it" layer shown from tapping Pay until Razorpay's own
 * window appears. Creating the order and Razorpay payment takes a few seconds,
 * and buyers read a quiet button as "payment isn't working".
 */
export function PaymentOpening() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-50 flex items-center justify-center bg-white/85 px-6 backdrop-blur-sm"
    >
      <div className="flex max-w-xs flex-col items-center text-center">
        <span
          aria-hidden="true"
          className="h-9 w-9 animate-spin rounded-full border-2 border-ink-strong/20 border-t-ink-strong"
        />
        <p className="u-label mt-5">Opening secure payment…</p>
        <p className="mt-2 text-sm text-ink">
          This takes a few seconds. Please don&apos;t close or refresh this page.
        </p>
      </div>
    </div>
  );
}
