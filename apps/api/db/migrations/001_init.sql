-- 001_init: users, purchase orders, line items, append-only action history.
-- Money is stored as BIGINT paise (never float). Dates as DATE (ISO).

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username      text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  password_hash text NOT NULL,
  roles         text[] NOT NULL
                CHECK (cardinality(roles) > 0 AND roles <@ ARRAY['CREATOR','APPROVER']::text[]),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE po_status AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');

CREATE TABLE purchase_orders (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Normalised (trimmed, upper-cased) by the API. NULL allowed only while a
  -- DRAFT is being typed in by hand (unreadable PDF); submit requires it.
  -- UNIQUE here is the real duplicate guard: two concurrent uploads of the
  -- same PO cannot both succeed, whatever the application code does.
  po_number            text UNIQUE,
  po_date              date,
  vendor_name          text,
  document_total_paise bigint CHECK (document_total_paise IS NULL OR document_total_paise >= 0),
  status               po_status NOT NULL DEFAULT 'DRAFT',
  created_by           uuid NOT NULL REFERENCES users(id),
  extraction_method    text NOT NULL CHECK (extraction_method IN ('text_layer', 'ocr', 'manual')),
  extraction_note      text,
  file_path            text,
  file_name            text,
  rejection_reason     text,
  decided_by           uuid REFERENCES users(id),
  decided_at           timestamptz,
  submitted_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_orders_created_by_idx ON purchase_orders (created_by, created_at DESC);
CREATE INDEX purchase_orders_status_idx ON purchase_orders (status, submitted_at);

CREATE TABLE po_line_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id            uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  line_no          int  NOT NULL,
  sku              text,
  description      text,
  quantity         numeric(14, 3),
  unit_price_paise bigint,
  line_total_paise bigint,
  UNIQUE (po_id, line_no)
);

CREATE TABLE po_actions (
  id          bigserial PRIMARY KEY,
  po_id       uuid NOT NULL REFERENCES purchase_orders(id),
  actor_id    uuid NOT NULL REFERENCES users(id),
  action      text NOT NULL CHECK (action IN ('CREATE', 'SUBMIT', 'RESUBMIT', 'APPROVE', 'REJECT')),
  from_status po_status,
  to_status   po_status NOT NULL,
  remark      text,
  created_at  timestamptz NOT NULL DEFAULT now()  -- server time, never client time
);
CREATE INDEX po_actions_po_idx ON po_actions (po_id, id);

-- Append-only, enforced by the database itself (not just "we have no route").
CREATE FUNCTION po_actions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'po_actions is append-only: % is not allowed', TG_OP;
END $$;
CREATE TRIGGER po_actions_no_update_delete
  BEFORE UPDATE OR DELETE ON po_actions
  FOR EACH ROW EXECUTE FUNCTION po_actions_append_only();

-- Supabase exposes the public schema through its auto-generated REST API.
-- RLS with no policies = that API can read/write nothing. Our backend connects
-- as the database owner, which bypasses RLS, so all access goes through our
-- NestJS authorization code.
ALTER TABLE users            ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders  ENABLE ROW LEVEL SECURITY;
ALTER TABLE po_line_items    ENABLE ROW LEVEL SECURITY;
ALTER TABLE po_actions       ENABLE ROW LEVEL SECURITY;
