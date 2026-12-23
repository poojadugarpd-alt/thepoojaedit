# PoojaEdit — Handover Summary

Written 2026-09-16, refreshed 2026-10-20 (through D-171), for moving work to a different environment/tool (another
Claude Code session, Cursor, ChatGPT, a human dev, etc.). Everything here is
verifiable in this repo — treat it as a map, not a source of truth; re-check
against the actual files/`git log`/`docs/decisions.md` before relying on a
specific detail.

## 0. Start here (switching computers)

> **25 Nov 2026: the store now runs on Cloudflare Workers, not Vercel (D-187).**
> Deploy with `npm run cf:deploy` from the poojadugar Mac. Production keys are in
> the gitignored `.secrets/` folder there (never in git); every key was replaced
> during the move, so old Vercel/`.env` copies are dead.

1. `git pull` on `main`. Everything from 2026-10-07 is on GitHub, including
   the UTM attribution work (D-136, merged the same evening).
2. Read §5–§8 below, then the bottom of `docs/decisions.md` (D-135 → D-171).
   **Since D-171 this repo also holds the editing-service site in `studio/`**
   (Cloudflare, separate app). Read `docs/ONE-ROOF.md` for how the two fit.
3. Local setup: `npm install`, `npm run db:dev` in one terminal, then
   `npm run check`, `npm run test:integration` and
   `npm run test:e2e:local -- --project=chromium` to confirm a clean baseline.
   **`.env.local` points at the remote dev Supabase project.** When creating a
   migration, override `DIRECT_URL`/`DATABASE_URL` with a local
   `postgresql://postgres:postgres@127.0.0.1:5433/<new db>` so
   `prisma migrate dev` never touches a remote database.
4. Facts that live in the `poojadugar` Mac's Claude notes, not in this repo:
   - Owner decisions are asked as pop-up multiple-choice questions, not long
     text lists.
   - The Instagram audit and experiment (6 Oct – 3 Nov, review 3 Nov) live in
     `~/Documents/Pooja Instagram/` on the `poojadugar` Mac; read its
     `HANDOFF.md`. Owner rule: Closet pieces sell only via `/closet`
     (dm2buy retired). Closet drops are created as DRAFT and published by hand
     at 8pm.
   - In Chrome, the Pooja profile (GitHub `poojadugarpd-alt`) is the one to
     use for this project.

## 1. What this is

**PoojaEdit** ("The Pooja Edit + Thrift Store") — a live, production
e-commerce site for a solo Instagram-led Indian fashion seller. One brand,
two catalogs: `THE_POOJA_EDIT` (new apparel) and `THRIFT` (one-of-one resale
pieces). Owner/operator: Pooja Dugar (real person, actively using the admin
panel daily). This is **not a demo or prototype — real customers place real
orders on it today.**

Repo: `~/Documents/PoojaEdit` (own git repo). GitHub: `poojadugarpd-alt/thepoojaedit`
(private). Push auth per Mac: on the `poojadugar` macOS account, `origin`
is SSH (`git@github.com:poojadugarpd-alt/thepoojaedit.git`) with
`~/.ssh/id_ed25519` added to GitHub as "PoojaEdit Mac" on 2026-10-07, so it
pushes directly. Check how the other Mac authenticates before relying on it
(it previously pushed `186fbab` successfully).

Live production URL: **`https://thepoojaedit.in`** (Vercel, since the D-131
cutover; `https://thepoojaedit.vercel.app` remains a working alias).

## 2. Stack (fixed by `docs/01-master-specification.md`, do not casually change)

Next.js 16.4.x App Router (D-176; was 15.5) + React 19 + Node **22.x** (pinned — `engines`,
`.nvmrc`, Vercel Project Settings all agree; something drifted to 24.x once,
was fixed) · Tailwind v4 + shadcn/ui · **Prisma 7** (`@prisma/adapter-pg`;
`prisma@latest` resolves to a v8 RC — always pin 7 explicitly) · Supabase
(Postgres + Auth + Storage) · Razorpay (payments) · Shadowfax (last-mile
shipping — replaced Shiprocket early on, see D-59) · Inngest (background
jobs/crons) + a transactional-outbox pattern · Resend (email) + WhatsApp
Cloud API (deferred, see §6) · Sentry + Pino. **npm**, not pnpm.

Two Supabase projects:
- **Production**: `poojaedit-prod`, ref `fizwboogbaeximscatsk`, ap-south-1 (Mumbai).
- **Dev/staging**: the original `poojaedit` project, ref `rewfxtqhuvyfsbteyvvm`, ap-northeast-1 (Tokyo). Vercel Preview/Development point here.

## 3. How this was built — read before changing workflow

Driven by two owner-supplied docs: `docs/01-master-specification.md`
(architecture, stable) and `docs/02-execution-playbook.md` (the original
14-phase build plan, 0–13). All 14 phases are done; the project is now in
**ongoing post-launch operation** — owner reports a bug or asks for a
feature, it gets diagnosed/built/verified in one pass, logged, shipped.

**Every non-trivial decision is logged in `docs/decisions.md`** (currently
through **D-174**) — one row per decision with *what*, *when*, *why*. This is
the single best file to skim for real history; it's more reliable than this
handover doc for anything past 2026-10-07. `docs/build-progress.md` covers
the original phase-by-phase build (stops at Phase 12 — later work lives in
`decisions.md` instead, not backfilled there).

Working norms observed throughout, worth continuing:
- Verify claims against real evidence (real Postgres integration tests, real
  browser checks, real deploy checks) — not assumed passing.
- One additive migration per real schema need; never `prisma db push`/`reset`
  against data that matters; expand→backfill→validate→switch→contract.
- `npm run verify` = lint + typecheck + unit + build + integration (real PG)
  + e2e + `npm audit`. Run before calling anything done.
- No redesign without being asked — [[feedback-ui-ux-incremental-only]] does
  NOT apply here (a Rhode-style redesign was explicitly requested and done),
  but incremental fixes stay incremental.
- Money/inventory correctness gets extra scrutiny (see §9's real bugs found).

## 4. Docs map (`docs/`)

| File | Purpose |
| --- | --- |
| `01-master-specification.md` | Fixed architecture/spec |
| `02-execution-playbook.md` | Original 14-phase build plan (historical) |
| `build-progress.md` | Phase-by-phase build log through Phase 12 |
| `decisions.md` | **The real changelog** — D-1 through D-140, read this |
| `acceptance-evidence.md` | AC-01..AC-18 status matrix |
| `release-candidate.md` | 8 launch blockers + status (most now closed, see §6) |
| `deferred-scope.md` | Explicitly out-of-scope items |
| `module-map.md`, `compatibility-plan.md` | Architecture reference |
| `integration-setup.md`, `supabase-setup.md`, `operations-runbook.md` | Provider setup + on-call/runbook |
| `admin-pwa-*.md` | The installable admin PWA + push notifications sub-effort |
| `plan-owner-requests-2026-10.md` | Plan + owner answers for D-137–D-140 (all shipped) |
| `ONE-ROOF.md` | All Pooja work: store (root) + studio (`studio/`) + PR; read first (D-171) |
| `briefs/pooja-website-agent-brief*.md` | Parked `/picks` + `/styling` brief and its assessment (§8, item 7) |

Project-scoped Claude Code tooling (commit `9328414`, 2026-09-21) lives in
`.claude/` + `.mcp.json`: context7 + Supabase (dev/staging, read-only) MCP
servers; a hook blocking raw `prisma migrate reset`/`db push`/`db execute`
outside the `npm run db:*` scripts; a format+typecheck-on-edit hook; skills
`log-decision`, `db-migration`, `structured-data-audit`, `llms-txt`; subagents
`money-safety-reviewer`, `e2e-unblocker`, `seo-aeo-reviewer`.

## 5. Current live state (as of `4861adc`, 2026-10-20)

`main` == `origin/main` == what's deployed. Vercel auto-deploys `main` to
Production and runs `prisma migrate deploy` first (`scripts/vercel-migrate.mjs`,
Production only).

**Infrastructure**
- **Live on `https://thepoojaedit.in`** since 2026-09-27 (D-131): GoDaddy
  `A @` → 216.198.79.1, `CNAME www` → Vercel; `www` 308s to the apex.
  `thepoojaedit.vercel.app` stays a live production alias, and the
  Razorpay/Shadowfax webhooks + Inngest app URL deliberately still point at it.
- Production runs `APP_ENV=production` with **Shadowfax's production token**
  (D-131) and **Razorpay LIVE keys** + a live webhook on `thepoojaedit.in`
  (D-134). Neither has a verified real transaction yet: the first real order
  is the proof for both.
- Old Shopify URLs 308 to their new-site equivalents (D-131). The two
  `untitled-jul…` handles go to TPE Set 1 White/Black (D-135).
- **Product images** are built at read time (`src/lib/storage-url.ts`). A
  cached Storage URL keeps its own object path and only gets the current
  project host. Don't trust `ProductImage.bucket/path` for rows from the
  Shopify import: their `bucket` is the placeholder `legacy-import`. Building
  from it broke every imported image for about 15 minutes on 2026-10-07; fixed
  in `1190569` (logged under D-135).

**SEO / AEO and search accounts (2026-10-20, D-172–D-174)**
- Plan: `~/Documents/Pooja-SEO-AEO-Plan.md`; status page (owner-facing):
  https://claude.ai/artifact/XBVpviqzn2HYLXVY7FYUwB. Scope agreed with the owner:
  websites only (Label, Closet, Styling, studio); Instagram/YouTube not started.
- **Store (D-172):** site-wide `Person` JSON-LD (`#pooja-dugar`, `sameAs`
  Instagram/YouTube/@poojasclosett/studio/LehLah) in `src/lib/organization-jsonld.ts`;
  home canonical; footer "Video editing" → studio + YouTube; `/styling` search title
  "Personal Shopping & Styling in Delhi NCR | Pooja Dugar" + Service JSON-LD
  (`src/lib/styling-jsonld.ts`); `itemCondition` on products; Closet SEO titles
  "<title>, Size X · Pre-loved" (`src/lib/seo-title.ts`); `public/llms.txt` rewritten.
- **Sold Closet pieces now leave the shop at once (D-172, replaces D-143's 3 days):**
  dropped from every list/search/rail and the sitemap; a sold URL 307s to /closet,
  an ARCHIVED slug 308s to /closet (drafts never redirected); archive cron grace 0.
  The Sold-out switch on a one-of-one Closet piece hides it the same way.
- **Label (D-173):** all 27 products have owner-approved `metaTitle`/`metaDescription`
  and an opening line in the description (entered via Admin). `raktima-kurti-copy` →
  `yashvi-kurti`, `shreya-kurti-copy` → `keepa-kurti`, with 308s in `next.config.ts`
  (the product editor does not redirect old slugs — add a redirect for any rename).
- **Studio (D-174):** `/reels` `/youtube` `/carousels` `/graphics` service pages
  (footer-only), brands row, FAQ, sitemap/robots/llms.txt, OG image, alt text, shared
  Person `@id`. Deployed with `npm run cf:deploy` from `studio/` (this Mac's wrangler
  is logged in as vinayakch17). Bing tag `msvalidate.01` in `studio/app/layout.tsx` —
  keep it.
- **Service content pages (2026-10-21, D-175):** `/styling/nri` (lead: most
  styling clients are abroad), `/styling/personal-stylist-cost`,
  `/styling/wedding-shopping`, plus questions and guide links on `/styling`. Copy in
  `src/features/styling/guides.ts` (owner-approved; the cost guide's intro quotes her
  fees in words, so update it if she changes fees in Admin). Studio `/pricing` and
  `/ugc` (copy in `studio/lib/pages.ts`). Drafts and research:
  `~/Documents/Pooja-Service-Pages/`.
- **Google Search Console:** Domain property `sc-domain:thepoojaedit.in` (Pooja's
  Google account) covers the store and the studio. Verified by a TXT record on `@` in
  Cloudflare DNS — **never delete it**. Store sitemap: Success (103 URLs). Studio
  sitemap: "Couldn't fetch / temporary processing error" on 20 Oct although Googlebot
  fetches the studio fine (home page indexed); re-submitted, recheck ~23 Oct.
  Per-URL "Request indexing" hits a burst limit after a few requests.
- **Bing Webmaster Tools:** store imported from Search Console; studio added and
  verified by meta tag; both sitemaps submitted.
- **Google Business Profile (styling):** "Pooja Dugar", Image Consultant + Stylist,
  service area Delhi/Gurugram/Noida (no public address), Mon–Fri 09:30–16:30, phone +
  WhatsApp, website `/styling?utm_source=google&utm_medium=organic&utm_campaign=gbp`,
  description, portrait, 4 services, women-owned. **Not verified yet — owner to press
  Get verified.** No profile for video editing (online-only isn't eligible).

**Deployed hidden 2026-10-11/12: `/styling` (D-162) and Looks (D-163)**
- Both are live in code but **unpublished**: `/styling`, `/looks` and every
  `/looks/<slug>` return 404 to shoppers; nothing shows in the home page,
  footer, About or sitemap until published. Signed-in admins see drafts with
  a banner. Both migrations (`20261011153151_styling_enquiries`,
  `20261011164408_looks`) were applied by the production build.
- Superseded on 2026-10-20: `/styling` is now published and Looks was
  removed; see "Shipped 2026-10-20" below.
- Styling: Admin → Styling → Edit page (intro, up to 4 offers with fees,
  steps, abroad note, portrait, enquiry email; Publish needs ≥1 offer and a
  valid email). Enquiries land in Admin → Styling (email to the enquiry
  address with reply-to = the client, plus a phone push; the push can be
  switched off in Settings → "A styling enquiry comes in"). Optional home
  block: Admin → Home → Layout → "Personal styling" (off by default).
- (Removed 2026-10-20, D-168.) Looks: Admin → Looks → type a title → add up to 12 own Label/Closet pieces
  (no affiliate items for now), cover (falls back to the first piece's
  photo), caption, Instagram link → Preview → Publish. "Copy link" gives the
  Instagram URL with `utm_medium=look&utm_campaign=<slug>`.
- Untested on production: a real enquiry email/push and a real cover upload
  (both covered by local e2e only).
- Screenshot preview shown to the owner:
  https://claude.ai/artifact/1XqoAbF24hXrDgcmBrtimd

**Shipped 2026-10-20 (D-165 → D-170, all live on production)**
- **Functions run in Mumbai (D-170).** `vercel.json` pins `regions: ["bom1"]`,
  next to the ap-south-1 database. Before this every query crossed from
  `iad1` (~230 ms each) and the Closet page took ~6 s; now ~0.2–0.3 s TTFB on
  Closet, Label, product, Styling and search. Check `x-vercel-id` shows
  `bom1::bom1`. Do not remove this file.
- **`/styling` published (D-165)** from Pooja's admin on the user's request.
  Offer typos fixed and ₹ added to fees (content edit, not code). Portrait
  still not uploaded; home-page "Personal styling" block still off.
  Two "Connect Now" WhatsApp buttons (hero + beside the form's Send enquiry)
  open `wa.me/919971572036` with a prefilled message (constant in
  `src/app/styling/page.tsx`).
- **Styling carousels (D-166).** Admin → Styling now has tabs Enquiries ·
  Page · My designs · Testimonials · Gallery. My designs (≤30 photos +
  captions, editable heading/intro), Testimonials (≤20; name, detail, quote,
  ≤4 photos each), Gallery (≤30, no heading). Stored in `styling.content`
  (`designs`, `testimonials`, `gallery`, headings); photos use the portrait's
  signed-upload flow (R2, `home/styling-*/`). Each section shows on
  `/styling` only once it has content. Code: `src/app/admin/styling/
  {designs,testimonials,gallery}`, `photo-actions.ts`, `save-styling.ts`,
  `src/features/styling/rail.tsx`. Not yet exercised with a real upload on
  production by us (owner said "done" after adding content).
- **Header (D-167).** Label · Closet · Styling & Shopping · Shop Looks.
  "Shop Looks" is an external link (new tab) to Pooja's LehLah page
  `https://lehlah.club/poojadugar?utm_source=thepoojaedit&…`. Phones: logo +
  Cart on row 1, the four links on row 2 ("Styling" short label); tablets
  (<1024px) two rows; laptops one row. The Styling link is static, so if
  `/styling` is ever unpublished, remove it from `site-header.tsx`.
- **Own Looks feature removed (D-168).** Admin → Looks, `/looks`, its e2e +
  integration tests and sitemap entries are gone. The empty `Look` /
  `LookItem` tables remain in the database (no migration written).
- **Timed sale (D-169).** Admin → Discount codes → Sale: catalog (Closet /
  Label / Everything), % off, end time (IST). Setting `sale.current`, logic in
  `src/server/sale`. While live: catalog pages strike through the pre-sale
  price, `computeQuote` charges the sale price (part of the quote hash),
  and the announcement bar shows a maroon countdown. Ends by itself; "End
  sale now" button. Discount codes stack on top. First run: **Closet 30% off,
  2026-10-20 13:3x → 2026-10-21 00:00 IST.** Not verified on production: the
  server-side total at "Review order" (needs an address); check the first
  sale-period order's line prices in Admin → Orders. Known gaps: the cart
  shows the price from when the item was added (checkout re-prices); the
  listing price filter uses regular prices; the home page may show sale
  prices for ≤5 min after the end.

**Shipped 2026-10-07 (owner requests A–D; plan in `docs/plan-owner-requests-2026-10.md`)**
- **D-137 Shipping:** Label-only orders ship free; any Closet item makes the
  order ₹100, charged once. Decided in `computeQuote`; amounts in the
  `shipping.rules` setting (`fees.labelOnlyPaise` / `fees.withClosetPaise`).
- **D-138 Sold out switch:** `Product.markedSoldOut`. A checkbox under Status
  in the product editor. The product stays listed (sinks to the end, "Sold out"
  tag), can't be bought, and keeps its stock.
- **D-139 Closet sizes and quantity:** new Closet items start unticked
  "Only one piece (one of one)". Per-size measurements live in
  `ProductVariant.measurements`. Also fixed: unticking one of one and adding a
  size in one save used to be rejected.
- **D-140 Discount codes:** Admin → Discount codes (`/admin/discounts`).
  % or ₹ off; Label, Closet or both; minimum, dates, usage limit. Shoppers
  apply them at Review & pay. Uses are counted live (cancelled and abandoned
  unpaid orders don't count), and the code row is locked at placement.

**None of D-138–D-140's admin screens have been clicked by a human on the live
site yet.** Worth one quick try each (see §8, item 1).

**D-150 on production (checked 2026-10-07 night in the live admin):** the
2-minute `sweep-reservations` cron works. Abandoned order `PE-261007-ZCXN45`'s
holds were released as "expired" at 6:08 pm, two tees went back on sale and
both sweat shorts then sold to `PE-261007-CT28KP`. **Still unverified:**
Razorpay's `timeout` closing Checkout at hold end, and the `refund-late-capture`
Inngest function firing (no late double-buy has happened yet; the Inngest
dashboard isn't signed in on the Pooja Chrome profile). `PE-261007-ZCXN45` is a
real customer's unpaid order whose shorts are now sold: contact her or cancel it.

**Shipping outside Shadowfax (D-152, 2026-10-08):** order page → "Link
existing AWB" attaches a shipment booked on the Shadowfax360 dashboard or with
another courier. Non-Shadowfax shipments are `provider = "manual"`: set their
status with Mark shipped / Mark delivered. **Admin → Other courier (D-153)**
collects every paid order Shadowfax couldn't book, with a Delhivery-by-default
AWB box; the customer's AWB email carries Delhivery's tracking link.
`PE-261007-9W2XQ5` (Mumbai 400097, not served by Shadowfax) is waiting there.
The `TPJ-683BAADFB40D` "callback for an unknown shipment" task (16 Sept) is a
setup-era test callback; close it with a reason.

**Inngest sync after deploys:** a deploy that adds or changes an Inngest
function isn't picked up until `curl -X PUT https://thepoojaedit.vercel.app/api/inngest`
is run (D-97, re-confirmed D-154: it returned `modified: true` and the new cron
then ran). Do it after every such deploy.

**Older, still true**
- Admin "Cancel order" works for `PROCESSING` orders with a booked but
  uncollected Shadowfax pickup (D-133). The real Shadowfax cancel API has
  never run (fake provider in tests only).
- Admin image uploads are compressed client-side (D-135).
- Local e2e: `npm run test:e2e:local` (`scripts/e2e-local.sh`) uses a fresh
  local Postgres DB + `DEV_ADMIN_AUTH=1`. CI runs Chromium only; WebKit isn't
  installed on the `poojadugar` Mac.

## 6. What's still open

1. **GST/tax/invoice config**: agreed values are legal name "The Pooja Edit",
   GSTIN `09ADWPD2873P1ZM` (Shadowfax profile, UP), supplier state Haryana (06),
   Gurugram pickup address (must not change). The owner has **not** let
   `business.profile` be saved yet, so invoices stay DRAFT-watermarked.
2. **Supabase Storage quota**: the org was over the Free-plan 1 GB. The dev
   project's Storage was emptied (D-132, ≈519 MB freed). Re-check usage
   before the grace period ends on **2026-10-23**.
3. **Dev Supabase migrations: done.** Checked 2026-10-07 night with
   `npm run db:migrate:status` (`.env.local` → `aws-0-ap-northeast-1`, the
   Tokyo dev project): all 10 migrations applied, "Database schema is up to
   date". Migrations still apply automatically only on Production deploys
   (`scripts/vercel-migrate.mjs`); apply new ones to dev by hand with
   `npm run db:migrate:deploy`.
   **Cleanup pending:** ~30 junk discount codes (`T` + 6 letters/digits,
   ₹200 off Closet, active) were created in that dev database on 2026-10-07
   night by an e2e run started outside `scripts/e2e-local.sh`. The owner is
   deleting them. Production is unaffected (only `POOJA10` there).
4. **npm audit (D-151): fixed for production dependencies.** CI now blocks on
   `npm audit --omit=dev --audit-level=high` (0 findings). The full audit
   still runs report-only: its only high finding is `braces` <=3.0.3 inside
   `eslint-config-next` → `fast-glob`, dev-only, with no fixed release yet.
   When `braces` (or a `@next/eslint-plugin-next` without `fast-glob` 3.3.1)
   ships a fix, upgrade and consider making the full audit blocking again.
5. **Shadowfax**: no self-serve label-download or COD-remittance API, so this
   needs their account manager.
6. **WhatsApp (Meta)**: deferred by the owner. Email (Resend) is live.
7. **Phase 13 operational drills**: backup/restore, rollback and budget
   alerts are not done.

## 7. What we worked on most recently (2026-09-15 → 2026-10-20)

Full detail in `docs/decisions.md`.

| When | Decision | What |
| --- | --- | --- |
| 09-15 | D-121, D-122 | Single-page admin product editor; real measurements form |
| 09-16 | D-123–D-127 | Quantity-picker fixes, stuck new-product recovery, Label ↔ Closet move |
| 09-21 | D-128–D-130 | SEO/AEO/GEO JSON-LD, `llms.txt`, policy copy + FAQ JSON-LD |
| 09-27 | D-131 | Domain cutover to Vercel, prod `APP_ENV`, Shadowfax prod token, legacy-URL redirects |
| 09-27 | D-132 | Image outage after emptying dev Storage; `publicUrl` repointed to prod |
| 09-27 | D-133 | Cancel an order with a booked but uncollected Shadowfax pickup |
| 09-27 | D-134 | Razorpay LIVE keys + live webhook in Production |
| 10-07 | D-135 | Hardening deployed (merge `48c28bc`); same-day image regression fixed (`1190569`); "Product created." banner fix |
| 10-07 | D-136 | UTM attribution on orders (built 10-03, merged 10-07 with a cookie-encoding fix) |
| 10-07 | D-137 | Shipping: Label free, ₹100 once with any Closet item |
| 10-07 | D-138 | Sold out switch |
| 10-07 | D-139 | Closet sizes, quantity and per-size measurements |
| 10-07 | D-140 | Discount codes |
| 10-07 | D-141–D-148 | Other Mac: image-quota outage fix, photo ordering, sold-Closet archive, checkout credentials outage, required email + AWB email, test orders, new-order "cha-ching", unpaid checkouts hidden (see §8 item 0 and `decisions.md`) |
| 10-07 | D-149 | Product thumbnails on the admin order page |
| 10-07 | D-150 | Payment window = stock hold; late double-buy auto-refund; "On hold" label |
| 10-07 | (`2e280fc`) | Admin and order-page times shown in India time (were UTC, 5h30m early) |
| 10-07 | D-151 | Maintenance: vitest 4, Next 15.5.27, audit gate on prod deps, Prettier on all code |
| 10-08 | D-152 | Link existing AWB (Shadowfax360 or another courier, manual status); unconfirmed-PIN task |
| 10-08 | D-153 | Admin "Other courier" tab, Delhivery default, tracking link in AWB email |
| 10-08 | D-154 | Unpaid checkouts auto-cancelled after 30 min (no email); late payment on a cancelled order refunded |
| 10-08 | D-155 | Flaky discount e2e fixed (Next router bug; reload after create) |
| 10-08 | D-156 | Shadowfax360-dashboard orders (TPJ-…) no longer raise "unknown shipment" alerts |
| 10-08 | D-157 | Low stock list removed from the admin Overview |
| 10-08 | D-158 | Product photos shrunk to 1600 px via Settings → Compress large photos (originals kept) |
| 10-08 | D-159 | Public photos moved to Cloudflare R2 (`img.thepoojaedit.in`) |
| 10-08 | D-160 | Two admin e2e flakes fixed ("Product created." banner, …) |
| 10-08 | D-161 | Supabase photo copies backed up to the Mac and deleted |
| 10-11 | D-162 | Personal Styling page `/styling` + enquiry inbox (deployed hidden) |
| 10-11 | D-163 | Looks: "Shop this Reel" pages at `/looks/<slug>` (deployed hidden) |
| 10-15 | D-164 | iPhone admin app: new-order chime re-unlocks after backgrounding |
| 10-20 | D-165 | `/styling` published; WhatsApp "Connect Now" buttons; offer copy fixed |
| 10-20 | D-166 | Admin → Styling tabs: My designs, Testimonials, Gallery carousels |
| 10-20 | D-167 | Header: Styling & Shopping + Shop Looks (→ LehLah); 2-row phone header |
| 10-20 | D-168 | Own Looks feature removed (tables kept) |
| 10-20 | D-169 | Timed sale (Admin → Discount codes → Sale); Closet 30% till midnight |
| 10-20 | D-170 | Vercel functions pinned to `bom1`; pages ~6 s → ~0.25 s |
| 10-20 | D-171 | Studio site moved into this repo under `studio/` (still on Cloudflare) |
| 10-20 | D-172 | SEO/AEO pass on the store; sold Closet pieces hidden straight away |
| 10-20 | D-173 | Label SEO titles/descriptions (27, owner-approved); two `-copy` slugs renamed with redirects |
| 10-20 | D-174 | Studio SEO: service pages, FAQ, brands row, sitemap/robots/llms.txt, schema |
| 10-20 | (no D) | Search Console (domain property), Bing (both sites), Google Business Profile created (unverified) |
| 10-21 | D-175 | Service pages: `/styling/nri`, `/styling/personal-stylist-cost`, `/styling/wedding-shopping`, FAQ on `/styling`; studio `/pricing`, `/ugc` |
| 10-22 | D-179 | Label pieces get per-size measurements in Admin and a Size & measurements block on the product page |
| 10-22 | D-178 | "Notify me" pieces: email sign-up instead of Add to cart, waiting list in Admin |
| 10-21 | D-177 | IndexNow: Bing is pinged when a product is published/changed (key file in `public/`) |
| 10-21 | D-176 | Store and studio on Next.js 16.4.2 (Next 15 left support); 7 react-hooks lint warnings to rework; `middleware.ts` → `proxy.ts` still to do |
| 11-02 | D-180 | SEO content round: `/styling/wedding-shopping-delhi`, new FAQs, studio `/fashion-creators`, `/how-to-become-a-ugc-creator` |
| 11-02 | D-181 | Client reviews for styling and studio: `Review` + `ReviewInvite` models, `/api/reviews`, `/review` pages, Admin Reviews |
| 11-05 | D-182 | Hub-and-Spoke SEO/AEO: Home styling section enabled, `/styling/usa` and `/styling/uk` geo-guides, `/virtual-styling` rewrites, international Service schema, studio global creator targeting |
| 11-05 | D-183 | Category SEO metadata (`/label`, `/closet`), studio deployed to Cloudflare Workers (`5c4be426`), IndexNow ping sent (HTTP 200) |

Note on history: the other Mac pushed a backfill of D-131–D-133
(`186fbab`) that guessed D-131 = redirects only and D-132 = unknown. The
rows in `decisions.md` now are the original ones written on 2026-09-27; the
backfill was superseded in the 2026-10-07 merge.

## 8. What's planned / next up

**From 2026-10-20:**
- Look at the first order placed during the Closet sale (20 Oct afternoon →
  midnight) and confirm its Closet lines were charged at 70% of list.
- Confirm the sale bar disappeared and prices reverted after 00:00 IST on
  21 Oct (nothing to switch off; `sale.current` stays saved with `active`).
- `/styling`: optional home-page block (portrait is uploaded).
- SEO (D-172–D-174): owner to verify the Google Business Profile; then add the
  on-site/online appointment attributes. ~23 Oct: studio sitemap should read Success in
  Search Console. ~27 Oct: check the new Label titles and studio pages in Search
  Console. Not started: Instagram + YouTube items in the plan (first: the YouTube
  upload description template still links the retired dm2buy closet).
- Supabase grace period ends 23 Oct: re-check the usage page (§8 R2 note).
- Optional: drop the empty `Look`/`LookItem` tables in a migration.

**DONE 2026-10-08: photos → Cloudflare R2 (D-159).** Cloudflare account
Poojadugar.pd@gmail.com (Pooja Chrome profile) now runs `thepoojaedit.in` DNS
(GoDaddy is still the registrar; every record is DNS only / grey cloud, so
Vercel serves the site and Resend mail records are unchanged). R2 bucket
`thepoojaedit-photos` (APAC) is served at `img.thepoojaedit.in`. Its CORS rule
allows PUT/GET/HEAD from thepoojaedit.in, www and thepoojaedit.vercel.app.
The five `R2_*` / `NEXT_PUBLIC_R2_PUBLIC_URL` vars are in Vercel Production,
with the two keys stored as Secret. New admin uploads go to R2. Admin →
Settings → "Move photos to R2" moved all product photos and both home banners
(see D-159 for the two fixes the run needed).
The Supabase copies were backed up to
`~/Documents/PoojaEdit-backups/supabase-photos-2026-10-08/` (973 files,
720.6 MB) and deleted from Supabase the same day (D-161). Re-check the
Supabase usage page before the grace period ends on 23 Oct.

0. **From 2026-10-07 evening (Closet drop + image outage):**
   - 24 one-of-one Closet pieces were added as **DRAFT** (owner publishes at
     8pm). Titles end in a colour where they would otherwise repeat.
   - **D-141:** Vercel image optimization hit its plan quota (402), blanking
     product photos; `images.unoptimized: true` now serves Supabase files
     directly (`cc7250a`, live, verified 200). Photos are now 0.5–2.7 MB
     each, so pages are heavy on mobile. Follow-up: shrink the Shopify-era
     originals, or upgrade Vercel and remove the flag.
   - **D-144:** checkout was broken on production (Shadowfax token and
     Razorpay live keys both rejected with 401). Owner replaced both; first
     live end-to-end order `PE-261007-QXQANN` proved Razorpay capture, invoice
     and a real Shadowfax shipment (AWB `SF40396589404`). That order is a
     test: cancel + refund it in admin, and archive "TEST ITEM - please ignore".
   - **D-143:** 42 sold Closet pieces archived via the new "Hide sold Closet
     pieces now" button (admin → Products → Sold). Going forward an hourly
     Inngest cron (`archive-sold-closet`) archives a Closet piece 3 days after
     it sells. **Unverified:** that Inngest has picked up the new function and
     the cron actually fires in production (no prod Inngest cron has been
     verified end-to-end yet; check the Inngest dashboard). Archived product
     URLs now return 404.
   - **Fixed (D-142):** multi-photo upload no longer makes the last photo
     primary; "Primary" moves the photo to the front without creating
     position ties; ↑/↓ work again (old ties heal on the next click);
     deleting the primary promotes the next photo. The buttons take ~5 s to
     show their result on production.

1. **Try the new admin features once on the live site** (needs an admin
   login): tick and untick Sold out on a product; create a Closet item with two
   sizes; create a discount code, apply it at live checkout without paying,
   then switch the code off.
2. **UTM attribution (D-136) is live** from 2026-10-07. Orders placed after
   a visit to a tagged link
   (`?utm_source=instagram&utm_medium=<bio|story|reel>&utm_campaign=…`) show
   "via source / medium / campaign" in the admin order header. Orders from
   before the release carry no source. Worth confirming once on the live
   site: open a tagged link, place (or start) an order, check the admin header.
   **Flaky discount-code test: fixed 2026-10-08 (D-155)** — Next 15.5's client
   router sometimes never renders fresh data it has received for the current
   page; the discount form now does a full page reload after a successful
   create. Possible same bug in product create (one flake in three full runs).
   Only run e2e via `npm run test:e2e:local`: a plain `npx playwright test`,
   `npm run build` or `npm run check` picks up `.env.local` (remote dev DB, real
   Supabase keys baked into the build), and admin e2e then fail.
3. **First real order** (test purchase): proves Razorpay live payment +
   signed webhook (D-134) and a real Shadowfax production shipment (D-131).
   Test order `PE-260911-BWFDHH` (staging AWB) can be cancelled.
4. **Save the GST `business.profile`** (§6.1) once the owner agrees.
5. **Supabase Storage quota** before 2026-10-23 (§6.2), and run the 3 new
   migrations on the dev project (§6.3).
6. **Fix `npm audit`** (§6.4).
7. **Website agent brief: `/styling` is live (2026-10-20); Looks removed
   (D-168) in favour of the LehLah link.** Still worth checking that one real
   styling enquiry arrives by email + push. Not built: Picks/affiliate
   reviews. Background: `docs/briefs/pooja-website-agent-brief-ANALYSIS.md`.
8. Optional tidy-up: move the Razorpay/Shadowfax webhooks and Inngest app URL
   from `thepoojaedit.vercel.app` to `thepoojaedit.in`.
9. **Remaining live verifications**: a real Shadowfax pickup cancel (D-133),
   a Shadowfax push-callback, an Inngest cron end-to-end, iPhone PWA install +
   push, and the prod signed-URL upload / private-bucket download (AC-12).
10. **Phase 13 operational drills**.
11. **Catalogue curation** (owner content work): thrift descriptions, SKUs,
    duplicate thrift listings, a size guide.
12. Deferred by the owner: WhatsApp (Meta Cloud API) and a customer `/account` area.

## 9. Real production incidents fixed so far (patterns worth knowing)

A recurring class of bug: **a fix verified against local Postgres/fakes but
not re-verified against the actual live Supabase project or actual live
Vercel env vars.** Concretely: a migration pushed but never `deploy`ed to
prod (D-111, fixed by D-112's auto-migrate-on-deploy script); a Storage RLS
function missing `SECURITY DEFINER` so real authenticated writes 403'd even
though service-role writes worked fine (D-113); a Vercel env var's *Value*
field accidentally holding the wrong secret while the right one sat in the
*Note* field (D-120). **Lesson carried forward: after any fix, re-verify
against the actual live production URL/database/env vars, not just the local
equivalent.** Two direct money-adjacent bugs also found and fixed live:
a paise-vs-rupees mislabeled price input that could 100x an actual price
(D-117), and product images silently not rendering because `publicUrl` was
never set on admin-uploaded images (D-117, same architectural gap flagged
and deferred earlier in D-110).

## 10. Env vars (names only — real values live in `.env.local` / Vercel, never commit them)

`DATABASE_URL`, `DIRECT_URL`, `SHADOW_DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_STORAGE_PUBLIC_URL`, `SUPABASE_SECRET_KEY`,
`NEXT_PUBLIC_SITE_URL`, `ADMIN_BOOTSTRAP_TOKEN`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`,
`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SHADOWFAX_API_BASE`,
`SHADOWFAX_API_TOKEN`, `SHADOWFAX_WEBHOOK_TOKEN`, `EMAIL_FROM`,
`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `WHATSAPP_ACCESS_TOKEN`,
`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `META_APP_SECRET`,
`INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `SENTRY_DSN`, `LOG_LEVEL`,
`BEHOLD_FEED_ID`. Full annotated list with setup notes: `.env.example`.

## 11. Housekeeping noticed, not acted on

An untracked file `products_export_1 (1).csv` sits in the repo root (the
legacy Shopify export). D-135 checked it: all 27 products are already on the
site, so nothing is left to import. Move it under the gitignored `migration/`
tree or delete it.

## 12. Where to actually start in a new environment

1. Read `docs/decisions.md` from the bottom up for the real recent history.
2. Read `docs/release-candidate.md` §5 for exactly what's blocking full launch.
3. `npm install && npm run db:dev` (local embedded Postgres, no Docker
   needed) to get a working dev environment; `.env.local` already has the
   dev/staging Supabase project wired if you're continuing in this same
   machine — copy it rather than reconstructing from `.env.example` if you
   have access to it.
4. Run `npm run check` to confirm a clean baseline before changing anything.

## 13. SEO state as of 2026-10-30

Everything below is live on `main` (Vercel auto-deploys). Re-check against
`git log` before relying on it.

**Shipped this session**
- `/auth` is noindexed in `src/app/auth/layout.tsx` and no longer disallowed
  in `src/app/robots.ts` (6931dfc). Google cannot read a noindex on a page
  robots.txt blocks, so `/auth/login` stayed indexed until this fix.
- NRI-focused copy pass (fef528b, e817542): guides in
  `src/features/styling/guides.ts` (new `online`, `personal-shopper-india`,
  `shop-indian-clothes-from-abroad`), a `#custom` section on `/styling`,
  unique policy/contact/home meta, WhatsApp button on every guide
  (`src/features/styling/whatsapp.ts`).
- `/closet` now lists every piece as a plain link under the grid
  (`RemainingPieces` in `src/features/catalog/catalog-listing.tsx`, 8fdfc13).
  "Load more" is cursor-based, so only the first 24 of 64 pieces were
  crawlable before. Shown only on the default, unfiltered view.
- `/styling` heading and search description are Admin settings (Admin →
  Styling → Edit page), not code.

**GSC / Bing (domain property `sc-domain:thepoojaedit.in`)**
- Page indexing: 249 not indexed, 90 indexed; nothing is a site fault.
  Redirects, canonical alternates, robots-blocked, 404 and noindex groups are
  expected. "Crawled, not indexed" (13) is only fonts and favicons.
  "Discovered, not indexed" (43) is live Closet pieces awaiting crawl.
- Studio robots.txt is fetched fine (last read 20 Oct; Googlebot rarely visits
  the studio host). Studio sitemap still shows "Couldn't fetch" in GSC though
  the file serves valid XML; Bing reads both sitemaps as Success.
- IndexNow key `81f57ce0a7c4cc1437d40716cb424d82`; all 64 Closet URLs sent
  on 30 Oct (200).
- GSC "Request indexing" works at about one URL per 40 s and errors out after
  a handful in a row. Done: adidas sports bra, gingham crop top, both
  athleisure sports bras, beaded bag.

**Open**
- Request indexing for: black-round-neck-sweater, boat-neck-jumper,
  bolero---blue, bonkers-fitted-tee, boohoo-floral-corset-top-pink.
- Confirm `/auth/login` has dropped from the index (expect 1–2 weeks).
- Owner: 4 photos for `/styling/online` and `/styling/personal-shopper-india`
  (alt text drafted); Google Business Profile video verification on phone.
- Checks planned 3 Nov (new pages and Closet "Discovered" count, studio
  sitemap) and 10 Nov (GSC 28-day vs baseline of 4 clicks / 230 impressions /
  position 7.1). These were session-only cron jobs: re-run by hand if the
  session closed.
- Chrome automation: use the Pooja profile (deviceId
  `7204aef4-3ebe-4986-914a-1453181cc4a2`); the other connected profile cannot
  see this GSC property.

## 14. Update 2026-11-02 (SEO content round + reviews)
Read `docs/keyword-demand-2026-11-02.md`, `docs/keyword-questions-2026-11-02.md`, `docs/review-system-plan-2026-11-02.md`, and D-180 / D-181 in `docs/decisions.md`.
- **Live (store):** `/styling/wedding-shopping-delhi`; new FAQs; home title; wedding timing "three to four months"; the review system (store `/review` returns 200, `/api/reviews` returns `{"ok":true,"reviews":[]}`, Admin → Reviews exists). Migration `20261102120000_reviews` applied by the Vercel build.
- **Live (studio):** `/fashion-creators`, `/how-to-become-a-ugc-creator`, "from" prices, `/reels` title. **NOT yet deployed:** the studio `/review` page, `ReviewsBlock` and footer link (studio `/review` was 404 on 2 Nov night). The owner runs `cd studio && npm run cf:deploy` (agent deploys are blocked by the permission classifier).
- **Open (review system):** deploy studio, then submit a test review, approve it, check both sites, delete it; add a line about reviews to the privacy policy; create Cloudflare Turnstile keys (optional, code is in); view the Admin screens in a browser (never seen on screen); local dev DB in `.env.local` is unreachable ("tenant not found"), use `npm run db:dev` + `npm run test:integration`.
- **Open (SEO):** 9-10 Nov check indexing of the two creator pages and the Delhi guide and compare Search Console with the 19-31 Oct baseline (10 clicks, 350 impressions, position 7.3); about 30 Nov repeat the keyword search (prompt: `~/Documents/Keyword-to-Content-Prompt.md`) and the Perplexity checks; off-site listing leads reviewed in artifact ShYzKTuGGQmaoTckj8jktY (owner to choose); five styling additions already built and live. Owner owes: Business Profile video verification, 4 photos, client story, certification and Reddit answers.
- **Gotchas:** GSC "Request indexing" accepted 9 requests in one day without refusal; Bing URL Submission is the only way to ping the studio (no IndexNow key). `fakeTransports(db)` in tests returns the transports directly.

## 15. Update 2026-11-05 (Hub-and-Spoke SEO / International AEO, D-182)
Read `docs/decisions.md` (D-182) and `seo-aeo-hub-spoke-plan.md`.
- **Topical Authority Architecture:** Enforced clean B2C Fashion Hub (thepoojaedit.in) vs B2B Creator Hub (studio.thepoojaedit.in). Main top navigation strictly keeps video editing out of fashion navigation (footer link only).
- **Homepage Semantic Weight:** Enabled `styling` section by default in `DEFAULT_HOME_SECTIONS` with targeted H2 "Virtual Styling & Wardrobe Edits" and international copy.
- **Geo-targeted Styling Guides:** Added `/styling/usa` (closet cleanout, pants, sneakers, jewelry, EST/CST/PST scheduling, USD payment notes) and `/styling/uk` (wardrobe edit, trousers, trainers, jewellery, GMT/BST scheduling, GBP payment notes). Both auto-included in `sitemap.ts`.
- **Vanity URL Rewrites:** Added `/virtual-styling` -> `/styling` and `/virtual-styling/:slug*` -> `/styling/:slug*` in `next.config.ts`.
- **International Structured Data:** Updated `stylingServicesJsonLd` with international `areaServed` (US, GB, AU, CA, AE, IN) and virtual video consultation channels. Updated studio `studioJsonLd` with global creator service targeting.
- **Conversational RAG Seeding:** Added conversational Q&As on USA/UK virtual styling and purchasing Label clothing during styling sessions.
- **Studio Deploy:** Deployed to Cloudflare Workers on owner request (Version ID `5c4be426-cf9d-4782-8099-7c13d20a970d`). Global creator schema (`areaServed: US, GB, AU, CA, IN`) is live.
- **Track 1 Category Metadata & IndexNow (D-183):** `/label` and `/closet` updated with commercial intent titles and descriptions. IndexNow pinged with HTTP 200 for 8 primary URLs.

## 16. Update 2026-11-15 (checkout fixes, Inngest, Closet drop 2, favicons)
Read D-184 and D-185 in `docs/decisions.md` and `docs/operations-runbook.md` §3.
- **Notifications were dead because Inngest Hobby hit its 50k limit (~8 Nov, resets ~1 Dec).** Order emails, admin alert, push, invoice and Shadowfax booking now run in-app (`src/server/outbox-inline.ts`, commit 61eb4ac). Only one Inngest job is left (housekeeping, every 15 min). Until the reset: reconcile jobs and auto-archive of sold Closet pieces are paused. Do not add crons or per-event Inngest functions without redoing the budget arithmetic.
- **Verified live:** full paid test (PE-261115-ECSFC2, ₹101) passed end to end. A ₹1 paid order books a real Shadowfax pickup and an invoice; cancel the pickup afterwards. Owner still has to refund the ₹101 in Razorpay.
- **Also shipped:** cart clears when Razorpay is dismissed; flat ₹100 shipping, free from ₹3,000 (D-184); abandoned holds released in-app (D-185); Needs Attention bulk resolve fix (1e1c86c); mobile card names on their own line.
- **Closet:** 15 Glam21 makeup pieces at 60% off, then drop 2: 17 of 18 knitwear/tops published (₹250-500, no compare-at). Item 10 (grey cable knit) unlisted, owner owes price and bust. 17 Instagram posts rendered, not posted. Workflow and files: `~/Documents/PoojaEdit-archive/PoojaEdit-closet-uploads/README.md`.
- **Favicons:** store icon (maroon square, beige P) is used on every page, including /styling (c7bb0e2). The studio has its own rose icon (aafcb59, deployed). Chrome's choice between `favicon.ico` and `icon.svg` was not confirmed on a 1x display.
- **Open:** Google Business Profile "Get verified" (owner); styling page mobile polish, trust/testimonials, Search Console check; confirm Mattitude tube mapping and the Tint It / Whip / Ultra HD shade guesses; the 60% OFF hero post is unposted.
- **Known:** `tests/integration/settings.itest.ts` "respects a saved order and hidden sections" fails and is unrelated. Locally use `next build --webpack` and system Chrome for Playwright.

## 17. Update 2026-11-21 (Closet drop 4, Oyela jackets, free shipping)

- **Shipping (D-186):** Closet-only carts ship free from ₹1,000; Label/mixed carts keep ₹3,000. Banner and FAQ updated. Live (06ae22f).
- **17 Nov Closet pieces:** 3 Bonkers pieces (cargo joggers royal blue, wide-leg sweatpants sand beige and peach pink; XS, ₹500) live as Active. Waist is the required measurement for bottoms (admin script takes a measurement name).
- **Oyela jackets (wrap-up, shacket, biker; XS, ₹700):** saved as Closet DRAFTS with Notify me off; owner said a pg_cron job publishes them 00:00 IST 25 Nov (not verified from here). Check they are live on 25 Nov; if not, publish in Admin.
- **Known gap:** a Closet one-of-one with Notify me on derives as SOLD (`deriveAvailability`) so its page redirects to /closet and it is hidden. Notify me only works for Label pieces until that is changed.
- **Pre-existing failing test:** `tests/integration/settings.itest.ts` "respects a saved order and hidden sections" fails on main without these changes.

## 18. Update 2026-12-21 (faster payment window, D-189 / D-190)

- **Customer feedback:** the Razorpay window took so long after Pay that people thought it was broken.
- **Client (D-189):** Razorpay script preloaded on the checkout and order pages; "Opening secure payment…" overlay from tap until Razorpay opens; fixed the Pay button staying stuck on "Working…" after a failed attempt.
- **Server (D-190):** Worker pinned to `aws:ap-south-1` next to the DB (was mostly running in Hong Kong, 2.4–4.9 s TTFB); Shadowfax PIN check remembered 15 min so Pay skips the repeat call.
- **CORRECTION 2026-12-23: D-189/D-190 were NOT deployed.** `wrangler deployments list` shows the last deploy is still `5e002a36` (30 Nov); live JS still has the old "Working…" button. The `cf-placement: remote-BOM` seen on 21 Dec was Smart Placement acting on its own, not our config. Always confirm a deploy with `npx wrangler deployments list --name thepoojaedit-store`, not the placement header.
- **Root cause of the slow/broken Pay found 2026-12-23 (D-191):** on the owner's mobile network (Vietnam, NAT64), the TLS handshake to `checkout.razorpay.com` stalls ~33 s then fails (IPv4 loads in 0.2 s). The old code then showed "Something went wrong", left the button stuck on "Working…", and left the piece in the cart while the unpaid order held it. D-191 adds a 20 s load limit and sends the buyer to the saved order ("Complete payment" retries).
- **To do:** deploy (`npm run cf:deploy` on the poojadugar Mac), confirm with `wrangler deployments list` and that live JS contains "Opening secure payment"; then tap Pay on a phone. Test order from 23 Dec (TEST ORDER please ignore, Puma sneakers ₹1,500) should auto-cancel; check Admin.
- **Status 2026-12-23 (paused until owner is back after 26 Dec):** D-189, D-190 and D-191 are all on origin/main (`0b8efb4`) but **not deployed** — live is still `5e002a36` (30 Nov). Two ways to deploy:
  1. On the poojadugar Mac: `git pull && npm run cf:deploy`.
  2. From the vinayak Mac: wrangler there is already logged in to the vinayakch17 Cloudflare account; only the gitignored `.secrets/` folder (`cloudflare-store.env`, `worker-secrets.json`) is missing. AirDrop it over from the poojadugar Mac into `~/Documents/PoojaEdit/.secrets/`, then `npm run cf:deploy` works there too.
  After deploying: verify with `npx wrangler deployments list --name thepoojaedit-store` (new id dated that day) and that the live checkout JS contains "Opening secure payment"; then a real phone test of Pay. Also still open: why the owner's 22 Dec phone `placeCheckoutAction` returned in 18 ms (early exit before the database — validation, rate limit or prepaid config?).
