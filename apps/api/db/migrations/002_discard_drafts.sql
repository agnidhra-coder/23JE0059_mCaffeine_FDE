-- 1. Only never-submitted drafts can be deleted.
CREATE FUNCTION purchase_orders_guard_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'DRAFT' OR OLD.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Only a DRAFT that was never submitted can be deleted (PO %)', OLD.id;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER purchase_orders_delete_guard
  BEFORE DELETE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_guard_delete();

-- 2. Deleting a draft takes its history with it (it only has the CREATE entry).
ALTER TABLE po_actions
  DROP CONSTRAINT po_actions_po_id_fkey,
  ADD CONSTRAINT po_actions_po_id_fkey FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE;

-- 3. History stays append-only: a row can be removed only by that cascade
--    (its PO is already gone). A direct UPDATE/DELETE is still refused.
CREATE OR REPLACE FUNCTION po_actions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM purchase_orders WHERE id = OLD.po_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'po_actions is append-only: % is not allowed', TG_OP;
END $$;
