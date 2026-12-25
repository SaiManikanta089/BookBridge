-- ============================================================================
-- BookBridge Phase 4: Borrowing Workflow, In-App Chat, Notifications & Safety
-- Migration 004: borrowing_requests, borrowings, conversations, messages,
--                message_read_status, notifications, reports, blocked_users
-- ============================================================================

-- 1. Borrowing / Rental Requests
CREATE TABLE IF NOT EXISTS borrowing_requests (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id               UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  borrower_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status                VARCHAR(30) NOT NULL DEFAULT 'REQUESTED'
                          CHECK (status IN (
                            'REQUESTED',
                            'ACCEPTED',
                            'REJECTED',
                            'PAYMENT_PENDING',
                            'PAYMENT_COMPLETED',
                            'READY_FOR_PICKUP',
                            'BORROWED',
                            'RETURN_REQUESTED',
                            'RETURNED',
                            'COMPLETED',
                            'CANCELLED'
                          )),
  sharing_type          VARCHAR(10) NOT NULL CHECK (sharing_type IN ('FREE', 'RENT')),
  agreed_price          NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (agreed_price >= 0.00),
  agreed_duration_days  INTEGER NULL CHECK (agreed_duration_days IS NULL OR agreed_duration_days > 0),
  pickup_location       VARCHAR(200) NOT NULL,
  pickup_datetime       TIMESTAMPTZ NULL,
  expected_return_date  DATE NULL,
  handover_condition    VARCHAR(30) NULL,
  note                  TEXT NULL,
  payment_verified      BOOLEAN NOT NULL DEFAULT FALSE,
  payment_reference     VARCHAR(120) NULL,
  payment_verified_at   TIMESTAMPTZ NULL,
  payment_verified_by   UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT br_borrower_not_owner CHECK (borrower_id <> owner_id)
);

CREATE INDEX IF NOT EXISTS idx_borrowing_requests_book ON borrowing_requests (book_id);
CREATE INDEX IF NOT EXISTS idx_borrowing_requests_borrower ON borrowing_requests (borrower_id);
CREATE INDEX IF NOT EXISTS idx_borrowing_requests_owner ON borrowing_requests (owner_id);
CREATE INDEX IF NOT EXISTS idx_borrowing_requests_status ON borrowing_requests (status);

DROP TRIGGER IF EXISTS trg_borrowing_requests_updated_at ON borrowing_requests;
CREATE TRIGGER trg_borrowing_requests_updated_at
  BEFORE UPDATE ON borrowing_requests
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- 2. Borrowings (dual-confirmation tracking for handover & return)
CREATE TABLE IF NOT EXISTS borrowings (
  id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id                    UUID NOT NULL UNIQUE REFERENCES borrowing_requests(id) ON DELETE CASCADE,
  book_id                       UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  borrower_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_id                      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_handover_confirmed      BOOLEAN NOT NULL DEFAULT FALSE,
  owner_handover_confirmed_at   TIMESTAMPTZ NULL,
  borrower_handover_confirmed   BOOLEAN NOT NULL DEFAULT FALSE,
  borrower_handover_confirmed_at TIMESTAMPTZ NULL,
  borrowed_at                   TIMESTAMPTZ NULL,
  handover_condition            VARCHAR(30) NULL,
  return_requested_at           TIMESTAMPTZ NULL,
  borrower_return_confirmed     BOOLEAN NOT NULL DEFAULT FALSE,
  borrower_return_confirmed_at  TIMESTAMPTZ NULL,
  owner_return_confirmed        BOOLEAN NOT NULL DEFAULT FALSE,
  owner_return_confirmed_at     TIMESTAMPTZ NULL,
  return_condition              VARCHAR(30) NULL,
  returned_at                   TIMESTAMPTZ NULL,
  completed_at                  TIMESTAMPTZ NULL,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_borrowings_borrower ON borrowings (borrower_id);
CREATE INDEX IF NOT EXISTS idx_borrowings_owner ON borrowings (owner_id);

DROP TRIGGER IF EXISTS trg_borrowings_updated_at ON borrowings;
CREATE TRIGGER trg_borrowings_updated_at
  BEFORE UPDATE ON borrowings
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- 3. Conversations (one unique conversation per borrower, owner, book, request)
CREATE TABLE IF NOT EXISTS conversations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id         UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  request_id      UUID NOT NULL UNIQUE REFERENCES borrowing_requests(id) ON DELETE CASCADE,
  borrower_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_message_at TIMESTAMPTZ NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT conv_distinct_participants CHECK (borrower_id <> owner_id),
  CONSTRAINT conv_unique_tuple UNIQUE (book_id, borrower_id, owner_id, request_id)
);

CREATE INDEX IF NOT EXISTS idx_conversations_borrower ON conversations (borrower_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_owner ON conversations (owner_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_book ON conversations (book_id);

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON conversations;
CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON conversations
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- 4. Messages (TEXT user messages + SYSTEM workflow status updates)
CREATE TABLE IF NOT EXISTS messages (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id        UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  message_type     VARCHAR(15) NOT NULL DEFAULT 'TEXT'
                     CHECK (message_type IN ('TEXT', 'SYSTEM')),
  content          TEXT NOT NULL
                     CHECK (char_length(trim(content)) >= 1 AND char_length(content) <= 2000),
  delivery_status  VARCHAR(15) NOT NULL DEFAULT 'SENT'
                     CHECK (delivery_status IN ('SENT', 'DELIVERED', 'READ')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON messages (conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages (sender_id);

-- 5. Message Read Status (per-user read receipt)
CREATE TABLE IF NOT EXISTS message_read_status (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id  UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT mrs_unique_message_user UNIQUE (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_mrs_user ON message_read_status (user_id);
CREATE INDEX IF NOT EXISTS idx_mrs_message ON message_read_status (message_id);

-- 6. Notifications
CREATE TABLE IF NOT EXISTS notifications (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type             VARCHAR(40) NOT NULL,
  title            VARCHAR(160) NOT NULL,
  body             TEXT NOT NULL,
  conversation_id  UUID NULL REFERENCES conversations(id) ON DELETE CASCADE,
  request_id       UUID NULL REFERENCES borrowing_requests(id) ON DELETE CASCADE,
  is_read          BOOLEAN NOT NULL DEFAULT FALSE,
  read_at          TIMESTAMPTZ NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications (user_id, is_read)
  WHERE is_read = FALSE;

-- 7. Reports (safety moderation)
CREATE TABLE IF NOT EXISTS reports (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id   UUID NULL REFERENCES conversations(id) ON DELETE SET NULL,
  reason            VARCHAR(100) NOT NULL,
  details           TEXT NULL,
  status            VARCHAR(20) NOT NULL DEFAULT 'OPEN'
                      CHECK (status IN ('OPEN', 'REVIEWED', 'RESOLVED', 'DISMISSED')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT reports_not_self CHECK (reporter_id <> reported_user_id)
);

CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status);
CREATE INDEX IF NOT EXISTS idx_reports_reported_user ON reports (reported_user_id);

-- 8. Blocked Users
CREATE TABLE IF NOT EXISTS blocked_users (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  blocker_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT blocked_not_self CHECK (blocker_id <> blocked_id),
  CONSTRAINT blocked_unique_pair UNIQUE (blocker_id, blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_blocked_users_blocker ON blocked_users (blocker_id);
CREATE INDEX IF NOT EXISTS idx_blocked_users_blocked ON blocked_users (blocked_id);
