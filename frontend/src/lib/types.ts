export interface Item {
	id: string;
	name: string;
	completed: boolean;
}

export type SyncOp =
	| { opId: string; type: 'addItem'; id: string; itemName: string }
	| { opId: string; type: 'setItemCompletion'; id: string; completed: boolean }
	| { opId: string; type: 'deleteItem'; id: string }
	| {
			opId: string;
			type: 'restoreItem';
			id: string;
			itemName?: string;
			completed?: boolean;
	  };
