-- Indexes for the admin list (30-day summary across all addons), event retention by date,
-- and the "account in use" check.
CREATE INDEX events_at ON events (at);
CREATE INDEX addons_debrid_account ON addons (debrid_account_id);
