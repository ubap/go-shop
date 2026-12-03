package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"
)

func Test_HandleWebSocket(t *testing.T) {
	t.Run("Plain HTTP request is rejected without panicking", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/ws?id=7d74de4b-dd45-4aa8-b6ba-11484bc92a93", nil)
		rec := httptest.NewRecorder()

		require.NotPanics(t, func() { handleWebSocket(rec, req) })
		require.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Missing basket id returns 400", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/ws", nil)
		rec := httptest.NewRecorder()

		require.NotPanics(t, func() { handleWebSocket(rec, req) })
		require.Equal(t, http.StatusBadRequest, rec.Code)
	})
}
