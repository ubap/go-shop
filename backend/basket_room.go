package main

import (
	"go-shop/backend/db"
	"log"
	"sync"

	"github.com/gorilla/websocket"
)

type BasketRoom struct {
	basketKey string

	clients map[*websocket.Conn]bool
	store   db.Store

	mu sync.Mutex
}

func (b *BasketRoom) LogInUser(conn *websocket.Conn) {
	b.mu.Lock()
	defer b.mu.Unlock()

	basketItems, err := b.store.GetItemsForBasket(b.basketKey)
	if err != nil {
		return
	}

	// register client
	b.clients[conn] = true

	// send initial data
	conn.WriteJSON(S2CMessage{Type: S2CFullList, Items: basketItems})
}

func (b *BasketRoom) Remove(conn *websocket.Conn) int {
	b.mu.Lock()
	defer b.mu.Unlock()

	delete(b.clients, conn)
	return len(b.clients)
}

func (b *BasketRoom) Broadcast(msg S2CMessage) {
	b.mu.Lock()
	defer b.mu.Unlock()

	for client := range b.clients {
		err := client.WriteJSON(msg)

		if err != nil {
			delete(b.clients, client)
		}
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
