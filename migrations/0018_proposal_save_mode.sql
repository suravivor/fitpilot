-- 0018 — Chat confirmation counts as approval (Thursday fixes). ADDITIVE ONLY: two nullable columns, no row touched.
-- save_mode records WHO let a proposal in, never conflated:
--   'user_approved'  approved by the user inside FitPilot
--   'chat_confirmed' the user confirmed the exact values in the chat with their assistant (meal / workout)
--   'self_reported'  the user's own number, reported through their assistant (water / weight / waist)
--   'auto_policy'    context saved under the fitness/nutrition/sleep/water domain policy (0015)
-- NULL on rows from before 0018 (derived from status as before).
-- undone_at: the user undid a saved proposal from the app (the entry it created was removed / reverted).
ALTER TABLE assistant_proposals ADD COLUMN save_mode TEXT;
ALTER TABLE assistant_proposals ADD COLUMN undone_at TEXT;
-- result_detail: what an approval did beyond creating one entry, so "undo" reverts exactly that
-- (e.g. {"merge":{"mealId":…,"itemIds":[…]}} or {"replaced":{"mealId":…,"name":…}}). JSON, internal.
ALTER TABLE assistant_proposals ADD COLUMN result_detail TEXT;
