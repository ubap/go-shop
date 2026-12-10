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

func Test_Sync(t *testing.T) {
	newTestRoom := func(t *testing.T) (*BasketRoom, *Client, *Client) {
		t.Helper()
		s, err := db.NewSqliteStore(":memory:")
		require.NoError(t, err)
		t.Cleanup(func() { _ = s.Close() })

		sender := newClient(nil)
		other := newClient(nil)
		room := &BasketRoom{
			basketKey: testBasketID,
			clients:   map[*Client]bool{sender: true, other: true},
			store:     s,
		}
		return room, sender, other
	}

	readClientMsg := func(t *testing.T, c *Client) S2CMessage {
		t.Helper()
		select {
		case raw := <-c.send:
			var msg S2CMessage
			require.NoError(t, json.Unmarshal(raw, &msg))
			return msg
		default:
			t.Fatal("expected message in client send channel")
			return S2CMessage{}
		}
	}

	t.Run("Applies batch in order with single broadcast and acks only sender", func(t *testing.T) {
		room, sender, other := newTestRoom(t)

		milkID := uuid.NewString()
		breadID := uuid.NewString()
		op1 := uuid.NewString()
		op2 := uuid.NewString()
		op3 := uuid.NewString()

		room.Sync(sender, []SyncOp{
			{OpId: op1, Type: C2SAddItem, Id: milkID, ItemName: "  Milk  "},
			{OpId: op2, Type: C2SAddItem, Id: breadID, ItemName: "Bread"},
			{OpId: op3, Type: C2SSetItemCompletion, Id: milkID, Completed: true},
		})

		senderMsg := readClientMsg(t, sender)
		require.Empty(t, sender.send)
		require.Equal(t, S2CSyncResult, senderMsg.Type)
		require.Equal(t, []string{op1, op2, op3}, senderMsg.AckedOpIds)
		require.Len(t, senderMsg.Items, 2)
		require.Equal(t, breadID, senderMsg.Items[0].ID)
		require.Equal(t, "Bread", senderMsg.Items[0].Title)
		require.False(t, senderMsg.Items[0].Completed)
		require.Equal(t, milkID, senderMsg.Items[1].ID)
		require.Equal(t, "Milk", senderMsg.Items[1].Title)
		require.True(t, senderMsg.Items[1].Completed)

		otherMsg := readClientMsg(t, other)
		require.Empty(t, other.send)
		require.Equal(t, S2CFullList, otherMsg.Type)
		require.Empty(t, otherMsg.AckedOpIds)
		require.Equal(t, senderMsg.Items, otherMsg.Items)
	})

	t.Run("Continues batch and acks failed ops, skipping broadcast to others when nothing mutates", func(t *testing.T) {
		room, sender, other := newTestRoom(t)

		opFailOnly := uuid.NewString()
		room.Sync(sender, []SyncOp{
			{OpId: opFailOnly, Type: C2SSetItemCompletion, Id: uuid.NewString(), Completed: true},
		})

		senderMsg := readClientMsg(t, sender)
		require.Equal(t, S2CSyncResult, senderMsg.Type)
		require.Equal(t, []string{opFailOnly}, senderMsg.AckedOpIds)
		require.Empty(t, senderMsg.Items)
		require.Empty(t, other.send)

		opFail := uuid.NewString()
		opAdd := uuid.NewString()
		milkID := uuid.NewString()
		room.Sync(sender, []SyncOp{
			{OpId: opFail, Type: C2SDeleteItem, Id: uuid.NewString()},
			{OpId: opAdd, Type: C2SAddItem, Id: milkID, ItemName: "Milk"},
		})

		senderMsg = readClientMsg(t, sender)
		require.Equal(t, S2CSyncResult, senderMsg.Type)
		require.Equal(t, []string{opFail, opAdd}, senderMsg.AckedOpIds)
		require.Len(t, senderMsg.Items, 1)
		require.Equal(t, milkID, senderMsg.Items[0].ID)

		otherMsg := readClientMsg(t, other)
		require.Empty(t, otherMsg.AckedOpIds)
		require.Equal(t, senderMsg.Items, otherMsg.Items)
	})

	t.Run("Resolves canonical item ID within batch when re-adding an existing or deleted title", func(t *testing.T) {
		room, sender, _ := newTestRoom(t)

		originalID := uuid.NewString()
		_, err := room.store.AddItemToBasket(testBasketID, originalID, "Milk")
		require.NoError(t, err)
		require.NoError(t, room.store.DeleteItem(testBasketID, originalID))

		newClientID := uuid.NewString()
		op1 := uuid.NewString()
		op2 := uuid.NewString()
		room.Sync(sender, []SyncOp{
			{OpId: op1, Type: C2SAddItem, Id: newClientID, ItemName: "Milk"},
			{OpId: op2, Type: C2SSetItemCompletion, Id: newClientID, Completed: true},
		})

		senderMsg := readClientMsg(t, sender)
		require.Equal(t, S2CSyncResult, senderMsg.Type)
		require.Equal(t, []string{op1, op2}, senderMsg.AckedOpIds)
		require.Len(t, senderMsg.Items, 1)
		require.Equal(t, originalID, senderMsg.Items[0].ID)
		require.True(t, senderMsg.Items[0].Completed)
	})

	t.Run("Ignores empty sync batch without sending messages", func(t *testing.T) {
		room, sender, other := newTestRoom(t)

		room.Sync(sender, nil)
		room.Sync(sender, []SyncOp{})

		require.Empty(t, sender.send)
		require.Empty(t, other.send)
	})
}
