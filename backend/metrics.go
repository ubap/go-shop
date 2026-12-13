package main

import (
	"net/http"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

var (
	wsConnectionsActiveDesc = prometheus.NewDesc(
		"goshop_ws_connections_active",
		"Current number of active WebSocket connections.",
		nil,
		nil,
	)
	basketsActiveDesc = prometheus.NewDesc(
		"goshop_baskets_active",
		"Current number of active baskets in memory.",
		nil,
		nil,
	)
)

func activeMetricsSnapshot() (baskets int, connections int) {
	roomsMu.Lock()
	activeRooms := make([]*BasketRoom, 0, len(rooms))
	for _, room := range rooms {
		activeRooms = append(activeRooms, room)
	}
	roomsMu.Unlock()

	for _, room := range activeRooms {
		connections += room.ClientCount()
	}
	return len(activeRooms), connections
}

type activeRoomsCollector struct{}

func (c activeRoomsCollector) Describe(ch chan<- *prometheus.Desc) {
	ch <- wsConnectionsActiveDesc
	ch <- basketsActiveDesc
}

func (c activeRoomsCollector) Collect(ch chan<- prometheus.Metric) {
	baskets, connections := activeMetricsSnapshot()
	ch <- prometheus.MustNewConstMetric(wsConnectionsActiveDesc, prometheus.GaugeValue, float64(connections))
	ch <- prometheus.MustNewConstMetric(basketsActiveDesc, prometheus.GaugeValue, float64(baskets))
}

func newMetricsHandler() http.Handler {
	reg := prometheus.NewRegistry()
	reg.MustRegister(
		activeRoomsCollector{},
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
	)
	return promhttp.HandlerFor(reg, promhttp.HandlerOpts{})
}
