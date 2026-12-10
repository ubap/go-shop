package main

import (
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

var (
	wsWriteWait      = 10 * time.Second
	wsPongWait       = 60 * time.Second
	wsPingPeriod     = (wsPongWait * 9) / 10
	wsMaxMessageSize = int64(64 * 1024)
	wsSendBufferSize = 16
)

type Client struct {
	conn              *websocket.Conn
	send              chan []byte
	writeWait         time.Duration
	pongWait          time.Duration
	pingPeriod        time.Duration
	receivedBroadcast bool
	closeOnce         sync.Once
}

func newClient(conn *websocket.Conn) *Client {
	return &Client{
		conn:       conn,
		send:       make(chan []byte, wsSendBufferSize),
		writeWait:  wsWriteWait,
		pongWait:   wsPongWait,
		pingPeriod: wsPingPeriod,
	}
}

func (c *Client) closeSend() {
	c.closeOnce.Do(func() {
		close(c.send)
	})
}

func (c *Client) writePump() {
	ticker := time.NewTicker(c.pingPeriod)
	defer func() {
		ticker.Stop()
		if c.conn != nil {
			_ = c.conn.Close()
		}
	}()

	for {
		select {
		case msg, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(c.writeWait))
			if !ok {
				_ = c.conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(c.writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
