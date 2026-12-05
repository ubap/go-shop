package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/require"
)

func Test_HandleWebSocket(t *testing.T) {
	t.Run("Plain HTTP request is rejected without panicking", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/ws?id=7d74de4b-dd45-4aa8-b6ba-11484bc92a93", nil)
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
				conn.Close()
			}
			require.Error(t, err)
			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
		}
		require.Empty(t, rooms)
	})
}
