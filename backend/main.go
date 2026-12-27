package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"go-shop/backend/db"
	"io/fs"
	"log"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true }, // Allow Svelte to connect
}

type SyncOp struct {
	OpId      string     `json:"opId"`
	Type      C2SCommand `json:"type"`
	ItemName  string     `json:"itemName,omitempty"`
	Id        string     `json:"id"`
	Completed bool       `json:"completed,omitempty"`
}

type C2SMessage struct {
	Type C2SCommand `json:"type"`

	ItemName string `json:"itemName"`

	Id        string `json:"id"`
	Completed bool   `json:"completed"`

	Ops []SyncOp `json:"ops,omitempty"`
}

type S2CMessage struct {
	Type       S2CCommand `json:"type"`
	Items      []db.Item  `json:"items"`
	AckedOpIds []string   `json:"ackedOpIds,omitempty"`
}

//go:embed "dist/*"
var frontendAssets embed.FS

var rooms = make(map[string]*BasketRoom)
var roomsMu sync.Mutex

var store db.Store

func main() {
	portPtr := flag.Int("p", 9090, "port")
	flag.Parse()

	sqliteStore, err := db.NewSqliteStore("db.sqlite")
	if err != nil {
		log.Fatal(err)
		return
	}
	store = sqliteStore

	http.Handle("/", SPAHandler())
	http.HandleFunc("/ws", handleWebSocket)

	fmt.Println("Running backend on port:", *portPtr)
	server := &http.Server{
		Addr:              fmt.Sprintf(":%d", *portPtr),
		ReadHeaderTimeout: 10 * time.Second,
	}
	err = server.ListenAndServe()
	if err != nil {
		fmt.Println("Error", err)
	}
	fmt.Println("Closing")
}

func SPAHandler() http.HandlerFunc {
	distFS, err := fs.Sub(frontendAssets, "dist")
	if err != nil {
		log.Fatal(err)
	}
	return newSPAHandler(distFS)
}

func newSPAHandler(distFS fs.FS) http.HandlerFunc {
	fileServer := http.FileServer(http.FS(distFS))

	return func(w http.ResponseWriter, r *http.Request) {
		originalPath := r.URL.Path
		cleanPath := strings.TrimPrefix(originalPath, "/")
		isFile := false
		if cleanPath != "" {
			if info, err := fs.Stat(distFS, cleanPath); err == nil && !info.IsDir() {
				isFile = true
			}
		}
		if isFile && originalPath != "/" && originalPath != "/index.html" {
			switch {
			case originalPath == "/service-worker.js":
				w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
				w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
			case originalPath == "/manifest.webmanifest":
				w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
				w.Header().Set("Cache-Control", "no-cache")
			case strings.HasPrefix(originalPath, "/_app/immutable/"):
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			fileServer.ServeHTTP(w, r)
			return
		}
		indexBytes, err := fs.ReadFile(distFS, "index.html")
		if err != nil {
			http.Error(w, "", http.StatusInternalServerError)
			return
		}
		var initialData []db.Item = nil
		if strings.HasPrefix(originalPath, "/basket/") {
			basketKey := strings.TrimPrefix(originalPath, "/basket/")
			initialData, err = store.GetItemsForBasket(basketKey)
		}
		jsonData, err := json.Marshal(initialData)
		if err != nil {
			jsonData = []byte("null")
		}
		placeholder := []byte(`null /* INJECT_INITIAL_DATA */`)
		finalHTML := bytes.Replace(indexBytes, placeholder, jsonData, 1)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		if _, err := w.Write(finalHTML); err != nil {
			log.Printf("Failed to write index HTML: %v", err)
		}
	}
}

func joinRoom(basketID string, client *Client) *BasketRoom {
	roomsMu.Lock()
	room, exists := rooms[basketID]
	if !exists {
		room = &BasketRoom{
			basketKey: basketID,
			clients:   make(map[*Client]bool),
			store:     store,
		}
		rooms[basketID] = room
		fmt.Printf("Created new basket: %s\n", basketID)
	}
	room.AddClient(client)
	roomsMu.Unlock()

	basketItems, err := room.store.GetItemsForBasket(room.basketKey)
	if err != nil {
		slog.Error("GetItemsForBasket failed", "basket", basketID, "err", err)
		return room
	}

	payload, err := json.Marshal(S2CMessage{Type: S2CFullList, Items: basketItems})
	if err != nil {
		slog.Error("Marshal initial list failed", "basket", basketID, "err", err)
		return room
	}

	room.SendInitial(client, payload)
	return room
}

func leaveRoom(basketID string, client *Client) {
	roomsMu.Lock()
	defer roomsMu.Unlock()

	room, exists := rooms[basketID]
	if !exists {
		return
	}
	if room.Remove(client) == 0 {
		delete(rooms, basketID)
		fmt.Printf("Removed empty basket: %s\n", basketID)
	}
}

func normalizeItemName(name string) string {
	trimmed := strings.TrimSpace(name)
	runes := []rune(trimmed)
	if len(runes) > 55 {
		return string(runes[:55])
	}
	return trimmed
}

func handleWebSocket(w http.ResponseWriter, r *http.Request) {
	basketID := r.URL.Query().Get("id")
	if !db.IsValidBasketKey(basketID) {
		http.Error(w, "invalid basket id", http.StatusBadRequest)
		return
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		fmt.Printf("Upgrade error: %v\n", err)
		return
	}
	client := newClient(conn)
	conn.SetReadLimit(wsMaxMessageSize)
	_ = conn.SetReadDeadline(time.Now().Add(client.pongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(client.pongWait))
	})

	defer func(conn *websocket.Conn) {
		fmt.Printf("Closing connection: %v\n", conn.RemoteAddr())
		_ = conn.Close()
	}(conn)

	go client.writePump()

	room := joinRoom(basketID, client)
	defer leaveRoom(basketID, client)

	// Listen for updates...
	for {
		var msg C2SMessage
		if err := conn.ReadJSON(&msg); err != nil {
			fmt.Printf("Error reading from client: %s\n", err)
			break
		}

		msg.ItemName = normalizeItemName(msg.ItemName)

		switch msg.Type {
		case C2SAddItem:
			room.AddItem(msg.Id, msg.ItemName)
		case C2SDeleteItem:
			room.DeleteItem(msg.Id)
		case C2SRestoreItem:
			room.RestoreItem(msg.Id)
		case C2SSetItemCompletion:
			room.SetItemCompletion(msg.Id, msg.Completed)
		case C2SSync:
			room.Sync(client, msg.Ops)
		}

		fmt.Printf("Received message for basket %s: %+v\n", basketID, msg)
	}
}
