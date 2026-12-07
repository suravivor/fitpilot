# FitPilot Knowledge Hub — plan, gap map and sources (Stage 3)

Status: **planning only**. No data was imported and no schema was changed for the Knowledge Hub.
It starts after Life Coach. Order: Core → Life Coach → Knowledge Hub → Pro Intelligence.

## 1. What already exists (checked in code, release 0ed73af+release-202612061216)

| Area | Exists | Where |
|---|---|---|
| Shared + personal food table | `food_items` (user_id NULL = shared) with `source` (GENERIC_REF / MOH / OFF / USER), `verified`, `barcode`, `serving_g` + `serving_label`, `units` JSON (household units, Core 2.2), `fiber_per_100`, `alcohol_per_100` (Core 2.3), `aliases`, `category`, `name_en` | migrations 0001, 0005, 0009 |
| Reference foods | 119 generic reference foods (`GENERIC_REF`, per 100 g) | 0006 |
| Diary keeps its own values | `meal_items` store the computed values + `food_source` (DB / USER_FOOD / OFF / MANUAL / AI_ESTIMATE). Updating a food never rewrites history | 0005 |
| Recipes | `saved_meals` with `kind = 'recipe'` + `servings` (Core 2.7) | 0009 |
| Photo estimates | stored as estimates, marked ≈, correctable; `food_corrections` remembers user fixes | 0005 |
| Exercises | `exercises` (muscle_groups, equipment, instructions, common_mistakes, difficulty) + a small seed library | 0002, 0003 |
| Barcode | live lookup in Open Food Facts, then **cached in the shared table** | `src/lib/repo/foods.ts` |

Rule for the Hub: extend these tables. No second food table, no second units model, no second recipe model.

## 2. Open Food Facts — decided and implemented (2026-12-06, decision B)

The old code cached every scanned OFF product in the **shared** `food_items` (`user_id NULL`), visible in
every user's search, with the same matcher boost as MOH/verified data. Now:
- a scan is cached for the scanning user only (`user_id` = that user); nothing OFF enters the shared base;
- legacy shared OFF rows stay in the table (no data deleted, old diary entries keep working) but no longer
  appear in search or barcode matches;
- no ranking boost for OFF; the source line "Open Food Facts (© Open Food Facts contributors, ODbL) · unverified"
  is shown in search results, the amount picker and the scanner.

## 3. Sources (checked 2026-12-06)

| Source | Use | Terms (as found) | Status |
|---|---|---|---|
| Israeli MoH food database (BINAT, used in the "Tzameret" software) | Main source for Israeli foods and household measures | Secondary sources say it is published on data.gov.il under the open government data licence with source attribution, ~4,500 foods and ~74 components. The original data.gov.il page was not reached from here | **Verify the dataset page, licence text and update date before any import** |
| USDA FoodData Central | Complement for basic/raw foods and missing components | Public domain (CC0); citation requested | OK to use, with "Source: USDA FoodData Central" |
| Manufacturer labels (Tnuva, Strauss, Tara, Yotvata, Osem…) | Branded products | Values copied from a label are facts; product photos and texts are not ours to copy | Per product, entered/checked by hand, `source = MANUFACTURER` |
| Open Food Facts | Barcode lookup only | ODbL: attribution + share-alike for derived databases used publicly | No bulk import. Per-user cache only (see §2) |

## 4. Food record: additive changes (one migration, later)

Add to `food_items`, all nullable: `brand`, `state` (raw / cooked / baked / fried), `source_ref`
(external id, e.g. MoH food code), `source_updated_at`, `confidence` (high / medium / low),
`package_g`. Extend the `source` values with `USDA` and `MANUFACTURER`. Keep per-100 values exactly as the
source gives them; store per-serving through the existing `serving_g` / `units`.

Accuracy rules (binding): no forcing kcal = 4/4/9; alcohol 7 kcal/g; fibre and label rounding allowed;
a gap is flagged, never "fixed" by inventing carbs. Historic diary rows never change.

## 5. Import pipeline

1. Offline script: download → normalise → map to `food_items` → plausibility check → energy-gap flag →
   duplicate check against the 119 `GENERIC_REF` foods → reviewed SQL seed (a migration file).
2. Start small: the ~400–600 foods Israelis eat most (dairy, breads, legumes, hummus/tahini, rice/ptitim,
   schnitzel, home dishes, fruit/veg, nuts), with MoH household measures as `units`.
3. Never fetched at runtime; no external call while the user waits.

## 6. Exercises and guides

Extend `exercises` additively: Hebrew/English name, primary/secondary muscles, steps, breathing/tempo,
cues, alternatives (home / gym / equipment), media URL + licence. Media only with clear usage rights.
Guides: short, practical, each with source, date and area; no medical claims without a source; the coach
never diagnoses.

## 7. Coach and Instinct

One knowledge base. The coach queries it per need (search by name/alias/brand, top-N), never loads it all.
Later: Connect `knowledge:read` (read-only), added to the existing Instinct connection with the same key.

## 8. Order

1. ~~Decide on §2~~ done. 2. Verify the MoH dataset licence/date. 3. Migration for §4 on an isolated DB.
4. First curated import. 5. Exercises. 6. Guides. 7. Coach search. 8. `knowledge:read`. 9. Barcodes as a
separate project.
