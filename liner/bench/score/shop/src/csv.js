// Reads and writes CSV, for product imports and report exports.

/** Returns an array of rows, each an array of texts. Follows RFC 4180. */
export function parse(text) {
	const rows = [];
	let row = [], field = "", quoted = false, started = false;
	const endField = () => { row.push(field); field = ""; };
	const endRow = () => { endField(); rows.push(row); row = []; started = false; };
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') field += c;
			else if (text[i + 1] === '"') { field += '"'; i++; }
			else quoted = false;
			continue;
		}
		if (c === '"' && field === "") { quoted = true; started = true; }
		else if (c === ",") { endField(); started = true; }
		else if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			if (started || field) endRow();
		} else { field += c; started = true; }
	}
	if (started || field) endRow();
	return rows;
}

/** The first row holds the names. */
export function parseObjects(text) {
	const [names = [], ...rows] = parse(text);
	return rows.map((row) => Object.fromEntries(names.map((name, i) => [name.trim(), row[i] ?? ""])));
}

const quote = (value) => (/[",\r\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value));
export const stringify = (rows) => rows.map((row) => row.map(quote).join(",")).join("\n") + "\n";
