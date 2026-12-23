// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The loader keeps one shared download per page; each test gets a fresh copy.
async function fresh() {
  vi.resetModules();
  return import("./razorpay");
}

const scripts = () =>
  [...document.head.querySelectorAll("script")].filter((s) =>
    s.src.includes("checkout.razorpay.com"),
  );

describe("loadRazorpay", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    delete (window as { Razorpay?: unknown }).Razorpay;
    scripts().forEach((s) => s.remove());
  });

  it("gives up after the time limit and starts fresh on the next try", async () => {
    const { loadRazorpay, RazorpayLoadError } = await fresh();
    const first = loadRazorpay(20_000);
    expect(scripts()).toHaveLength(1);
    vi.advanceTimersByTime(20_000);
    await expect(first).rejects.toBeInstanceOf(RazorpayLoadError);
    // The stalled tag is gone, so a retry makes a new request.
    expect(scripts()).toHaveLength(0);

    const second = loadRazorpay(20_000);
    expect(scripts()).toHaveLength(1);
    (window as { Razorpay?: unknown }).Razorpay = function () {};
    scripts()[0]!.dispatchEvent(new Event("load"));
    await expect(second).resolves.toBeUndefined();
  });

  it("shares one download between a warm-up and the Pay tap", async () => {
    const { loadRazorpay } = await fresh();
    const warm = loadRazorpay(20_000);
    const pay = loadRazorpay(20_000);
    expect(scripts()).toHaveLength(1);
    scripts()[0]!.dispatchEvent(new Event("load"));
    await expect(Promise.all([warm, pay])).resolves.toBeDefined();
  });
});
