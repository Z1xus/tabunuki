export const pageLimit = 20000;

export const text = (value) => ({ content: [{ type: "text", text: value }] });

export const cut = (value, limit) => (value.length > limit ? `${value.slice(0, limit)}\n… ${value.length - limit} more characters. Use find, or a higher limit.` : value);
