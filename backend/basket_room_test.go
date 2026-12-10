package main

import (
	"encoding/json"
	"go-shop/backend/db"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

type blockingStore struct {
	db.Store
	enteredOnce sync.Once
	entered     chan struct{}
	release     chan struct{}
	items       []db.Item
}

func (s *blockingStore) GetItemsForBasket(basketKey string) ([]db.Item, error) {
	s.enteredOnce.Do(func() { close(s.entered) })
	<-s.release
	return s.items, nil
}

func withBlockingStore(t *testing.T, items []db.Item) *blockingStore {
	t.Helper()

	prevStore := store
	bs := &blockingStore{
		entered: make(chan struct{}),
		release: make(chan struct{}),
		items:   items,
	}
	store = bs
	t.Cleanup(func() {
		store = prevStore
		roomsMu.Lock()
		rooms = make(map[string]*BasketRoom)
		roomsMu.Unlock()
	})
	return bs
}

func Test_JoinRoom(t *testing.T) {
	t.Run("Does not hold roomsMu while loading initial items from store", func(t *testing.T) {
		itemID := uuid.NewString()
		bs := withBlockingStore(t, []db.Item{{ID: itemID, Title: "Milk"}})

		client := newClient(nil)
		done := make(chan struct{})
		go func() {
			defer close(done)
			joinRoom(testBasketID, client)
		}()

		select {
		case <-bs.entered:
		case <-time.After(time.Second):
			t.Fatal("timed out waiting for GetItemsForBasket")
		}

		locked := roomsMu.TryLock()
		if locked {
			roomsMu.Unlock()
		}
		close(bs.release)
		<-done

		require.True(t, locked, "roomsMu must not be held during store.GetItemsForBasket")

		raw := <-client.send
		var msg S2CMessage
		require.NoError(t, json.Unmarshal(raw, &msg))
		require.Equal(t, S2CFullList, msg.Type)
		require.Len(t, msg.Items, 1)
		require.Equal(t, itemID, msg.Items[0].ID)
		require.Equal(t, "Milk", msg.Items[0].Title)
	})

	t.Run("Does not overwrite newer broadcast with stale initial list", func(t *testing.T) {
		bs := withBlockingStore(t, []db.Item{})

		client := newClient(nil)
		done := make(chan struct{})
		go func() {
			defer close(done)
			joinRoom(testBasketID, client)
		}()

		select {
		case <-bs.entered:
		case <-time.After(time.Second):
			t.Fatal("timed out waiting for GetItemsForBasket")
		}

		roomsMu.Lock()
		room := rooms[testBasketID]
		roomsMu.Unlock()
		require.NotNil(t, room)

		itemID := uuid.NewString()
		room.Broadcast(S2CMessage{
			Type:  S2CFullList,
			Items: []db.Item{{ID: itemID, Title: "Milk"}},
		})

		close(bs.release)
		<-done

		raw := <-client.send
		var msg S2CMessage
		require.NoError(t, json.Unmarshal(raw, &msg))
		require.Len(t, msg.Items, 1)
		require.Equal(t, "Milk", msg.Items[0].Title)
		require.Empty(t, client.send, "stale initial list must not overwrite newer broadcast")
	})
}

func Test_Broadcast(t *testing.T) {
	t.Run("Drops slow client with full send buffer without blocking others", func(t *testing.T) {
		prevBuf := wsSendBufferSize
		wsSendBufferSize = 1
		t.Cleanup(func() { wsSendBufferSize = prevBuf })

		slow := newClient(nil)
		fast := newClient(nil)
		slow.send <- []byte("prefilled")

		room := &BasketRoom{
			basketKey: testBasketID,
			clients:   map[*Client]bool{slow: true, fast: true},
		}

		itemID := uuid.NewString()
		room.Broadcast(S2CMessage{
			Type:  S2CFullList,
			Items: []db.Item{{ID: itemID, Title: "Milk"}},
		})

		raw := <-fast.send
		var msg S2CMessage
		require.NoError(t, json.Unmarshal(raw, &msg))
		require.Equal(t, S2CFullList, msg.Type)
		require.Len(t, msg.Items, 1)
		require.Equal(t, "Milk", msg.Items[0].Title)

		room.mu.Lock()
		_, slowPresent := room.clients[slow]
		_, fastPresent := room.clients[fast]
		room.mu.Unlock()

		require.False(t, slowPresent, "slow client must be removed from room")
		require.True(t, fastPresent, "fast client must remain in room")

		require.Equal(t, []byte("prefilled"), <-slow.send)
		_, ok := <-slow.send
		require.False(t, ok, "slow.send must be closed after drop")
	})
}
