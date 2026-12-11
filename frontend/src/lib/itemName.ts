export const MAX_ITEM_NAME_LENGTH = 55;

/** Trims whitespace and cuts the item name to 55 characters, just like the backend. */
export function normalizeItemName(name: string): string {
	const trimmed = name.trim();
	const runes = Array.from(trimmed);
	return runes.length > MAX_ITEM_NAME_LENGTH
		? runes.slice(0, MAX_ITEM_NAME_LENGTH).join('')
		: trimmed;
}
