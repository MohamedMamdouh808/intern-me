-- Deleting a branch must never turn a branch admin into a chain-wide admin.
BEGIN;

ALTER TABLE "staff_roles"
    DROP CONSTRAINT "staff_roles_branch_id_fkey",
    ADD CONSTRAINT "staff_roles_branch_id_fkey"
        FOREIGN KEY ("branch_id") REFERENCES "branches"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
