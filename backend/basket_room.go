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

func (b *BasketRoom) ClientCount() int {
	b.mu.Lock()
	defer b.mu.Unlock()

	return len(b.clients)
}

func (b *BasketRoom) enqueueOrDropLocked(client *Client, payload []byte, toClose *[]*websocket.Conn) {
	select {
	case client.send <- payload:
		client.receivedBroadcast = true
	default:
		delete(b.clients, client)
		client.closeSend()
		if client.conn != nil {
			*toClose = append(*toClose, client.conn)
		}
	}
}

func (b *BasketRoom) marshalMessage(msg S2CMessage) []byte {
	payload, err := json.Marshal(msg)
	if err != nil {
		log.Printf("Marshal %s failed for basket %s: %v", msg.Type, b.basketKey, err)
		return nil
	}
	return payload
}

func (b *BasketRoom) deliver(sender *Client, senderPayload, othersPayload []byte) {
	if senderPayload == nil && othersPayload == nil {
		return
	}

	var toClose []*websocket.Conn

	b.mu.Lock()
	for client := range b.clients {
		payload := othersPayload
		if client == sender {
			payload = senderPayload
		}
		if payload != nil {
			b.enqueueOrDropLocked(client, payload, &toClose)
		}
	}
	b.mu.Unlock()

	for _, conn := range toClose {
		_ = conn.Close()
	}
}

func (b *BasketRoom) Broadcast(msg S2CMessage) {
	b.deliver(nil, nil, b.marshalMessage(msg))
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

// Sync applies a batch of client operations in order and sends one authoritative list update.
func (b *BasketRoom) Sync(sender *Client, ops []SyncOp) {
	if len(ops) == 0 {
		return
	}

	mutated := false
	ackedOpIds := make([]string, 0, len(ops))
	idAliases := make(map[string]string)

	for _, op := range ops {
		if b.applySyncOp(op, idAliases) {
			mutated = true
		}
		// Acknowledge every valid opId even when a stale/conflicting op fails so the client queue never stalls.
		if op.OpId != "" {
			ackedOpIds = append(ackedOpIds, op.OpId)
		}
	}

	if !mutated && len(ackedOpIds) == 0 {
		return
	}

	basketItems, err := b.store.GetItemsForBasket(b.basketKey)
	if err != nil {
		log.Printf("GetItemsForBasket failed for basket %s: %v", b.basketKey, err)
		return
	}

	var senderPayload, othersPayload []byte
	if sender != nil {
		senderPayload = b.marshalMessage(S2CMessage{
			Type:       S2CSyncResult,
			Items:      basketItems,
			AckedOpIds: ackedOpIds,
		})
	}
	if mutated {
		othersPayload = b.marshalMessage(S2CMessage{
			Type:  S2CFullList,
			Items: basketItems,
		})
	}
	b.deliver(sender, senderPayload, othersPayload)
}

func (b *BasketRoom) applySyncOp(op SyncOp, idAliases map[string]string) bool {
	targetID := op.Id
	if canonical, ok := idAliases[targetID]; ok {
		targetID = canonical
	}

	switch op.Type {
	case C2SAddItem:
		returnedID, err := b.store.AddItemToBasket(b.basketKey, op.Id, normalizeItemName(op.ItemName))
		if err != nil {
			log.Printf("Sync AddItem failed for basket %s (op %s, item %s): %v", b.basketKey, op.OpId, op.Id, err)
			return false
		}
		if returnedID != "" && returnedID != op.Id {
			idAliases[op.Id] = returnedID
		}
		return true
	case C2SSetItemCompletion:
		if err := b.store.SetItemCompletion(b.basketKey, targetID, op.Completed); err != nil {
			log.Printf("Sync SetItemCompletion failed for basket %s (op %s, item %s): %v", b.basketKey, op.OpId, targetID, err)
			return false
		}
		return true
	case C2SDeleteItem:
		if err := b.store.DeleteItem(b.basketKey, targetID); err != nil {
			log.Printf("Sync DeleteItem failed for basket %s (op %s, item %s): %v", b.basketKey, op.OpId, targetID, err)
			return false
		}
		return true
	case C2SRestoreItem:
		if err := b.store.RestoreItem(b.basketKey, targetID); err != nil {
			log.Printf("Sync RestoreItem failed for basket %s (op %s, item %s): %v", b.basketKey, op.OpId, targetID, err)
			return false
		}
		return true
	default:
		log.Printf("Sync unknown op type %q for basket %s (op %s)", op.Type, b.basketKey, op.OpId)
		return false
	}
}
