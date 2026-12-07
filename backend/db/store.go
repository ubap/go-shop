package db

import "time"

type Basket struct {
	ID        int64     `db:"id"`
	Key       string    `db:"key"`
	CreatedAt time.Time `db:"created_at"`
}

type ItemStatus string

const (
	StatusActive  ItemStatus = "active"
	StatusDeleted ItemStatus = "deleted"
)

type Item struct {
	ID        string     `db:"uuid" json:"id"`
	Title     string     `db:"title" json:"name"`
	Completed bool       `db:"completed" json:"completed"`
	Status    ItemStatus `db:"status" json:"status"`
}

type Store interface {
	// AddItemToBasket links an item (with client-provided UUID and title) to a specific basket (by key).
	AddItemToBasket(basketKey string, itemID string, title string) (string, error)
	// SetItemCompletion updates an item but ONLY if it belongs to the specified basket.
	// This ensures that knowing an item ID isn't enough to modify someone else's list.
	SetItemCompletion(basketKey string, itemID string, completed bool) error

	DeleteItem(basketKey string, itemID string) error
	RestoreItem(basketKey string, itemID string) error

	// GetItemsForBasket retrieves all items for a given basket, sorted by completion status and recency.
	GetItemsForBasket(basketKey string) ([]Item, error)

	Close() error
}
