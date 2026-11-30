import "server-only";

import type {
  AdminUser,
  CatalogType,
  ConditionGrade,
  PrismaClient,
  Product,
  ProductVariant,
} from "@poojaedit/db";
import { Prisma } from "@poojaedit/db";
import type { StoragePort } from "@/lib/storage";
import { auditLog } from "@/server/admin/audit";

import { HOME_RAIL_SLUG } from "./queries";
import { generateClosetSku } from "./sku";
import { generateUniqueCollectionSlug, generateUniqueSlug } from "./slug";
import { productImageUrl } from "@/lib/storage-url";

/**
 * Catalog write operations (master §4, §10). Every function takes the acting
 * `AdminUser` (already authorised by `requireAdmin()` in the route/action) and
 * writes an `AdminActivityLog` entry. Catalog scope is enforced here, not in the
 * UI. Pure over `db` so it is testable against a real PostgreSQL.
 */

export class ValidationError extends Error {
  constructor(
    message: string,
    readonly errors: string[] = [message],
  ) {
    super(message);
    this.name = "ValidationError";
  }
}

// ───────────────────────── Admin reads ─────────────────────────

export type ProductStatusFilter = "ALL" | "DRAFT" | "PUBLISHED" | "ARCHIVED";

export type ProductAvailabilityFilter = "ALL" | "FOR_SALE" | "SOLD";

export async function listAdminProducts(
  db: PrismaClient,
  opts: {
    catalog?: CatalogType;
    status?: ProductStatusFilter;
    /** "FOR_SALE" = has stock somewhere; "SOLD" = every variant is
     * exhausted. Owner request, 2026-09-14 — for-sale and sold-out listings
     * were mixed on one page, making the one she actually wants to edit
     * harder to find; this is what splits them onto separate views. */
    availability?: ProductAvailabilityFilter;
    q?: string;
    skip?: number;
    take?: number;
  } = {},
) {
  const where: Prisma.ProductWhereInput = {
    ...(opts.catalog ? { catalog: opts.catalog } : {}),
    ...(opts.status && opts.status !== "ALL" ? { status: opts.status } : {}),
    ...(opts.q && opts.q.trim().length >= 2
      ? {
          OR: [
            { title: { contains: opts.q.trim(), mode: "insensitive" } },
            { slug: { contains: opts.q.trim(), mode: "insensitive" } },
            { brand: { contains: opts.q.trim(), mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const take = Math.min(Math.max(opts.take ?? 30, 1), 100);
  const availability = opts.availability ?? "ALL";
  // Speed audit (2026-09-13) established the over-fetch-by-one-row trick for
  // "is there a next page" without a separate COUNT. Availability isn't a
  // plain column (it's a sum across variants), so filtering by it can't stay
  // at the DB `skip`/`take` layer — when it's active, fetch every matching
  // row (both catalogs together are a few hundred products at most, not a
  // scale where this is a real cost) and paginate the filtered list in JS
  // instead.
  const rows = await db.product.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }],
    skip: availability === "ALL" ? (opts.skip ?? 0) : 0,
    take: availability === "ALL" ? take + 1 : 1000,
    include: {
      _count: { select: { images: true } },
      variants: { select: { pricePaise: true, onHandQty: true, reservedQty: true } },
      images: {
        where: { isPrimary: true },
        take: 1,
        select: { publicUrl: true, bucket: true, path: true, altText: true },
      },
    },
  });

  const shaped = rows.map((p) => ({
    id: p.id,
    catalog: p.catalog,
    slug: p.slug,
    title: p.title,
    status: p.status,
    variantCount: p.variants.length,
    imageCount: p._count.images,
    primaryImage: p.images[0]
      ? { ...p.images[0], publicUrl: productImageUrl(p.images[0]) }
      : null,
    fromPricePaise: p.variants.length
      ? Math.min(...p.variants.map((v) => v.pricePaise))
      : null,
    onHand: p.variants.reduce((s, v) => s + v.onHandQty, 0),
    available: p.variants.reduce((s, v) => s + (v.onHandQty - v.reservedQty), 0),
    markedSoldOut: p.markedSoldOut,
  }));

  if (availability === "ALL") {
    const hasMore = shaped.length > take;
    return { hasMore, take, items: hasMore ? shaped.slice(0, take) : shaped };
  }

  const filtered = shaped.filter((p) =>
    availability === "SOLD"
      ? p.available <= 0 || p.markedSoldOut
      : p.available > 0 && !p.markedSoldOut,
  );
  const skip = opts.skip ?? 0;
  const page = filtered.slice(skip, skip + take);
  return { hasMore: skip + take < filtered.length, take, items: page };
}

export function getAdminProduct(db: PrismaClient, id: string) {
  return db.product.findUnique({
    where: { id },
    include: {
      variants: { orderBy: { createdAt: "asc" } },
      images: { orderBy: { sortPosition: "asc" } },
      thriftDetails: true,
      category: true,
      collections: { include: { collection: true } },
    },
  });
}

export async function adminOverviewCounts(db: PrismaClient) {
  const [byCatStatus, images, needsReview] = await Promise.all([
    db.product.groupBy({ by: ["catalog", "status"], _count: true }),
    db.productImage.count(),
    db.product.count({ where: { status: "DRAFT" } }),
  ]);
  return { byCatStatus, images, drafts: needsReview };
}

const slugRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function assertSlug(slug: string) {
  if (!slugRe.test(slug)) {
    throw new ValidationError(`Invalid slug "${slug}" (lowercase, digits, hyphens).`);
  }
}

// ─────────────────────────── Products ───────────────────────────

export async function createProduct(
  db: PrismaClient,
  admin: AdminUser,
  input: {
    catalog: CatalogType;
    /** Omit to auto-generate from `title` (owner feedback, 2026-09-13 — the
     *  admin UI no longer asks for one). Pass an explicit value only for
     *  scripted/seed callers that need a specific slug; it is still
     *  validated and uniqueness-checked exactly as before. */
    slug?: string;
    title: string;
    description?: string;
    brand?: string | null;
    tags?: string[];
    hsnCode?: string | null;
    categoryId?: string | null;
    metaTitle?: string | null;
    metaDescription?: string | null;
  },
): Promise<Product> {
  let slug: string;
  if (input.slug) {
    assertSlug(input.slug);
    const clash = await db.product.findUnique({
      where: { catalog_slug: { catalog: input.catalog, slug: input.slug } },
      select: { id: true },
    });
    if (clash) {
      throw new ValidationError(
        `A product with slug "${input.slug}" already exists in this catalogue.`,
      );
    }
    slug = input.slug;
  } else {
    slug = await generateUniqueSlug(db, input.catalog, input.title);
  }
  if (input.categoryId)
    await assertCategoryInCatalog(db, input.categoryId, input.catalog);

  const product = await db.product.create({
    data: {
      catalog: input.catalog,
      slug,
      title: input.title,
      description: input.description ?? "",
      brand: input.brand ?? null,
      tags: input.tags ?? [],
      hsnCode: input.hsnCode ?? null,
      categoryId: input.categoryId ?? null,
      metaTitle: input.metaTitle ?? null,
      metaDescription: input.metaDescription ?? null,
      status: "DRAFT",
    },
  });
  await auditLog(db, {
    adminUserId: admin.id,
    action: "product.create",
    entityType: "Product",
    entityId: product.id,
    after: { catalog: product.catalog, slug: product.slug, title: product.title },
  });
  return product;
}

export async function updateProduct(
  db: PrismaClient,
  admin: AdminUser,
  id: string,
  patch: {
    slug?: string;
    title?: string;
    description?: string;
    brand?: string | null;
    tags?: string[];
    hsnCode?: string | null;
    categoryId?: string | null;
    metaTitle?: string | null;
    metaDescription?: string | null;
  },
  reason?: string,
): Promise<Product> {
  const before = await db.product.findUniqueOrThrow({ where: { id } });
  if (patch.slug && patch.slug !== before.slug) {
    assertSlug(patch.slug);
    const clash = await db.product.findUnique({
      where: { catalog_slug: { catalog: before.catalog, slug: patch.slug } },
      select: { id: true },
    });
    if (clash)
      throw new ValidationError(`slug "${patch.slug}" is taken in this catalogue.`);
  }
  if (patch.categoryId)
    await assertCategoryInCatalog(db, patch.categoryId, before.catalog);

  const after = await db.product.update({ where: { id }, data: patch });
  await auditLog(db, {
    adminUserId: admin.id,
    action: "product.update",
    entityType: "Product",
    entityId: id,
    before,
    after,
    reason: reason ?? null,
  });
  return after;
}

export interface PublicationCheck {
  ok: boolean;
  errors: string[];
}

/** Master §10: thrift defects/measurements required for publication. */
export function validateForPublication(product: {
  catalog: CatalogType;
  variants: (Pick<ProductVariant, "isActive" | "pricePaise" | "onHandQty"> & {
    size?: string | null;
    measurements?: unknown;
  })[];
  images: unknown[];
  thriftDetails: {
    conditionGrade: ConditionGrade | null;
    measurements: unknown;
    isOneOfOne: boolean;
  } | null;
}): PublicationCheck {
  const errors: string[] = [];
  if (product.images.length === 0) errors.push("At least one image is required.");
  const priced = product.variants.filter((v) => v.isActive && v.pricePaise > 0);
  if (priced.length === 0)
    errors.push("At least one active, priced variant is required.");

  if (product.catalog === "THRIFT") {
    const t = product.thriftDetails;
    if (!t) errors.push("Thrift details are missing.");
    else {
      if (!t.conditionGrade) errors.push("Condition grade is required for thrift.");
      const count = (m: unknown) =>
        m && typeof m === "object"
          ? Object.keys(m as Record<string, unknown>).filter((k) => !k.startsWith("_"))
              .length
          : 0;
      // Several sizes: each active size needs its own measurements, unless the
      // product-level set covers them all (D-139).
      const sized = product.variants.filter((v) => v.isActive && v.size);
      if (count(t.measurements) === 0) {
        if (sized.length > 1) {
          const missing = sized.filter((v) => count(v.measurements) === 0);
          if (missing.length > 0)
            errors.push(
              `Add measurements for size ${missing.map((v) => v.size).join(", ")}.`,
            );
        } else {
          errors.push("At least one measurement is required for thrift.");
        }
      }
    }
    const totalOnHand = product.variants.reduce((s, v) => s + v.onHandQty, 0);
    if (product.thriftDetails?.isOneOfOne && totalOnHand > 1) {
      errors.push("A one-of-one thrift piece cannot have on-hand quantity above 1.");
    }
  }
  return { ok: errors.length === 0, errors };
}

export async function publishProduct(
  db: PrismaClient,
  admin: AdminUser,
  id: string,
): Promise<Product> {
  const product = await db.product.findUniqueOrThrow({
    where: { id },
    include: { variants: true, images: true, thriftDetails: true },
  });
  const check = validateForPublication(product);
  if (!check.ok)
    throw new ValidationError("Product is not ready to publish.", check.errors);

  const after = await db.product.update({
    where: { id },
    data: { status: "PUBLISHED", publishedAt: product.publishedAt ?? new Date() },
  });
  await auditLog(db, {
    adminUserId: admin.id,
    action: "product.publish",
    entityType: "Product",
    entityId: id,
    before: { status: product.status },
    after: { status: after.status },
  });
  return after;
}

export async function setProductStatus(
  db: PrismaClient,
  admin: AdminUser,
  id: string,
  status: "DRAFT" | "ARCHIVED",
  reason?: string,
): Promise<Product> {
  const before = await db.product.findUniqueOrThrow({ where: { id } });
  const after = await db.product.update({ where: { id }, data: { status } });
  await auditLog(db, {
    adminUserId: admin.id,
    action: `product.${status.toLowerCase()}`,
    entityType: "Product",
    entityId: id,
    before: { status: before.status },
    after: { status: after.status },
    reason: reason ?? null,
  });
  return after;
}

/**
 * The owner's manual "Sold out" switch (D-138). The product stays listed and
 * readable but can't be bought; stock is left untouched, so turning it off
 * puts the same quantities back on sale.
 */
export async function setProductSoldOut(
  db: PrismaClient,
  admin: AdminUser,
  id: string,
  soldOut: boolean,
): Promise<Product> {
  const before = await db.product.findUniqueOrThrow({ where: { id } });
  if (before.markedSoldOut === soldOut) return before;
  const after = await db.product.update({
    where: { id },
    data: { markedSoldOut: soldOut },
  });
  await auditLog(db, {
    adminUserId: admin.id,
    action: soldOut ? "product.marked_sold_out" : "product.unmarked_sold_out",
    entityType: "Product",
    entityId: id,
    before: { markedSoldOut: before.markedSoldOut },
    after: { markedSoldOut: after.markedSoldOut },
    reason: null,
  });
  return after;
}

/**
 * "Notify me" mode (D-178): the piece is listed with an email sign-up instead
 * of Add to cart, for designs Pooja is gauging interest in before making them.
 */
export async function setProductNotifyOnly(
  db: PrismaClient,
  admin: AdminUser,
  id: string,
  notifyOnly: boolean,
): Promise<Product> {
  const before = await db.product.findUniqueOrThrow({ where: { id } });
  if (before.notifyOnly === notifyOnly) return before;
  const after = await db.product.update({ where: { id }, data: { notifyOnly } });
  await auditLog(db, {
    adminUserId: admin.id,
    action: notifyOnly ? "product.notify_only_on" : "product.notify_only_off",
    entityType: "Product",
    entityId: id,
    before: { notifyOnly: before.notifyOnly },
    after: { notifyOnly: after.notifyOnly },
    reason: null,
  });
  return after;
}

/**
 * "Shipped by someone else" (D-188): orders with this piece skip Shadowfax and
 * wait in Admin → Other courier for the AWB the other person sends.
 */
export async function setProductSelfShip(
  db: PrismaClient,
  admin: AdminUser,
  id: string,
  selfShip: boolean,
): Promise<Product> {
  const before = await db.product.findUniqueOrThrow({ where: { id } });
  if (before.selfShip === selfShip) return before;
  const after = await db.product.update({ where: { id }, data: { selfShip } });
  await auditLog(db, {
    adminUserId: admin.id,
    action: selfShip ? "product.self_ship_on" : "product.self_ship_off",
    entityType: "Product",
    entityId: id,
    before: { selfShip: before.selfShip },
    after: { selfShip: after.selfShip },
    reason: null,
  });
  return after;
}

/** Thrown when a delete is refused because the product has real order history. */
export class ProductHasHistoryError extends ValidationError {
  constructor() {
    super("This product is on past orders, so it can't be deleted.");
    this.name = "ProductHasHistoryError";
  }
}

/**
 * A real, permanent delete — distinct from `setProductStatus(..., "ARCHIVED")`
 * ("Hide from shop" in the UI), which is what every product with any order
 * history must use instead (owner feedback, 2026-09-13). Allowed only when
 * the product has **never** appeared on an order: no `OrderItem` referencing
 * it or any of its variants, no `InventoryReservation`, no
 * `InventoryTransaction` — checked explicitly here so the refusal is a clean
 * message, not a raw foreign-key error (both `InventoryReservation.variant`
 * and `InventoryTransaction.variant` are `onDelete: Restrict` in the schema,
 * so Postgres would refuse the cascade anyway; this check is what turns that
 * into "This product is on past orders" instead of a 500).
 *
 * Storage objects are removed before the DB row — `ProductImage` rows
 * themselves cascade-delete with the product (`onDelete: Cascade`), so if
 * this were ordered the other way a failed Storage call could leave the DB
 * row gone with the file still billed and orphaned; deleting the files
 * first and the row second means a failure here just leaves the row (and
 * files) in place to retry, never a silent leak.
 */
export async function deleteProduct(
  db: PrismaClient,
  storage: StoragePort,
  admin: AdminUser,
  id: string,
): Promise<void> {
  const product = await db.product.findUniqueOrThrow({
    where: { id },
    include: { variants: true, images: true },
  });
  const variantIds = product.variants.map((v) => v.id);

  const [orderItemCount, reservationCount, transactionCount] = await Promise.all([
    db.orderItem.count({
      where: {
        OR: [
          { productId: id },
          ...(variantIds.length ? [{ variantId: { in: variantIds } }] : []),
        ],
      },
    }),
    variantIds.length
      ? db.inventoryReservation.count({ where: { variantId: { in: variantIds } } })
      : 0,
    variantIds.length
      ? db.inventoryTransaction.count({ where: { variantId: { in: variantIds } } })
      : 0,
  ]);
  if (orderItemCount > 0 || reservationCount > 0 || transactionCount > 0) {
    throw new ProductHasHistoryError();
  }

  if (product.images.length > 0) {
    // All product images share one bucket (product-images.ts's
    // PRODUCT_IMAGE_BUCKET) — grouping defensively rather than assuming it,
    // in case that ever changes.
    const byBucket = new Map<string, string[]>();
    for (const img of product.images) {
      const paths = byBucket.get(img.bucket) ?? [];
      paths.push(img.path);
      byBucket.set(img.bucket, paths);
    }
    for (const [bucket, paths] of byBucket) {
      await storage.deleteObjects(bucket, paths);
    }
  }

  // Cascades ProductVariant / ProductImage / ThriftDetails / ProductCollection
  // rows (all `onDelete: Cascade` on their `product` relation).
  await db.product.delete({ where: { id } });

  await auditLog(db, {
    adminUserId: admin.id,
    action: "product.delete",
    entityType: "Product",
    entityId: id,
    before: {
      catalog: product.catalog,
      slug: product.slug,
      title: product.title,
      variantCount: product.variants.length,
      imageCount: product.images.length,
    },
  });
}

// ─────────────────────────── Variants ───────────────────────────

export async function upsertVariant(
  db: PrismaClient,
  admin: AdminUser,
  productId: string,
  input: {
    id?: string;
    /** Omit/empty for a THRIFT (Closet) variant — generated automatically
     *  (owner feedback, 2026-09-13: a one-of-one piece has no size run to
     *  key a SKU off). Required for THE_POOJA_EDIT (Label). */
    sku?: string;
    size?: string | null;
    color?: string | null;
    pricePaise: number;
    compareAtPaise?: number | null;
    onHandQty?: number;
    lowStockThreshold?: number;
    isActive?: boolean;
    /** Per-size measurements (D-139). `undefined` leaves them as they are,
     *  `null` clears them. */
    measurements?: Record<string, unknown> | null;
  },
): Promise<ProductVariant> {
  const product = await db.product.findUniqueOrThrow({
    where: { id: productId },
    include: { thriftDetails: true, variants: true },
  });

  if (input.pricePaise < 0) throw new ValidationError("Price must be >= 0.");
  // "One of one" means exactly one physical garment exists for this
  // PRODUCT, full stop — a DB trigger (`ProductVariant_thrift_one_of_one`,
  // master §5) backstops this by rejecting total on-hand > 1 summed across
  // every variant, so a second variant can never actually hold real stock
  // here; reject it early with a friendly message instead of a raw trigger
  // error. A listing that's genuinely more than one physical piece (e.g.
  // the owner has the same design in two sizes) isn't "one of one" at the
  // product level — see the admin UI's guidance to uncheck that box first.
  if (product.catalog === "THRIFT" && product.thriftDetails?.isOneOfOne) {
    const others = product.variants.filter((v) => v.id !== input.id);
    if (others.length > 0) {
      throw new ValidationError(
        "This listing is ticked “Only one piece”, so it can only have one size. " +
          "If you have it in more than one size, untick “Only one piece” first.",
      );
    }
    if ((input.onHandQty ?? 0) > 1) {
      throw new ValidationError(
        "A piece ticked “Only one piece” can have stock 0 or 1. Untick it to add more.",
      );
    }
  }

  const submittedSku = input.sku?.trim();
  let sku: string;
  if (submittedSku) {
    sku = submittedSku;
  } else if (input.id) {
    // Update with no SKU submitted (the Closet form doesn't render the
    // field at all) — keep whatever this variant already has.
    const existing = product.variants.find((v) => v.id === input.id);
    if (!existing) throw new ValidationError("Variant not found.");
    sku = existing.sku;
  } else if (product.catalog === "THRIFT") {
    sku = await generateClosetSku(db);
  } else {
    throw new ValidationError("SKU is required.");
  }

  const data = {
    productId,
    sku,
    size: input.size ?? null,
    color: input.color ?? null,
    pricePaise: input.pricePaise,
    compareAtPaise: input.compareAtPaise ?? null,
    onHandQty: input.onHandQty ?? 0,
    lowStockThreshold: input.lowStockThreshold ?? 0,
    isActive: input.isActive ?? true,
    ...(input.measurements === undefined
      ? {}
      : {
          measurements:
            input.measurements === null || Object.keys(input.measurements).length === 0
              ? Prisma.DbNull
              : (input.measurements as Prisma.InputJsonValue),
        }),
  };

  const variant = input.id
    ? await db.productVariant.update({ where: { id: input.id }, data })
    : await db.productVariant.create({ data });

  await auditLog(db, {
    adminUserId: admin.id,
    action: input.id ? "variant.update" : "variant.create",
    entityType: "ProductVariant",
    entityId: variant.id,
    after: {
      sku: variant.sku,
      pricePaise: variant.pricePaise,
      onHandQty: variant.onHandQty,
    },
  });
  return variant;
}

// ────────────────────────── Thrift details ─────────────────────

export async function upsertThriftDetails(
  db: PrismaClient,
  admin: AdminUser,
  productId: string,
  input: {
    conditionGrade: ConditionGrade;
    conditionNotes?: string | null;
    originalBrand?: string | null;
    labelledSize?: string | null;
    recommendedFit?: string | null;
    fabric?: string | null;
    measurements: unknown;
    flaws?: unknown;
    alterations?: string | null;
    authenticityNotes?: string | null;
    careNotes?: string | null;
    isOneOfOne?: boolean;
    acquisitionCostPaise?: number | null;
  },
) {
  const product = await db.product.findUniqueOrThrow({ where: { id: productId } });
  if (product.catalog !== "THRIFT") {
    throw new ValidationError("Thrift details only apply to THRIFT products.");
  }
  const data = {
    conditionGrade: input.conditionGrade,
    conditionNotes: input.conditionNotes ?? null,
    originalBrand: input.originalBrand ?? null,
    labelledSize: input.labelledSize ?? null,
    recommendedFit: input.recommendedFit ?? null,
    fabric: input.fabric ?? null,
    measurements: (input.measurements ?? {}) as Prisma.InputJsonValue,
    flaws: (input.flaws ?? []) as Prisma.InputJsonValue,
    alterations: input.alterations ?? null,
    authenticityNotes: input.authenticityNotes ?? null,
    careNotes: input.careNotes ?? null,
    isOneOfOne: input.isOneOfOne ?? true,
    acquisitionCostPaise: input.acquisitionCostPaise ?? null,
  };
  const row = await db.thriftDetails.upsert({
    where: { productId },
    update: data,
    create: { ...data, productId },
  });
  await auditLog(db, {
    adminUserId: admin.id,
    action: "thriftDetails.upsert",
    entityType: "ThriftDetails",
    entityId: row.id,
  });
  return row;
}

// ───────────────────────── Catalog switch ───────────────────────

export interface CatalogSwitchResult {
  product: Product;
  removedFromCollections: number;
  thriftDetailsCreated: boolean;
  thriftDetailsRemoved: boolean;
  categoryCleared: boolean;
}

/**
 * Moves a product to the other catalogue — the only previous way to fix a
 * mis-catalogued product was to delete it and rebuild it from scratch (owner
 * feedback, 2026-09-16: "really counter intuitive to make the listing
 * again"). Reconciles every catalog-scoped invariant a plain
 * `product.catalog` write would silently violate (master §4):
 *  - `@@unique([catalog, slug])` — refuses if the slug is already taken in
 *    the target catalogue, with a clear message instead of a raw P2002.
 *  - cross-catalogue collection membership is forbidden
 *    (`addProductToCollection` enforces the same rule going forward) — any
 *    existing membership in a collection of the OLD catalogue is removed.
 *  - a catalog-scoped `Category` (global ones, `catalog: null`, are left
 *    alone) that doesn't match the new catalogue is cleared.
 *  - `ThriftDetails` only applies to THRIFT (`upsertThriftDetails`'s own
 *    guard) — created with placeholder defaults when switching in (the
 *    admin still needs to fill real condition/measurements before
 *    publishing — `validateForPublication` already requires that), deleted
 *    when switching out.
 *
 * Safe regardless of order history: `OrderItem.catalog` is an immutable
 * snapshot column (schema: "Immutable snapshots"), independent of
 * `Product.catalog` — past orders are correct forever no matter how many
 * times the live product's catalogue changes afterward.
 *
 * Always drops the product to DRAFT. A catalogue switch changes public
 * routing, return-policy wording and (for Closet) introduces mandatory
 * condition/measurement data that can't be real yet — silently leaving a
 * switched listing live would either show placeholder thrift details to a
 * customer or a dead URL. The admin reviews and explicitly re-publishes.
 */
export async function switchProductCatalog(
  db: PrismaClient,
  admin: AdminUser,
  productId: string,
  targetCatalog: CatalogType,
): Promise<CatalogSwitchResult> {
  const product = await db.product.findUniqueOrThrow({
    where: { id: productId },
    include: {
      thriftDetails: true,
      category: true,
      collections: { include: { collection: true } },
    },
  });
  if (product.catalog === targetCatalog) {
    throw new ValidationError(
      `Already in ${targetCatalog === "THRIFT" ? "the Closet" : "the Label"}.`,
    );
  }

  const clash = await db.product.findUnique({
    where: { catalog_slug: { catalog: targetCatalog, slug: product.slug } },
    select: { id: true },
  });
  if (clash) {
    throw new ValidationError(
      `A product with slug "${product.slug}" already exists in the other catalogue — rename this product's URL slug first, then switch.`,
    );
  }

  const crossCatalogueMemberships = product.collections.filter(
    (pc) => pc.collection.catalog !== targetCatalog,
  );
  const categoryCleared =
    product.category?.catalog != null && product.category.catalog !== targetCatalog;

  return db.$transaction(async (tx) => {
    if (crossCatalogueMemberships.length > 0) {
      await tx.productCollection.deleteMany({
        where: {
          productId,
          collectionId: { in: crossCatalogueMemberships.map((pc) => pc.collectionId) },
        },
      });
    }

    let thriftDetailsCreated = false;
    let thriftDetailsRemoved = false;
    if (targetCatalog === "THRIFT" && !product.thriftDetails) {
      await tx.thriftDetails.create({
        data: {
          productId,
          conditionGrade: "GOOD",
          measurements: {},
          flaws: [],
          isOneOfOne: true,
        },
      });
      thriftDetailsCreated = true;
    } else if (targetCatalog !== "THRIFT" && product.thriftDetails) {
      await tx.thriftDetails.delete({ where: { productId } });
      thriftDetailsRemoved = true;
    }

    const updated = await tx.product.update({
      where: { id: productId },
      data: {
        catalog: targetCatalog,
        status: "DRAFT",
        publishedAt: null,
        ...(categoryCleared ? { categoryId: null } : {}),
      },
    });

    await auditLog(tx, {
      adminUserId: admin.id,
      action: "product.switchCatalog",
      entityType: "Product",
      entityId: productId,
      before: { catalog: product.catalog, status: product.status },
      after: { catalog: updated.catalog, status: updated.status },
    });

    return {
      product: updated,
      removedFromCollections: crossCatalogueMemberships.length,
      thriftDetailsCreated,
      thriftDetailsRemoved,
      categoryCleared,
    };
  });
}

// ─────────────────────── Categories & collections ─────────────

async function assertCategoryInCatalog(
  db: PrismaClient,
  categoryId: string,
  catalog: CatalogType,
) {
  const cat = await db.category.findUnique({
    where: { id: categoryId },
    select: { catalog: true },
  });
  if (!cat) throw new ValidationError("Category not found.");
  if (cat.catalog != null && cat.catalog !== catalog) {
    throw new ValidationError("Category belongs to a different catalogue.");
  }
}

export async function createCategory(
  db: PrismaClient,
  admin: AdminUser,
  input: {
    catalog: CatalogType | null;
    slug: string;
    name: string;
    parentId?: string | null;
  },
) {
  assertSlug(input.slug);
  try {
    const cat = await db.category.create({
      data: {
        catalog: input.catalog,
        slug: input.slug,
        name: input.name,
        parentId: input.parentId ?? null,
      },
    });
    await auditLog(db, {
      adminUserId: admin.id,
      action: "category.create",
      entityType: "Category",
      entityId: cat.id,
      after: { catalog: cat.catalog, slug: cat.slug },
    });
    return cat;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new ValidationError(`A category with slug "${input.slug}" already exists.`);
    }
    throw e;
  }
}

export async function createCollection(
  db: PrismaClient,
  admin: AdminUser,
  input: {
    catalog: CatalogType;
    /** Omit to auto-generate from `name` (owner feedback, 2026-09-13, Part
     *  B3 — the "Create collection" form doesn't ask for one, matching
     *  `createProduct`). Pass an explicit value only for scripted/seed
     *  callers, including the two internal home-rail collections below. */
    slug?: string;
    name: string;
    description?: string | null;
    /** Never set from the admin "Create collection" form — only
     * `ensureHomeCollections()` creates an internal collection. */
    isInternal?: boolean;
  },
) {
  let slug: string;
  if (input.slug) {
    assertSlug(input.slug);
    const clash = await db.collection.findUnique({
      where: { catalog_slug: { catalog: input.catalog, slug: input.slug } },
      select: { id: true },
    });
    if (clash)
      throw new ValidationError(`slug "${input.slug}" is taken in this catalogue.`);
    slug = input.slug;
  } else {
    slug = await generateUniqueCollectionSlug(db, input.catalog, input.name);
  }
  const col = await db.collection.create({
    data: {
      catalog: input.catalog,
      slug,
      name: input.name,
      description: input.description ?? null,
      isActive: input.isInternal ? true : false,
      isInternal: input.isInternal ?? false,
    },
  });
  await auditLog(db, {
    adminUserId: admin.id,
    action: "collection.create",
    entityType: "Collection",
    entityId: col.id,
    after: { catalog: col.catalog, slug: col.slug },
  });
  return col;
}

/**
 * Idempotent — safe to call on every admin request that needs the home rails
 * to exist (Part B2: "created on first load in production if absent"). Never
 * called from the public home page itself: an absent collection there just
 * means "fall back to newest", identical in effect to an empty one, so the
 * storefront read path never needs to write.
 */
export async function ensureHomeCollections(
  db: PrismaClient,
  admin: AdminUser,
): Promise<void> {
  const specs: { catalog: CatalogType; name: string }[] = [
    { catalog: "THE_POOJA_EDIT", name: "Home page — New in" },
    { catalog: "THRIFT", name: "Home page — From the Closet" },
  ];
  for (const spec of specs) {
    const slug = HOME_RAIL_SLUG[spec.catalog];
    const exists = await db.collection.findUnique({
      where: { catalog_slug: { catalog: spec.catalog, slug } },
      select: { id: true },
    });
    if (!exists) {
      await createCollection(db, admin, {
        catalog: spec.catalog,
        slug,
        name: spec.name,
        isInternal: true,
      });
    }
  }
}

export async function setCollectionActive(
  db: PrismaClient,
  admin: AdminUser,
  id: string,
  isActive: boolean,
) {
  const col = await db.collection.update({ where: { id }, data: { isActive } });
  await auditLog(db, {
    adminUserId: admin.id,
    action: isActive ? "collection.activate" : "collection.deactivate",
    entityType: "Collection",
    entityId: id,
  });
  return col;
}

export async function addProductToCollection(
  db: PrismaClient,
  admin: AdminUser,
  collectionId: string,
  productId: string,
): Promise<void> {
  const [col, product] = await Promise.all([
    db.collection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { catalog: true },
    }),
    db.product.findUniqueOrThrow({
      where: { id: productId },
      select: { catalog: true },
    }),
  ]);
  if (col.catalog !== product.catalog) {
    throw new ValidationError(
      "Collection membership cannot cross catalogues (master §4).",
    );
  }
  const last = await db.productCollection.findFirst({
    where: { collectionId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  await db.productCollection.upsert({
    where: { productId_collectionId: { productId, collectionId } },
    update: {},
    create: { productId, collectionId, position: (last?.position ?? -1) + 1 },
  });
  await auditLog(db, {
    adminUserId: admin.id,
    action: "collection.addProduct",
    entityType: "Collection",
    entityId: collectionId,
    after: { productId },
  });
}

/** Rewrites `position` for exactly these product IDs, in this order, to
 * 0..n-1 in one transaction — the one place positions are ever written, so
 * gaps and duplicates can't accumulate (owner feedback, 2026-09-13, Part B3). */
async function normalizeCollectionPositions(
  db: PrismaClient,
  collectionId: string,
  orderedProductIds: string[],
): Promise<void> {
  await db.$transaction(
    orderedProductIds.map((productId, position) =>
      db.productCollection.update({
        where: { productId_collectionId: { productId, collectionId } },
        data: { position },
      }),
    ),
  );
}

export async function removeProductFromCollection(
  db: PrismaClient,
  admin: AdminUser,
  collectionId: string,
  productId: string,
): Promise<void> {
  await db.productCollection.deleteMany({ where: { collectionId, productId } });
  const remaining = await db.productCollection.findMany({
    where: { collectionId },
    orderBy: { position: "asc" },
    select: { productId: true },
  });
  await normalizeCollectionPositions(
    db,
    collectionId,
    remaining.map((r) => r.productId),
  );
  await auditLog(db, {
    adminUserId: admin.id,
    action: "collection.removeProduct",
    entityType: "Collection",
    entityId: collectionId,
    after: { productId },
  });
}

/** Swaps this product with its neighbour — the same up/down, swap-two-rows
 * pattern as `reorderImageAction` (src/app/admin/products/actions.ts). No
 * drag-and-drop library; these buttons work reliably on a phone. */
export async function reorderCollectionProduct(
  db: PrismaClient,
  admin: AdminUser,
  collectionId: string,
  productId: string,
  direction: "up" | "down",
): Promise<void> {
  const rows = await db.productCollection.findMany({
    where: { collectionId },
    orderBy: { position: "asc" },
    select: { productId: true },
  });
  const ids = rows.map((r) => r.productId);
  const idx = ids.indexOf(productId);
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (idx === -1 || swapIdx < 0 || swapIdx >= ids.length) return; // already at an end
  [ids[idx], ids[swapIdx]] = [ids[swapIdx], ids[idx]];
  await normalizeCollectionPositions(db, collectionId, ids);
  await auditLog(db, {
    adminUserId: admin.id,
    action: "collection.products.update",
    entityType: "Collection",
    entityId: collectionId,
    after: { reordered: productId, direction },
  });
}

// ─────────────────────── Admin collections screens ───────────────────────

export async function listCollectionsAdmin(db: PrismaClient) {
  const rows = await db.collection.findMany({
    orderBy: [{ isInternal: "desc" }, { catalog: "asc" }, { name: "asc" }],
    include: { _count: { select: { products: true } } },
  });
  return rows.map((c) => ({
    id: c.id,
    catalog: c.catalog,
    slug: c.slug,
    name: c.name,
    isActive: c.isActive,
    isInternal: c.isInternal,
    productCount: c._count.products,
  }));
}

const COLLECTION_PRODUCT_SELECT = {
  id: true,
  title: true,
  slug: true,
  status: true,
  publishedAt: true,
  variants: { select: { pricePaise: true } },
  images: {
    where: { isPrimary: true },
    take: 1,
    select: { publicUrl: true, bucket: true, path: true, altText: true },
  },
} satisfies Prisma.ProductSelect;

export async function getCollectionAdmin(db: PrismaClient, id: string) {
  return db.collection.findUnique({
    where: { id },
    include: {
      products: {
        orderBy: { position: "asc" },
        include: { product: { select: COLLECTION_PRODUCT_SELECT } },
      },
    },
  });
}

export async function updateCollection(
  db: PrismaClient,
  admin: AdminUser,
  id: string,
  input: { name: string; description?: string | null; isActive?: boolean },
): Promise<void> {
  const existing = await db.collection.findUniqueOrThrow({ where: { id } });
  const col = await db.collection.update({
    where: { id },
    data: {
      name: input.name,
      description: input.description ?? null,
      // The active toggle is hidden on an internal collection's edit screen —
      // its visibility is governed entirely by `isInternal`, never applied here.
      ...(existing.isInternal ? {} : { isActive: input.isActive ?? existing.isActive }),
    },
  });
  await auditLog(db, {
    adminUserId: admin.id,
    action: "collection.update",
    entityType: "Collection",
    entityId: id,
    before: {
      name: existing.name,
      description: existing.description,
      isActive: existing.isActive,
    },
    after: { name: col.name, description: col.description, isActive: col.isActive },
  });
}

/** Published products in this collection's catalogue, not already a member —
 * backs the "Add product" search box. */
export async function searchAddableCollectionProducts(
  db: PrismaClient,
  collectionId: string,
  catalog: CatalogType,
  q: string,
) {
  const query = q.trim();
  if (query.length < 2) return [];
  const existing = await db.productCollection.findMany({
    where: { collectionId },
    select: { productId: true },
  });
  const excludeIds = existing.map((e) => e.productId);
  return db.product.findMany({
    where: {
      catalog,
      status: "PUBLISHED",
      publishedAt: { not: null },
      ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
      OR: [
        { title: { contains: query, mode: "insensitive" } },
        { slug: { contains: query, mode: "insensitive" } },
      ],
    },
    orderBy: { title: "asc" },
    take: 10,
    select: {
      id: true,
      title: true,
      images: {
        where: { isPrimary: true },
        take: 1,
        select: { publicUrl: true, bucket: true, path: true, altText: true },
      },
    },
  });
}

/**
 * The product-page shortcut (Part B4): "Feature on home page" adds this
 * product at position 0 of its own catalogue's home rail; if it's already
 * there, the same control removes it. `ensureHomeCollections` runs first so
 * this works even on a product page visited before `/admin/collections` ever
 * was.
 */
export async function toggleFeatureOnHomePage(
  db: PrismaClient,
  admin: AdminUser,
  productId: string,
  catalog: CatalogType,
): Promise<void> {
  await ensureHomeCollections(db, admin);
  const slug = HOME_RAIL_SLUG[catalog];
  const col = await db.collection.findUniqueOrThrow({
    where: { catalog_slug: { catalog, slug } },
    select: { id: true },
  });
  const existing = await db.productCollection.findUnique({
    where: { productId_collectionId: { productId, collectionId: col.id } },
  });
  if (existing) {
    await removeProductFromCollection(db, admin, col.id, productId);
    return;
  }
  await db.$transaction([
    db.productCollection.updateMany({
      where: { collectionId: col.id },
      data: { position: { increment: 1 } },
    }),
    db.productCollection.create({
      data: { productId, collectionId: col.id, position: 0 },
    }),
  ]);
  await auditLog(db, {
    adminUserId: admin.id,
    action: "collection.products.update",
    entityType: "Collection",
    entityId: col.id,
    after: { productId, position: 0 },
  });
}
