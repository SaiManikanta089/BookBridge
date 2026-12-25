-- ============================================================================
-- BookBridge Phase 3: Add Book / Upload Book Listings
-- Migration 003: books table with strict rental & monetary constraints
-- ============================================================================

CREATE TABLE IF NOT EXISTS books (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title                 VARCHAR(200) NOT NULL CHECK (char_length(trim(title)) >= 2),
  genre                 VARCHAR(50) NOT NULL CHECK (genre IN (
                          'Fiction',
                          'Non-Fiction',
                          'Science',
                          'Technology',
                          'Programming',
                          'Mathematics',
                          'Engineering',
                          'Business',
                          'Biography',
                          'Self-Help',
                          'Other'
                        )),
  condition             VARCHAR(30) NOT NULL CHECK (condition IN (
                          'New',
                          'Like New',
                          'Good',
                          'Fair',
                          'Acceptable'
                        )),
  sharing_type          VARCHAR(10) NOT NULL CHECK (sharing_type IN ('FREE', 'RENT')),
  rental_price          NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (rental_price >= 0.00),
  rental_duration_days  INTEGER NULL,
  description           TEXT NULL,
  cover_image           TEXT NULL,
  cover_mime_type       VARCHAR(50) NULL CHECK (
                          cover_mime_type IS NULL OR
                          cover_mime_type IN ('image/jpeg', 'image/png')
                        ),
  available_quantity    INTEGER NOT NULL DEFAULT 1 CHECK (available_quantity >= 1),
  pickup_location       VARCHAR(200) NOT NULL CHECK (char_length(trim(pickup_location)) >= 2),
  owner_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Prevent invalid FREE/RENT combinations at the database layer
  CONSTRAINT books_rental_consistency_check CHECK (
    (sharing_type = 'FREE' AND rental_price = 0.00 AND rental_duration_days IS NULL)
    OR
    (sharing_type = 'RENT' AND rental_price > 0.00 AND rental_duration_days IS NOT NULL AND rental_duration_days > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_books_owner_id ON books (owner_id);
CREATE INDEX IF NOT EXISTS idx_books_genre ON books (genre);
CREATE INDEX IF NOT EXISTS idx_books_sharing_type ON books (sharing_type);
CREATE INDEX IF NOT EXISTS idx_books_created_at ON books (created_at DESC);

DROP TRIGGER IF EXISTS trg_books_updated_at ON books;
CREATE TRIGGER trg_books_updated_at
  BEFORE UPDATE ON books
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
