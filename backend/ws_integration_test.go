package main

import (
	"fmt"
	"go-shop/backend/db"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/require"
)

func withWSConfig(t *testing.T, writeWait, pongWait, pingPeriod time.Duration, sendBuf int) {
	t.Helper()
	prevWrite, prevPong, prevPing, prevBuf := wsWriteWait, wsPongWait, wsPingPeriod, wsSendBufferSize
	wsWriteWait = writeWait
	wsPongWait = pongWait
	wsPingPeriod = pingPeriod
	wsSendBufferSize = sendBuf
	t.Cleanup(func() {
		wsWriteWait = prevWrite
		wsPongWait = prevPong
		wsPingPeriod = prevPing
		wsSendBufferSize = prevBuf
	})
}

func startWSServer(t *testing.T) string {
	t.Helper()

	prevStore := store
	s, err := db.NewSqliteStore(":memory:")
	require.NoError(t, err)
	store = s
	t.Cleanup(func() {
		store = prevStore
		_ = s.Close()
		roomsMu.Lock()
		rooms = make(map[string]*BasketRoom)
		roomsMu.Unlock()
	})

	srv := httptest.NewServer(http.HandlerFunc(handleWebSocket))
	t.Cleanup(srv.Close)
	return "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"
}

func readMessage(t *testing.T, conn *websocket.Conn) S2CMessage {
	t.Helper()

	require.NoError(t, conn.SetReadDeadline(time.Now().Add(time.Second)))
	var msg S2CMessage
	require.NoError(t, conn.ReadJSON(&msg))
	return msg
}

func readList(t *testing.T, conn *websocket.Conn) []db.Item {
	t.Helper()

	msg := readMessage(t, conn)
	require.Equal(t, S2CFullList, msg.Type)
	return msg.Items
}

func dialBasket(t *testing.T, wsURL, id string) *websocket.Conn {
	t.Helper()

	conn, _, err := websocket.DefaultDialer.Dial(wsURL+"?id="+id, nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = conn.Close() })

	// Drain initial full_list so joinRoom has finished before commands are sent.
	readList(t, conn)
	return conn
}

func sendCommand(t *testing.T, conn *websocket.Conn, cmd C2SMessage) {
	t.Helper()
	require.NoError(t, conn.WriteJSON(cmd))
}

func Test_WebSocketIntegration(t *testing.T) {
	t.Run("Syncs add, complete, delete, and restore between two clients", func(t *testing.T) {
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)
		c2 := dialBasket(t, wsURL, testBasketID)

		itemID := uuid.NewString()
		sendCommand(t, c1, C2SMessage{Type: C2SAddItem, Id: itemID, ItemName: "  Milk  "})
		items1 := readList(t, c1)
		items2 := readList(t, c2)
		require.Len(t, items1, 1)
		require.Equal(t, itemID, items1[0].ID)
		require.Equal(t, "Milk", items1[0].Title)
		require.False(t, items1[0].Completed)
		require.Equal(t, items1, items2)

		sendCommand(t, c2, C2SMessage{Type: C2SSetItemCompletion, Id: itemID, Completed: true})
		items1 = readList(t, c1)
		items2 = readList(t, c2)
		require.True(t, items1[0].Completed)
		require.Equal(t, items1, items2)

		sendCommand(t, c1, C2SMessage{Type: C2SDeleteItem, Id: itemID})
		require.Empty(t, readList(t, c1))
		require.Empty(t, readList(t, c2))

		sendCommand(t, c1, C2SMessage{Type: C2SRestoreItem, Id: itemID})
		items1 = readList(t, c1)
		items2 = readList(t, c2)
		require.Len(t, items1, 1)
		require.Equal(t, "Milk", items1[0].Title)
		require.Equal(t, items1, items2)
	})

	t.Run("Isolates items between different baskets", func(t *testing.T) {
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)
		c2 := dialBasket(t, wsURL, "afde3d43-b023-42dd-80bb-9bf36d09d83c")

		sendCommand(t, c1, C2SMessage{Type: C2SAddItem, Id: uuid.NewString(), ItemName: "Apples"})
		items1 := readList(t, c1)
		require.Len(t, items1, 1)
		require.Equal(t, "Apples", items1[0].Title)

		sendCommand(t, c2, C2SMessage{Type: C2SAddItem, Id: uuid.NewString(), ItemName: "Bananas"})
		items2 := readList(t, c2)
		require.Len(t, items2, 1)
		require.Equal(t, "Bananas", items2[0].Title)
	})

	t.Run("Keeps room alive until last client disconnects", func(t *testing.T) {
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)
		c2 := dialBasket(t, wsURL, testBasketID)

		require.NoError(t, c1.Close())
		require.Eventually(t, func() bool {
			roomsMu.Lock()
			defer roomsMu.Unlock()
			room, ok := rooms[testBasketID]
			if !ok {
				return false
			}
			room.mu.Lock()
			defer room.mu.Unlock()
			return len(room.clients) == 1
		}, time.Second, 10*time.Millisecond)

		sendCommand(t, c2, C2SMessage{Type: C2SAddItem, Id: uuid.NewString(), ItemName: "Eggs"})
		items := readList(t, c2)
		require.Len(t, items, 1)
		require.Equal(t, "Eggs", items[0].Title)

		require.NoError(t, c2.Close())
		require.Eventually(t, func() bool {
			roomsMu.Lock()
			defer roomsMu.Unlock()
			_, ok := rooms[testBasketID]
			return !ok
		}, time.Second, 10*time.Millisecond)
	})

	t.Run("Does not broadcast when store mutations fail", func(t *testing.T) {
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)

		sendCommand(t, c1, C2SMessage{Type: C2SAddItem, Id: "", ItemName: "MissingID"})
		sendCommand(t, c1, C2SMessage{Type: C2SAddItem, Id: "not-a-uuid", ItemName: "BadID"})
		sendCommand(t, c1, C2SMessage{Type: C2SSetItemCompletion, Id: uuid.NewString(), Completed: true})
		sendCommand(t, c1, C2SMessage{Type: C2SDeleteItem, Id: uuid.NewString()})
		sendCommand(t, c1, C2SMessage{Type: C2SRestoreItem, Id: uuid.NewString()})

		// Sentinel: WS commands run in FIFO order, so seeing "Milk" as the first broadcast proves none of the failed commands broadcast.
		validID := uuid.NewString()
		sendCommand(t, c1, C2SMessage{Type: C2SAddItem, Id: validID, ItemName: "Milk"})

		items := readList(t, c1)
		require.Len(t, items, 1)
		require.Equal(t, validID, items[0].ID)
		require.Equal(t, "Milk", items[0].Title)
	})

	t.Run("Rejects oversized WebSocket message and closes connection", func(t *testing.T) {
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)

		sendCommand(t, c1, C2SMessage{
			Type:     C2SAddItem,
			Id:       uuid.NewString(),
			ItemName: strings.Repeat("a", 70*1024),
		})

		require.NoError(t, c1.SetReadDeadline(time.Now().Add(time.Second)))
		_, _, err := c1.ReadMessage()
		require.Error(t, err)

		require.Eventually(t, func() bool {
			roomsMu.Lock()
			defer roomsMu.Unlock()
			_, ok := rooms[testBasketID]
			return !ok
		}, time.Second, 10*time.Millisecond)
	})

	t.Run("Disconnects unresponsive client that fails to answer pings", func(t *testing.T) {
		withWSConfig(t, 50*time.Millisecond, 120*time.Millisecond, 40*time.Millisecond, wsSendBufferSize)
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)
		c1.SetPingHandler(func(string) error { return nil })

		require.NoError(t, c1.SetReadDeadline(time.Now().Add(time.Second)))
		for {
			if _, _, err := c1.ReadMessage(); err != nil {
				break
			}
		}

		require.Eventually(t, func() bool {
			roomsMu.Lock()
			defer roomsMu.Unlock()
			_, ok := rooms[testBasketID]
			return !ok
		}, time.Second, 10*time.Millisecond)
	})

	t.Run("Keeps responsive client alive past pongWait via ping and pong", func(t *testing.T) {
		withWSConfig(t, 50*time.Millisecond, 120*time.Millisecond, 40*time.Millisecond, wsSendBufferSize)
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)

		msgs := make(chan S2CMessage, 4)
		readerDone := make(chan struct{})
		go func() {
			defer close(readerDone)
			for {
				var msg S2CMessage
				if err := c1.ReadJSON(&msg); err != nil {
					return
				}
				msgs <- msg
			}
		}()
		t.Cleanup(func() {
			_ = c1.Close()
			<-readerDone
		})

		time.Sleep(260 * time.Millisecond)

		itemID := uuid.NewString()
		sendCommand(t, c1, C2SMessage{Type: C2SAddItem, Id: itemID, ItemName: "Milk"})

		select {
		case msg := <-msgs:
			require.Equal(t, S2CFullList, msg.Type)
			require.Len(t, msg.Items, 1)
			require.Equal(t, itemID, msg.Items[0].ID)
			require.Equal(t, "Milk", msg.Items[0].Title)
		case <-time.After(time.Second):
			t.Fatal("timed out waiting for broadcast after pongWait elapsed")
		}
	})

	t.Run("Slow client does not block other clients in same or another basket", func(t *testing.T) {
		withWSConfig(t, 50*time.Millisecond, wsPongWait, wsPingPeriod, 2)
		wsURL := startWSServer(t)
		_ = dialBasket(t, wsURL, testBasketID) // slow client: never reads again
		fast := dialBasket(t, wsURL, testBasketID)

		for i := range 10 {
			title := fmt.Sprintf("Item %d", i)
			sendCommand(t, fast, C2SMessage{Type: C2SAddItem, Id: uuid.NewString(), ItemName: title})
			items := readList(t, fast)
			require.Len(t, items, i+1)
		}

		other := dialBasket(t, wsURL, "afde3d43-b023-42dd-80bb-9bf36d09d83c")
		sendCommand(t, other, C2SMessage{Type: C2SAddItem, Id: uuid.NewString(), ItemName: "Bananas"})
		items := readList(t, other)
		require.Len(t, items, 1)
		require.Equal(t, "Bananas", items[0].Title)
	})

	t.Run("Syncs batch of ops with single broadcast and acks only sender", func(t *testing.T) {
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)
		c2 := dialBasket(t, wsURL, testBasketID)

		milkID := uuid.NewString()
		breadID := uuid.NewString()
		op1 := uuid.NewString()
		op2 := uuid.NewString()
		op3 := uuid.NewString()

		sendCommand(t, c1, C2SMessage{
			Type: C2SSync,
			Ops: []SyncOp{
				{OpId: op1, Type: C2SAddItem, Id: milkID, ItemName: "  Milk  "},
				{OpId: op2, Type: C2SAddItem, Id: breadID, ItemName: "Bread"},
				{OpId: op3, Type: C2SSetItemCompletion, Id: milkID, Completed: true},
			},
		})

		msg1 := readMessage(t, c1)
		require.Equal(t, S2CSyncResult, msg1.Type)
		require.Equal(t, []string{op1, op2, op3}, msg1.AckedOpIds)
		require.Len(t, msg1.Items, 2)
		require.Equal(t, "Bread", msg1.Items[0].Title)
		require.False(t, msg1.Items[0].Completed)
		require.Equal(t, "Milk", msg1.Items[1].Title)
		require.True(t, msg1.Items[1].Completed)

		msg2 := readMessage(t, c2)
		require.Equal(t, S2CFullList, msg2.Type)
		require.Empty(t, msg2.AckedOpIds)
		require.Equal(t, msg1.Items, msg2.Items)

		// Sentinel: next command must be the next message read by both clients (proving batch caused only 1 broadcast).
		eggsID := uuid.NewString()
		sendCommand(t, c2, C2SMessage{Type: C2SAddItem, Id: eggsID, ItemName: "Eggs"})
		items1 := readList(t, c1)
		items2 := readList(t, c2)
		require.Len(t, items1, 3)
		require.Equal(t, "Eggs", items1[0].Title)
		require.Equal(t, items1, items2)
	})

	t.Run("Acks failed sync ops to sender without broadcasting to other clients when nothing mutates", func(t *testing.T) {
		wsURL := startWSServer(t)
		c1 := dialBasket(t, wsURL, testBasketID)
		c2 := dialBasket(t, wsURL, testBasketID)

		opFail := uuid.NewString()
		sendCommand(t, c1, C2SMessage{
			Type: C2SSync,
			Ops: []SyncOp{
				{OpId: opFail, Type: C2SSetItemCompletion, Id: uuid.NewString(), Completed: true},
			},
		})

		msg1 := readMessage(t, c1)
		require.Equal(t, S2CSyncResult, msg1.Type)
		require.Equal(t, []string{opFail}, msg1.AckedOpIds)
		require.Empty(t, msg1.Items)

		// Sentinel from c2: its first received message must be Eggs, proving c1's no-mutation sync did not broadcast to c2.
		eggsID := uuid.NewString()
		sendCommand(t, c2, C2SMessage{Type: C2SAddItem, Id: eggsID, ItemName: "Eggs"})
		items2 := readList(t, c2)
		require.Len(t, items2, 1)
		require.Equal(t, eggsID, items2[0].ID)
		require.Equal(t, "Eggs", items2[0].Title)
	})
}
