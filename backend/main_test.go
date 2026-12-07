package main

import (
	"go-shop/backend/db"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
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

func Test_SPAHandler(t *testing.T) {
	handler := SPAHandler()

	t.Run("Disables caching for root HTML", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		rec := httptest.NewRecorder()

		handler(rec, req)

		require.Equal(t, http.StatusOK, rec.Code)
		require.Equal(t, "no-cache, no-store, must-revalidate", rec.Header().Get("Cache-Control"))
		require.Equal(t, "text/html; charset=utf-8", rec.Header().Get("Content-Type"))
	})

	t.Run("Disables caching and injects initial data for basket HTML", func(t *testing.T) {
		prevStore := store
		s, err := db.NewSqliteStore(":memory:")
		require.NoError(t, err)
		store = s
		t.Cleanup(func() {
			store = prevStore
			_ = s.Close()
		})

		itemID := uuid.NewString()
		_, err = store.AddItemToBasket(testBasketID, itemID, "Milk")
		require.NoError(t, err)

		req := httptest.NewRequest(http.MethodGet, "/basket/"+testBasketID, nil)
		rec := httptest.NewRecorder()

		handler(rec, req)

		require.Equal(t, http.StatusOK, rec.Code)
		require.Equal(t, "no-cache, no-store, must-revalidate", rec.Header().Get("Cache-Control"))
		require.Equal(t, "text/html; charset=utf-8", rec.Header().Get("Content-Type"))
		require.Contains(t, rec.Body.String(), `"name":"Milk"`)
		require.Contains(t, rec.Body.String(), itemID)
	})
}
