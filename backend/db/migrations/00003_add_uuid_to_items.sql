-- +goose Up
ALTER TABLE basket_items ADD COLUMN uuid TEXT NOT NULL DEFAULT '';
UPDATE basket_items
SET uuid = lower(
    hex(randomblob(4)) || '-' ||
    hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)), 2) || '-' ||
    substr('89ab', (abs(random()) % 4) + 1, 1) ||
    substr(hex(randomblob(2)), 2) || '-' ||
    hex(randomblob(6))
)
WHERE uuid = '';
CREATE UNIQUE INDEX idx_basket_items_uuid ON basket_items (uuid);

-- +goose Down
DROP INDEX IF EXISTS idx_basket_items_uuid;
ALTER TABLE basket_items DROP COLUMN uuid;
