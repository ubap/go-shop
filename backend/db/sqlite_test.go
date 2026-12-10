package db

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/require"
)

// region Setup
func setup(t *testing.T) Store {
	t.Helper()
	s, err := NewSqliteStore(":memory:")
	require.NoError(t, err)
	t.Cleanup(func() { _ = s.Close() })
	return s
}

// endregion

func titles(items []Item) []string {
	res := make([]string, len(items))
	for i, itm := range items {
		res[i] = itm.Title
	}
	return res
}

const basket1Key = "7d74de4b-dd45-4aa8-b6ba-11484bc92a93"
const basket2Key = "afde3d43-b023-42dd-80bb-9bf36d09d83c"

func Test_Sorting(t *testing.T) {
	t.Run("New items appear at the top (touched_seq DESC)", func(t *testing.T) {
		store := setup(t)

		store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 1")
		store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 2")

		items, _ := store.GetItemsForBasket(basket1Key)
		require.Equal(t, []string{"Item 2", "Item 1"}, titles(items))
	})

	t.Run("Re-adding an item moves it to the top (touching)", func(t *testing.T) {
		store := setup(t)

		id1, _ := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 1")
		store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 2")
		returnedID, err := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 1") // Touched Item 1
		require.NoError(t, err)
		require.Equal(t, id1, returnedID)

		items, _ := store.GetItemsForBasket(basket1Key)
		require.Equal(t, []string{"Item 1", "Item 2"}, titles(items))
	})

	t.Run("Updating completion moves item to the top", func(t *testing.T) {
		store := setup(t)

		id1, _ := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 1")
		store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 2")
		id3, _ := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 3")
		id4, _ := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 4")

		store.SetItemCompletion(basket1Key, id1, false)
		store.SetItemCompletion(basket1Key, id4, true)

		items, _ := store.GetItemsForBasket(basket1Key)
		require.Equal(t, []string{"Item 1", "Item 3", "Item 2", "Item 4"}, titles(items))

		store.SetItemCompletion(basket1Key, id3, true)
		items, _ = store.GetItemsForBasket(basket1Key)
		require.Equal(t, []string{"Item 1", "Item 2", "Item 3", "Item 4"}, titles(items))
	})

	t.Run("Restoring a deleted item moves it to the top", func(t *testing.T) {
		store := setup(t)

		id1, err := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 1")
		require.NoError(t, err)
		_, err = store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 2")
		require.NoError(t, err)
		require.NoError(t, store.DeleteItem(basket1Key, id1))
		require.NoError(t, store.RestoreItem(basket1Key, id1))

		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Equal(t, []string{"Item 1", "Item 2"}, titles(items))
	})
}

func Test_ValidateInput(t *testing.T) {
	t.Run("Adding item with empty title fails", func(t *testing.T) {
		store := setup(t)

		_, err := store.AddItemToBasket(basket1Key, uuid.NewString(), "")
		require.Error(t, err)
	})

	t.Run("Too long item title fails", func(t *testing.T) {
		store := setup(t)

		longTitle := strings.Repeat("a", 256)
		_, err := store.AddItemToBasket(basket1Key, uuid.NewString(), longTitle)
		require.Error(t, err)
	})

	t.Run("UUID v1 basket key fails", func(t *testing.T) {
		store := setup(t)

		uuidV1Key := "6ba7b810-9dad-11d1-80b4-00c04fd430c8"
		itemID := uuid.NewString()

		_, err := store.AddItemToBasket(uuidV1Key, itemID, "Valid Title")
		require.Error(t, err)

		err = store.SetItemCompletion(uuidV1Key, itemID, false)
		require.Error(t, err)

		_, err = store.GetItemsForBasket(uuidV1Key)
		require.Error(t, err)
	})

	t.Run("Invalid item UUID fails", func(t *testing.T) {
		store := setup(t)

		uuidV1ItemID := "6ba7b810-9dad-11d1-80b4-00c04fd430c8"

		_, err := store.AddItemToBasket(basket1Key, "not-a-uuid", "Valid Title")
		require.Error(t, err)

		_, err = store.AddItemToBasket(basket1Key, uuidV1ItemID, "Valid Title")
		require.Error(t, err)

		require.Error(t, store.SetItemCompletion(basket1Key, "not-a-uuid", true))
		require.Error(t, store.DeleteItem(basket1Key, "not-a-uuid"))
		require.Error(t, store.RestoreItem(basket1Key, "not-a-uuid"))
	})

	t.Run("Non-canonical or non-RFC4122 UUIDv4 fails", func(t *testing.T) {
		store := setup(t)

		invalidIDs := []string{
			strings.ToUpper(uuid.NewString()),
			strings.ReplaceAll(uuid.NewString(), "-", ""),
			"urn:uuid:" + uuid.NewString(),
			"{" + uuid.NewString() + "}",
			"11111111-1111-4111-0111-111111111111",
			"11111111-1111-4111-c111-111111111111",
		}

		for _, id := range invalidIDs {
			require.False(t, IsValidUUIDv4(id), "expected invalid UUIDv4 for %q", id)
			require.False(t, IsValidBasketKey(id), "expected invalid basket key for %q", id)

			_, err := store.AddItemToBasket(basket1Key, id, "Valid Title")
			require.Error(t, err, "expected AddItemToBasket error for %q", id)
			require.Error(t, store.SetItemCompletion(basket1Key, id, true), "expected SetItemCompletion error for %q", id)
			require.Error(t, store.DeleteItem(basket1Key, id), "expected DeleteItem error for %q", id)
			require.Error(t, store.RestoreItem(basket1Key, id), "expected RestoreItem error for %q", id)
			_, err = store.GetItemsForBasket(id)
			require.Error(t, err, "expected GetItemsForBasket error for %q", id)
		}
	})
}

func Test_EmptyBasket(t *testing.T) {
	t.Run("Basket without items is serialized as [] and not null", func(t *testing.T) {
		store := setup(t)

		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)

		data, err := json.Marshal(items)
		require.NoError(t, err)
		require.JSONEq(t, "[]", string(data))
	})

	t.Run("Basket with all items deleted is serialized as []", func(t *testing.T) {
		store := setup(t)

		id, _ := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item 1")
		require.NoError(t, store.DeleteItem(basket1Key, id))

		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)

		data, err := json.Marshal(items)
		require.NoError(t, err)
		require.JSONEq(t, "[]", string(data))
	})
}

func Test_IsolatedBaskets(t *testing.T) {
	t.Run("Items in different baskets do not interfere", func(t *testing.T) {
		store := setup(t)

		id1, _ := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item A")
		store.AddItemToBasket(basket2Key, uuid.NewString(), "Item B")

		// Completing item in basket-1 should not affect basket-2
		err := store.SetItemCompletion(basket1Key, id1, true)
		require.NoError(t, err)

		items1, _ := store.GetItemsForBasket(basket1Key)
		require.Equal(t, []string{"Item A"}, titles(items1))
		require.True(t, items1[0].Completed)
	})

	t.Run("Completing item with wrong basket key fails", func(t *testing.T) {
		store := setup(t)

		id1, _ := store.AddItemToBasket(basket1Key, uuid.NewString(), "Item A")
		store.AddItemToBasket(basket2Key, uuid.NewString(), "Item B")

		// Attempting to complete item in basket-1 using basket-2 key should fail
		err := store.SetItemCompletion(basket2Key, id1, true)
		require.Error(t, err)
	})
}

func Test_DeleteAndRestore(t *testing.T) {
	t.Run("Soft-deletes and restores an item by UUID", func(t *testing.T) {
		store := setup(t)

		itemID := uuid.NewString()
		returnedID, err := store.AddItemToBasket(basket1Key, itemID, "Milk")
		require.NoError(t, err)
		require.Equal(t, itemID, returnedID)

		require.NoError(t, store.DeleteItem(basket1Key, itemID))
		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Empty(t, items)

		require.NoError(t, store.RestoreItem(basket1Key, itemID))
		items, err = store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Len(t, items, 1)
		require.Equal(t, itemID, items[0].ID)
		require.Equal(t, "Milk", items[0].Title)
	})

	t.Run("Deleting item with wrong basket key fails", func(t *testing.T) {
		store := setup(t)

		itemID, err := store.AddItemToBasket(basket1Key, uuid.NewString(), "Milk")
		require.NoError(t, err)

		require.Error(t, store.DeleteItem(basket2Key, itemID))
	})

	t.Run("Re-adding a deleted item by title reactivates it", func(t *testing.T) {
		store := setup(t)

		originalID := uuid.NewString()
		_, err := store.AddItemToBasket(basket1Key, originalID, "Milk")
		require.NoError(t, err)
		require.NoError(t, store.DeleteItem(basket1Key, originalID))

		returnedID, err := store.AddItemToBasket(basket1Key, uuid.NewString(), "Milk")
		require.NoError(t, err)
		require.Equal(t, originalID, returnedID)

		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Len(t, items, 1)
		require.Equal(t, originalID, items[0].ID)
		require.False(t, items[0].Completed)
	})

	t.Run("Completing a deleted item fails", func(t *testing.T) {
		store := setup(t)

		itemID := uuid.NewString()
		_, err := store.AddItemToBasket(basket1Key, itemID, "Milk")
		require.NoError(t, err)
		require.NoError(t, store.DeleteItem(basket1Key, itemID))

		require.Error(t, store.SetItemCompletion(basket1Key, itemID, true))

		require.NoError(t, store.RestoreItem(basket1Key, itemID))
		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Len(t, items, 1)
		require.False(t, items[0].Completed)
	})

	t.Run("Adding different title with duplicate item UUID fails", func(t *testing.T) {
		store := setup(t)

		itemID := uuid.NewString()
		_, err := store.AddItemToBasket(basket1Key, itemID, "Milk")
		require.NoError(t, err)

		_, err = store.AddItemToBasket(basket1Key, itemID, "Bread")
		require.Error(t, err)

		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Len(t, items, 1)
		require.Equal(t, itemID, items[0].ID)
		require.Equal(t, "Milk", items[0].Title)
	})
}

func Test_Migrations(t *testing.T) {
	t.Run("Backfills unique UUIDv4 for existing active and deleted items on migration 00003", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "migration_test.db")

		conn, err := sqlx.Open("sqlite", dbPath)
		require.NoError(t, err)
		defer func() { _ = conn.Close() }()
		require.NoError(t, goose.SetDialect("sqlite3"))
		goose.SetBaseFS(embedMigrations)
		require.NoError(t, goose.UpTo(conn.DB, "migrations", 2))

		_, err = conn.Exec("INSERT INTO baskets (key) VALUES (?)", basket1Key)
		require.NoError(t, err)
		_, err = conn.Exec(
			"INSERT INTO basket_items (basket_key, title, completed, status) VALUES (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?)",
			basket1Key, "Milk", 0, StatusActive,
			basket1Key, "Bread", 1, StatusActive,
			basket1Key, "Eggs", 0, StatusDeleted,
		)
		require.NoError(t, err)
		require.NoError(t, conn.Close())

		store, err := NewSqliteStore(dbPath)
		require.NoError(t, err)
		t.Cleanup(func() { _ = store.Close() })

		type migratedRow struct {
			Title  string     `db:"title"`
			UUID   string     `db:"uuid"`
			Status ItemStatus `db:"status"`
		}
		var rows []migratedRow
		err = store.conn.Select(&rows, "SELECT title, uuid, status FROM basket_items WHERE basket_key = ?", basket1Key)
		require.NoError(t, err)
		require.Len(t, rows, 3)

		seenUUIDs := make(map[string]bool)
		uuidByTitle := make(map[string]string)
		for _, row := range rows {
			require.True(t, IsValidUUIDv4(row.UUID), "expected valid UUIDv4 for %s, got %q", row.Title, row.UUID)
			require.False(t, seenUUIDs[row.UUID], "duplicate UUID generated: %s", row.UUID)
			seenUUIDs[row.UUID] = true
			uuidByTitle[row.Title] = row.UUID
		}

		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Len(t, items, 2)

		itemByTitle := make(map[string]Item)
		for _, item := range items {
			itemByTitle[item.Title] = item
		}
		require.Equal(t, uuidByTitle["Milk"], itemByTitle["Milk"].ID)
		require.False(t, itemByTitle["Milk"].Completed)
		require.Equal(t, uuidByTitle["Bread"], itemByTitle["Bread"].ID)
		require.True(t, itemByTitle["Bread"].Completed)

		require.NoError(t, store.SetItemCompletion(basket1Key, uuidByTitle["Milk"], true))
		require.NoError(t, store.RestoreItem(basket1Key, uuidByTitle["Eggs"]))

		itemsAfter, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Len(t, itemsAfter, 3)

		foundEggs := false
		for _, item := range itemsAfter {
			if item.Title == "Eggs" {
				foundEggs = true
				require.Equal(t, uuidByTitle["Eggs"], item.ID)
			}
			if item.Title == "Milk" {
				require.True(t, item.Completed)
			}
		}
		require.True(t, foundEggs)
	})

	t.Run("Preserves touched_at ordering as monotonic touched_seq on migration 00004", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "migration_touched_seq_test.db")

		conn, err := sqlx.Open("sqlite", dbPath)
		require.NoError(t, err)
		defer func() { _ = conn.Close() }()
		require.NoError(t, goose.SetDialect("sqlite3"))
		goose.SetBaseFS(embedMigrations)
		require.NoError(t, goose.UpTo(conn.DB, "migrations", 3))

		milkID := uuid.NewString()
		breadID := uuid.NewString()
		eggsID := uuid.NewString()

		_, err = conn.Exec("INSERT INTO baskets (key) VALUES (?)", basket1Key)
		require.NoError(t, err)
		// Insert with touched_at out of id order (Bread > Eggs > Milk) to ensure migration orders by touched_at, not id.
		_, err = conn.Exec(
			"INSERT INTO basket_items (basket_key, uuid, title, completed, status, touched_at) VALUES (?, ?, ?, 0, ?, ?), (?, ?, ?, 0, ?, ?), (?, ?, ?, 0, ?, ?)",
			basket1Key, milkID, "Milk", StatusActive, "2026-01-01 10:00:00.000",
			basket1Key, breadID, "Bread", StatusActive, "2026-01-01 10:00:02.000",
			basket1Key, eggsID, "Eggs", StatusActive, "2026-01-01 10:00:01.000",
		)
		require.NoError(t, err)
		require.NoError(t, conn.Close())

		store, err := NewSqliteStore(dbPath)
		require.NoError(t, err)
		t.Cleanup(func() { _ = store.Close() })

		// After migration, touched_seq preserves touched_at DESC: Bread (3), Eggs (2), Milk (1).
		items, err := store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Equal(t, []string{"Bread", "Eggs", "Milk"}, titles(items))

		// Subsequent mutation must get touched_seq > 3, moving Milk to the top.
		require.NoError(t, store.SetItemCompletion(basket1Key, milkID, false))
		items, err = store.GetItemsForBasket(basket1Key)
		require.NoError(t, err)
		require.Equal(t, []string{"Milk", "Bread", "Eggs"}, titles(items))
	})
}
