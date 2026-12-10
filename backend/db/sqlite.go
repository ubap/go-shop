package db

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
	_ "modernc.org/sqlite" // Import the driver
)

type SqliteStore struct {
	conn *sqlx.DB
}

var _ Store = (*SqliteStore)(nil)

func (s *SqliteStore) Close() error {
	return s.conn.Close()
}

func (s *SqliteStore) AddItemToBasket(basketKey string, itemID string, title string) (string, error) {
	if !s.validateItemTitle(title) {
		return "", fmt.Errorf("invalid item title")
	}
	if !IsValidBasketKey(basketKey) {
		return "", fmt.Errorf("invalid basket key")
	}
	if !IsValidUUIDv4(itemID) {
		return "", fmt.Errorf("invalid item id")
	}

	tx, err := s.conn.BeginTxx(context.Background(), nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	_, err = tx.Exec("INSERT OR IGNORE INTO baskets (key) VALUES (?)", basketKey)
	if err != nil {
		return "", err
	}

	query := `
		INSERT INTO basket_items (basket_key, uuid, title, status, completed, touched_seq)
		VALUES (?, ?, ?, ?, 0, COALESCE((SELECT MAX(touched_seq) FROM basket_items WHERE basket_key = ?), 0) + 1)
		ON CONFLICT(basket_key, title COLLATE NOCASE)
		DO UPDATE SET
		              title = excluded.title,
		              completed = excluded.completed,
		              status = excluded.status,
		              touched_seq = excluded.touched_seq
		RETURNING uuid
	`
	var id string
	err = tx.QueryRow(query, basketKey, itemID, title, StatusActive, basketKey).Scan(&id)
	if err != nil {
		return "", fmt.Errorf("upsert item: %w", err)
	}

	// 5. Finalize
	if err := tx.Commit(); err != nil {
		return "", err
	}

	return id, nil
}

func (s *SqliteStore) SetItemCompletion(basketKey string, itemID string, completed bool) error {
	if !IsValidBasketKey(basketKey) {
		return fmt.Errorf("invalid basket key")
	}
	if !IsValidUUIDv4(itemID) {
		return fmt.Errorf("invalid item id")
	}

	query := `
		UPDATE basket_items 
		SET completed = ?,
		    touched_seq = COALESCE((SELECT MAX(touched_seq) FROM basket_items WHERE basket_key = ?), 0) + 1
		WHERE uuid = ? AND basket_key = ? AND status = ?
	`
	res, err := s.conn.Exec(query, completed, basketKey, itemID, basketKey, StatusActive)
	if err != nil {
		return fmt.Errorf("db error: %w", err)
	}

	rows, _ := res.RowsAffected()
	if rows == 0 {
		// Either the ID doesn't exist, OR it exists but belongs to a
		// different basket_key. We return the same error for both
		// to avoid "leaking" information about other users' IDs.
		return fmt.Errorf("item not found in this basket")
	}

	return nil
}

func (s *SqliteStore) DeleteItem(basketKey string, itemID string) error {
	if !IsValidBasketKey(basketKey) {
		return fmt.Errorf("invalid basket key")
	}
	if !IsValidUUIDv4(itemID) {
		return fmt.Errorf("invalid item id")
	}

	query := `
        UPDATE basket_items 
        SET status = ?,
            touched_seq = COALESCE((SELECT MAX(touched_seq) FROM basket_items WHERE basket_key = ?), 0) + 1
        WHERE basket_key = ? AND uuid = ? AND status != ?
    `

	res, err := s.conn.Exec(query, StatusDeleted, basketKey, basketKey, itemID, StatusDeleted)
	if err != nil {
		return fmt.Errorf("soft delete item: %w", err)
	}

	rows, _ := res.RowsAffected()
	if rows == 0 {
		return fmt.Errorf("item not found or already deleted")
	}

	return nil
}

func (s *SqliteStore) RestoreItem(basketKey string, itemID string) error {
	if !IsValidBasketKey(basketKey) {
		return fmt.Errorf("invalid basket key")
	}
	if !IsValidUUIDv4(itemID) {
		return fmt.Errorf("invalid item id")
	}

	query := `
        UPDATE basket_items 
        SET status = ?,
            touched_seq = COALESCE((SELECT MAX(touched_seq) FROM basket_items WHERE basket_key = ?), 0) + 1
        WHERE basket_key = ? AND uuid = ? AND status != ?
    `

	res, err := s.conn.Exec(query, StatusActive, basketKey, basketKey, itemID, StatusActive)
	if err != nil {
		return fmt.Errorf("undelete item: %w", err)
	}

	rows, _ := res.RowsAffected()
	if rows == 0 {
		return fmt.Errorf("item not found or already active")
	}

	return nil
}

func (s *SqliteStore) GetItemsForBasket(basketKey string) ([]Item, error) {
	if !IsValidBasketKey(basketKey) {
		return nil, fmt.Errorf("invalid basket key")
	}
	// Initialize an empty slice so we return [] instead of null in JSON
	items := make([]Item, 0)

	query := `
		SELECT uuid, title, completed, status
		FROM basket_items 
		WHERE basket_key = ? and status = ?
		ORDER BY completed ASC, touched_seq DESC`

	err := s.conn.Select(&items, query, basketKey, StatusActive)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch items for basket %s: %w", basketKey, err)
	}

	return items, nil
}

func (s *SqliteStore) validateItemTitle(title string) bool {
	if len(title) == 0 {
		return false
	}
	if len(title) > 255 {
		return false
	}
	return true
}

// IsValidUUIDv4 reports whether s is a canonical lowercase RFC 4122 UUID v4 string.
func IsValidUUIDv4(s string) bool {
	parsed, err := uuid.Parse(s)
	if err != nil {
		return false
	}
	return parsed.Version() == 4 && parsed.Variant() == uuid.RFC4122 && s == parsed.String()
}

// IsValidBasketKey reports whether key is a valid UUID v4 basket identifier.
func IsValidBasketKey(key string) bool {
	return IsValidUUIDv4(key)
}
