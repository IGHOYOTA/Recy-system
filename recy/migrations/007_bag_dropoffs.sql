CREATE TABLE app.bag_drop_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES app.profiles(id),
    expected_bag_count integer NOT NULL CHECK (expected_bag_count BETWEEN 1 AND 100),
    status text NOT NULL DEFAULT 'scanning' CHECK (status IN ('scanning','submitted','credited','no_credit','cancelled')),
    submitted_at timestamptz,
    processed_at timestamptz,
    processed_by uuid REFERENCES app.profiles(id),
    accepted_content_count integer NOT NULL DEFAULT 0 CHECK (accepted_content_count >= 0),
    rejected_content_count integer NOT NULL DEFAULT 0 CHECK (rejected_content_count >= 0),
    processing_hash text,
    reward_amount_cents bigint NOT NULL DEFAULT 0 CHECK (reward_amount_cents >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id,user_id),
    CHECK ((status IN ('submitted','credited','no_credit')) = (submitted_at IS NOT NULL)),
    CHECK ((status IN ('credited','no_credit')) = (processed_at IS NOT NULL AND processed_by IS NOT NULL AND processing_hash IS NOT NULL)),
    CHECK (status <> 'credited' OR (accepted_content_count > 0 AND reward_amount_cents = accepted_content_count::bigint*7)),
    CHECK (status <> 'no_credit' OR (accepted_content_count = 0 AND reward_amount_cents = 0))
);
CREATE UNIQUE INDEX one_active_bag_drop_per_user ON app.bag_drop_sessions(user_id) WHERE status='scanning';
CREATE INDEX bag_drop_user_history ON app.bag_drop_sessions(user_id,created_at DESC,id DESC);
CREATE INDEX bag_drop_review_queue ON app.bag_drop_sessions(created_at) WHERE status='submitted';

CREATE TABLE app.bag_labels (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9-]{4,80}$'),
    status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','redeemed','retired')),
    reserved_session_id uuid,
    redeemed_session_id uuid,
    issued_by uuid NOT NULL REFERENCES app.profiles(id),
    issued_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status='reserved') = (reserved_session_id IS NOT NULL)),
    CHECK ((status='redeemed') = (redeemed_session_id IS NOT NULL)),
    FOREIGN KEY (reserved_session_id) REFERENCES app.bag_drop_sessions(id),
    FOREIGN KEY (redeemed_session_id) REFERENCES app.bag_drop_sessions(id)
);
CREATE INDEX bag_label_reservation ON app.bag_labels(reserved_session_id) WHERE reserved_session_id IS NOT NULL;
CREATE INDEX bag_label_redemption ON app.bag_labels(redeemed_session_id) WHERE redeemed_session_id IS NOT NULL;

CREATE TABLE app.bag_drop_items (
    session_id uuid NOT NULL REFERENCES app.bag_drop_sessions(id),
    label_code text NOT NULL REFERENCES app.bag_labels(code),
    scanned_at timestamptz NOT NULL DEFAULT now(),
    accepted_count integer CHECK (accepted_count >= 0),
    rejected_count integer CHECK (rejected_count >= 0),
    processed_by uuid REFERENCES app.profiles(id),
    processed_at timestamptz,
    PRIMARY KEY (session_id,label_code),
    CHECK ((accepted_count IS NULL AND rejected_count IS NULL AND processed_by IS NULL AND processed_at IS NULL) OR
           (accepted_count IS NOT NULL AND rejected_count IS NOT NULL AND processed_by IS NOT NULL AND processed_at IS NOT NULL))
);

ALTER TABLE app.wallet_adjustments
    ADD COLUMN bag_drop_session_id uuid UNIQUE REFERENCES app.bag_drop_sessions(id);
ALTER TABLE app.support_cases
    ADD COLUMN bag_drop_session_id uuid,
    ADD CONSTRAINT support_bag_drop_owner FOREIGN KEY (bag_drop_session_id,user_id)
        REFERENCES app.bag_drop_sessions(id,user_id);

DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['bag_drop_sessions','bag_labels','bag_drop_items'] LOOP
  EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON app.%I FROM PUBLIC',t);
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF EXISTS (SELECT FROM pg_roles WHERE rolname=r) THEN
    EXECUTE format('REVOKE ALL ON app.%I FROM %I',t,r);
   END IF;
  END LOOP;
 END LOOP;
END $$;