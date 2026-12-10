-- +goose Up
DROP TRIGGER IF EXISTS update_item_touched_at;
ALTER TABLE basket_items ADD COLUMN touched_seq INTEGER NOT NULL DEFAULT 0;

WITH ranked AS MATERIALIZED (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY basket_key ORDER BY touched_at ASC, id ASC) AS rn
    FROM basket_items
)
UPDATE basket_items
SET touched_seq = (SELECT rn FROM ranked WHERE ranked.id = basket_items.id);

CREATE INDEX idx_basket_items_basket_touched_seq ON basket_items (basket_key, touched_seq DESC);

-- +goose Down
DROP INDEX IF EXISTS idx_basket_items_basket_touched_seq;
ALTER TABLE basket_items DROP COLUMN touched_seq;

-- +goose StatementBegin
CREATE TRIGGER IF NOT EXISTS update_item_touched_at
    AFTER UPDATE
    ON basket_items
BEGIN
    UPDATE basket_items
    SET touched_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
    WHERE id = NEW.id;
END;
-- +goose StatementEnd
