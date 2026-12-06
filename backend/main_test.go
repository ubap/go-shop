package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/require"
)

const testBasketID = "7d74de4b-dd45-4aa8-b6ba-11484bc92a93"

func Test_HandleWebSocket(t *testing.T) {
	t.Run("Plain HTTP request is rejected without panicking", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/ws?id="+testBasketID, nil)
		rec := httptest.NewRecorder()

		require.NotPanics(t, func() { handleWebSocket(rec, req) })
		require.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Invalid basket id is rejected with 400", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(handleWebSocket))
		defer srv.Close()
		wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"

		queries := []string{
			"",
			"?id=not-a-uuid",
			"?id=6ba7b810-9dad-11d1-80b4-00c04fd430c8", // UUID v1; only UUID v4 is accepted
		}
		for _, query := range queries {
			conn, resp, err := websocket.DefaultDialer.Dial(wsURL+query, nil)
			if conn != nil {
				_ = conn.Close()
			}
			require.Error(t, err)
			require.NotNil(t, resp)
			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
		}
		require.Empty(t, rooms)
	})
}

func Test_LeaveRoom(t *testing.T) {
	t.Run("Keeps room while other clients remain", func(t *testing.T) {
		c1, c2 := &websocket.Conn{}, &websocket.Conn{}
		rooms = map[string]*BasketRoom{
			testBasketID: {clients: map[*websocket.Conn]bool{c1: true, c2: true}},
		}
		defer func() { rooms = make(map[string]*BasketRoom) }()

		leaveRoom(testBasketID, c1)
		require.Contains(t, rooms, testBasketID)
	})

	t.Run("Removes room when last client leaves", func(t *testing.T) {
		c1 := &websocket.Conn{}
		rooms = map[string]*BasketRoom{
			testBasketID: {clients: map[*websocket.Conn]bool{c1: true}},
		}
		defer func() { rooms = make(map[string]*BasketRoom) }()

		leaveRoom(testBasketID, c1)
		require.NotContains(t, rooms, testBasketID)
	})
}
