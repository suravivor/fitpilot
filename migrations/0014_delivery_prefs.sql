-- 0014 — Coach message delivery by scheduled PULL (assistants fetch at fixed local times). ADDITIVE ONLY:
-- one nullable column. NULL = the defaults in src/lib/coach/delivery-prefs.ts (10:30, 13:45, 20:45).
-- Timezone and quiet hours already exist (user_profiles.timezone, user_settings.quiet_hours_start/end) and are reused.
ALTER TABLE user_settings ADD COLUMN delivery_prefs_json TEXT;
