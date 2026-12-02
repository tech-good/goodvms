-- HRD-2: the app connects as vms_app, which reads and writes data but can't
-- change the schema or create roles. Migrations run as vms_owner, which
-- owns every table. Both roles are created by deploy/db/init.sh.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO vms_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vms_app;
--> statement-breakpoint
-- Tables added by later migrations get the same grants. A table the app
-- may only append to must revoke UPDATE and DELETE in its own migration.
ALTER DEFAULT PRIVILEGES FOR ROLE vms_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO vms_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE vms_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO vms_app;
--> statement-breakpoint
-- AUD-1: the app can add audit entries but never change or delete them.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_log" FROM vms_app;
--> statement-breakpoint
INSERT INTO "settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;
