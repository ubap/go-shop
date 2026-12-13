package main

import (
	"go-shop/backend/db"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/require"
)

func startFullTestServer(t *testing.T) (baseURL string, wsURL string) {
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

	srv := httptest.NewServer(newHTTPMux())
	t.Cleanup(srv.Close)
	return srv.URL, "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"
}

func scrapeMetrics(t *testing.T, baseURL string) string {
	t.Helper()

	resp, err := http.Get(baseURL + "/metrics")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Contains(t, resp.Header.Get("Content-Type"), "text/plain")

	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	return string(body)
}

func containsMetricLine(body, line string) bool {
	return slices.Contains(strings.Split(strings.ReplaceAll(body, "\r\n", "\n"), "\n"), line)
}

func Test_MetricsEndpoint(t *testing.T) {
	t.Run("Reports zero active baskets and connections initially with gauge metadata", func(t *testing.T) {
		baseURL, _ := startFullTestServer(t)

		body := scrapeMetrics(t, baseURL)
		require.True(t, containsMetricLine(body, "# TYPE goshop_ws_connections_active gauge"))
		require.True(t, containsMetricLine(body, "# TYPE goshop_baskets_active gauge"))
		require.True(t, containsMetricLine(body, "goshop_ws_connections_active 0"))
		require.True(t, containsMetricLine(body, "goshop_baskets_active 0"))
	})

	t.Run("Tracks active baskets and connections across multiple clients and disconnects", func(t *testing.T) {
		baseURL, wsURL := startFullTestServer(t)
		basketA := testBasketID
		basketB := uuid.NewString()

		c1 := dialBasket(t, wsURL, basketA)
		body := scrapeMetrics(t, baseURL)
		require.True(t, containsMetricLine(body, "goshop_baskets_active 1"))
		require.True(t, containsMetricLine(body, "goshop_ws_connections_active 1"))

		c2 := dialBasket(t, wsURL, basketA)
		body = scrapeMetrics(t, baseURL)
		require.True(t, containsMetricLine(body, "goshop_baskets_active 1"))
		require.True(t, containsMetricLine(body, "goshop_ws_connections_active 2"))

		c3 := dialBasket(t, wsURL, basketB)
		body = scrapeMetrics(t, baseURL)
		require.True(t, containsMetricLine(body, "goshop_baskets_active 2"))
		require.True(t, containsMetricLine(body, "goshop_ws_connections_active 3"))

		_ = c1.Close()
		require.Eventually(t, func() bool {
			b := scrapeMetrics(t, baseURL)
			return containsMetricLine(b, "goshop_baskets_active 2") &&
				containsMetricLine(b, "goshop_ws_connections_active 2")
		}, time.Second, 10*time.Millisecond)

		_ = c2.Close()
		require.Eventually(t, func() bool {
			b := scrapeMetrics(t, baseURL)
			return containsMetricLine(b, "goshop_baskets_active 1") &&
				containsMetricLine(b, "goshop_ws_connections_active 1")
		}, time.Second, 10*time.Millisecond)

		_ = c3.Close()
		require.Eventually(t, func() bool {
			b := scrapeMetrics(t, baseURL)
			return containsMetricLine(b, "goshop_baskets_active 0") &&
				containsMetricLine(b, "goshop_ws_connections_active 0")
		}, time.Second, 10*time.Millisecond)
	})

	t.Run("Does not count rejected WebSocket upgrade requests", func(t *testing.T) {
		baseURL, wsURL := startFullTestServer(t)

		conn, resp, err := websocket.DefaultDialer.Dial(wsURL+"?id=not-a-uuid", nil)
		if conn != nil {
			_ = conn.Close()
		}
		require.Error(t, err)
		require.NotNil(t, resp)
		require.Equal(t, http.StatusBadRequest, resp.StatusCode)

		body := scrapeMetrics(t, baseURL)
		require.True(t, containsMetricLine(body, "goshop_baskets_active 0"))
		require.True(t, containsMetricLine(body, "goshop_ws_connections_active 0"))
	})
}
