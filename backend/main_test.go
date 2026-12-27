package main

import (
	"go-shop/backend/db"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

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
		c1, c2 := newClient(nil), newClient(nil)
		rooms = map[string]*BasketRoom{
			testBasketID: {clients: map[*Client]bool{c1: true, c2: true}},
		}
		defer func() { rooms = make(map[string]*BasketRoom) }()

		leaveRoom(testBasketID, c1)
		require.Contains(t, rooms, testBasketID)
	})

	t.Run("Removes room when last client leaves", func(t *testing.T) {
		c1 := newClient(nil)
		rooms = map[string]*BasketRoom{
			testBasketID: {clients: map[*Client]bool{c1: true}},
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

func Test_NewSPAHandler_PWAHeaders(t *testing.T) {
	distFS := fstest.MapFS{
		"index.html": {
			Data: []byte(`<!doctype html><html><script>window.__INITIAL_DATA__ = null /* INJECT_INITIAL_DATA */;</script></html>`),
		},
		"service-worker.js": {
			Data: []byte(`console.log("sw");`),
		},
		"manifest.webmanifest": {
			Data: []byte(`{"name":"Shopping List"}`),
		},
		"_app/immutable/entry/app.js": {
			Data: []byte(`export const ok = true;`),
		},
		"icons/icon-192.png": {
			Data: []byte("fake-png-bytes"),
		},
	}
	handler := newSPAHandler(distFS)

	t.Run("Serves service worker with JS content-type and no-store cache headers", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/service-worker.js", nil)
		rec := httptest.NewRecorder()

		handler(rec, req)

		require.Equal(t, http.StatusOK, rec.Code)
		require.Equal(t, "application/javascript; charset=utf-8", rec.Header().Get("Content-Type"))
		require.Equal(t, "no-cache, no-store, must-revalidate", rec.Header().Get("Cache-Control"))
		require.Equal(t, `console.log("sw");`, rec.Body.String())
	})

	t.Run("Serves manifest with manifest+json content-type and no-cache", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/manifest.webmanifest", nil)
		rec := httptest.NewRecorder()

		handler(rec, req)

		require.Equal(t, http.StatusOK, rec.Code)
		require.Equal(t, "application/manifest+json; charset=utf-8", rec.Header().Get("Content-Type"))
		require.Equal(t, "no-cache", rec.Header().Get("Cache-Control"))
		require.Equal(t, `{"name":"Shopping List"}`, rec.Body.String())
	})

	t.Run("Serves immutable assets with long-lived immutable cache header", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/_app/immutable/entry/app.js", nil)
		rec := httptest.NewRecorder()

		handler(rec, req)

		require.Equal(t, http.StatusOK, rec.Code)
		require.Equal(t, "public, max-age=31536000, immutable", rec.Header().Get("Cache-Control"))
		require.Equal(t, `export const ok = true;`, rec.Body.String())
	})

	t.Run("Returns SPA index.html for directory paths instead of directory listing", func(t *testing.T) {
		for _, dirPath := range []string{"/icons", "/icons/"} {
			req := httptest.NewRequest(http.MethodGet, dirPath, nil)
			rec := httptest.NewRecorder()

			handler(rec, req)

			require.Equal(t, http.StatusOK, rec.Code, dirPath)
			require.Equal(t, "text/html; charset=utf-8", rec.Header().Get("Content-Type"), dirPath)
			require.Contains(t, rec.Body.String(), "window.__INITIAL_DATA__", dirPath)
		}
	})

	t.Run("Serves static icon file bytes", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/icons/icon-192.png", nil)
		rec := httptest.NewRecorder()

		handler(rec, req)

		require.Equal(t, http.StatusOK, rec.Code)
		require.Equal(t, "fake-png-bytes", rec.Body.String())
	})
}
