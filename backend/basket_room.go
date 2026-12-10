package main

import (
	"encoding/json"
	"go-shop/backend/db"
	"log"
	"sync"

	"github.com/gorilla/websocket"
)

type BasketRoom struct {
	basketKey string

	clients map[*Client]bool
	store   db.Store

	mu sync.Mutex
}

func (b *BasketRoom) AddClient(client *Client) {
	b.mu.Lock()
	defer b.mu.Unlock()

	b.clients[client] = true
}

func (b *BasketRoom) SendInitial(client *Client, payload []byte) {
	var toClose *websocket.Conn

	b.mu.Lock()
	if b.clients[client] && !client.receivedBroadcast {
		select {
		case client.send <- payload:
		default:
			delete(b.clients, client)
			client.closeSend()
			toClose = client.conn
		}
	}
	b.mu.Unlock()

	if toClose != nil {
		_ = toClose.Close()
	}
}

func (b *BasketRoom) Remove(client *Client) int {
	b.mu.Lock()
	defer b.mu.Unlock()

	delete(b.clients, client)
	client.closeSend()
	return len(b.clients)
}

func (b *BasketRoom) Broadcast(msg S2CMessage) {
	payload, err := json.Marshal(msg)
	if err != nil {
		log.Printf("Marshal S2CMessage failed for basket %s: %v", b.basketKey, err)
		return
	}

	var toClose []*websocket.Conn

	b.mu.Lock()
	for client := range b.clients {
		select {
		case client.send <- payload:
			client.receivedBroadcast = true
		default:
			delete(b.clients, client)
			client.closeSend()
			if client.conn != nil {
				toClose = append(toClose, client.conn)
			}
		}
	}
	b.mu.Unlock()

	for _, conn := range toClose {
		_ = conn.Close()
	}
}

func (b *BasketRoom) UpdateClients() {
	basketItems, err := b.store.GetItemsForBasket(b.basketKey)
	if err != nil {
		log.Printf("GetItemsForBasket failed for basket %s: %v", b.basketKey, err)
		return
	}

	b.Broadcast(S2CMessage{Type: S2CFullList, Items: basketItems})
}

func (b *BasketRoom) AddItem(itemID string, itemName string) {
	if _, err := b.store.AddItemToBasket(b.basketKey, itemID, itemName); err != nil {
		log.Printf("AddItem failed for basket %s (item %s): %v", b.basketKey, itemID, err)
		return
	}
	b.UpdateClients()
}

func (b *BasketRoom) DeleteItem(itemID string) {
	if err := b.store.DeleteItem(b.basketKey, itemID); err != nil {
		log.Printf("DeleteItem failed for basket %s (item %s): %v", b.basketKey, itemID, err)
		return
	}
	b.UpdateClients()
}

func (b *BasketRoom) RestoreItem(itemID string) {
	if err := b.store.RestoreItem(b.basketKey, itemID); err != nil {
		log.Printf("RestoreItem failed for basket %s (item %s): %v", b.basketKey, itemID, err)
		return
	}
	b.UpdateClients()
}

func (b *BasketRoom) SetItemCompletion(itemID string, completed bool) {
	if err := b.store.SetItemCompletion(b.basketKey, itemID, completed); err != nil {
		log.Printf("SetItemCompletion failed for basket %s (item %s): %v", b.basketKey, itemID, err)
		return
	}
	b.UpdateClients()
}
