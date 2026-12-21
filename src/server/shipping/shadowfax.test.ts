import { beforeEach, describe, expect, it } from "vitest";

import { ShadowfaxProvider } from "./shadowfax";

function provider(status: number, body: unknown) {
  return new ShadowfaxProvider({
    apiToken: "test",
    apiBase: "https://sfx.invalid/api",
    fetchImpl: (async () =>
      new Response(JSON.stringify(body), { status })) as unknown as typeof fetch,
  });
}

const req = {
  destinationPostcode: "400097",
  items: [{ weightGrams: 0, quantity: 1 }],
  paymentMethod: "PREPAID_RAZORPAY" as const,
  orderValuePaise: 50_000,
};

describe("ShadowfaxProvider.quote", () => {
  beforeEach(() => ShadowfaxProvider.clearServedPinCache());

  it("asks Shadowfax once per PIN (Review order, then Pay)", async () => {
    let calls = 0;
    const p = new ShadowfaxProvider({
      apiToken: "test",
      apiBase: "https://sfx.invalid/api",
      fetchImpl: (async () => {
        calls++;
        return new Response(JSON.stringify([{ code: 400097, services: ["Regular"] }]));
      }) as unknown as typeof fetch,
    });
    expect((await p.quote(req)).serviceable).toBe(true);
    expect((await p.quote(req)).serviceable).toBe(true);
    expect(calls).toBe(1);
  });

  it("never remembers an error answer", async () => {
    await provider(502, { message: "bad gateway" }).quote(req);
    const q = await provider(200, []).quote(req);
    expect(q.serviceable).toBe(false);
  });

  it("an empty serviceability answer means the PIN isn't served", async () => {
    const q = await provider(200, []).quote(req);
    expect(q.serviceable).toBe(false);
  });

  it("a listed PIN is served and confirmed", async () => {
    const q = await provider(200, [{ code: 400097, services: ["Regular"] }]).quote(req);
    expect(q).toMatchObject({ serviceable: true });
    expect(q.serviceabilityUnconfirmed).toBeUndefined();
  });

  it("a Shadowfax server error still sells but marks the PIN unconfirmed", async () => {
    const q = await provider(502, { message: "bad gateway" }).quote(req);
    expect(q).toMatchObject({ serviceable: true, serviceabilityUnconfirmed: true });
  });

  it("an auth error is not swallowed", async () => {
    await expect(provider(401, { detail: "no creds" }).quote(req)).rejects.toThrow();
  });
});
