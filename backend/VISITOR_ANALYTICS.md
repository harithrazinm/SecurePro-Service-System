# Visitor Intelligence rollout

The existing `visitor_activity` table and its rows are preserved. Apply
`database/migrations/20261216_visitor_intelligence.sql` once to the intended
local/test MySQL database before testing the enhanced dashboard. Back up the
database and use the normal deployment process before applying it in
production. The app does not execute migrations automatically.

The migration adds an indexed `visitor_sessions` table so anonymous browsers
can be counted across a selected date range and recent activity can be counted.
Existing historical data remains available in the daily report. Past unique
visitor identities cannot be reconstructed from daily rotating browser IDs.

The public `POST /api/visitor-activity` endpoint records anonymous daily page
view totals and anonymous session timestamps. It does not retain IP addresses,
referrer URLs, message contents, or customer form data. DNT and Global Privacy
Control are honored. The current Visitors screen shows only visits for Today,
Week, Month, and Year, with one chart and daily/monthly breakdown.

The Super Admin-only `GET /api/super-admin/visitor-activity` endpoint accepts
`from=YYYY-MM-DD` and `to=YYYY-MM-DD` Malaysia calendar dates. Add
Visitor-days are counted once per browser per Malaysia calendar day; page views
count each page load. Week, month, and year totals sum those daily visitor
counts, so a browser returning on another day contributes another visit-day.

Approximate geographic reporting is intentionally not enabled: the current
deployment has no configured privacy-safe GeoIP service, and raw IP addresses
are not stored. Ensure the public privacy notice describes anonymous analytics
before enabling this enhanced tracking on the production site.
