CREATE TYPE "UserRole_new" AS ENUM (
    'USER',
    'DEVELOPER'
);

ALTER TABLE "users"
ALTER COLUMN "role" DROP DEFAULT;

ALTER TABLE "users"
ALTER COLUMN "role" TYPE "UserRole_new"
USING (
    CASE
        WHEN "role"::text IN ('ADMIN', 'SUPER_ADMIN')
            THEN 'DEVELOPER'
        ELSE "role"::text
    END
)::"UserRole_new";

DROP TYPE "UserRole";

ALTER TYPE "UserRole_new" RENAME TO "UserRole";

ALTER TABLE "users"
ALTER COLUMN "role" SET DEFAULT 'USER';
