// A small in-memory database. Rows are plain objects with an `id`. Callers always get copies.
import { notFound } from "./errors.js";

export class Table {
	constructor(name) {
		this.name = name;
		this.rows = new Map();
		this.next = 1;
	}
	insert(row) {
		const id = row.id ?? `${this.name}_${this.next++}`;
		const saved = { ...structuredClone(row), id };
		this.rows.set(id, saved);
		return structuredClone(saved);
	}
	get(id) {
		const row = this.rows.get(id);
		if (!row) throw notFound(this.name, id);
		return structuredClone(row);
	}
	has(id) {
		return this.rows.has(id);
	}
	update(id, changes) {
		const row = this.rows.get(id);
		if (!row) throw notFound(this.name, id);
		Object.assign(row, structuredClone(changes));
		return structuredClone(row);
	}
	remove(id) {
		return this.rows.delete(id);
	}
	find(test) {
		return [...this.rows.values()].filter(test).map((row) => structuredClone(row));
	}
}

export class Store {
	constructor() {
		this.tables = new Map();
		this.depth = 0;
	}
	table(name) {
		if (!this.tables.has(name)) this.tables.set(name, new Table(name));
		return this.tables.get(name);
	}
	/** Runs `work`. If it throws, every table is put back as it was, and the error goes on. A nested transaction joins the outer one. */
	transaction(work) {
		if (this.depth) return work();
		const before = [...this.tables].map(([name, table]) => [name, new Map([...table.rows].map(([id, row]) => [id, structuredClone(row)])), table.next]);
		this.depth++;
		try {
			return work();
		} catch (error) {
			for (const name of [...this.tables.keys()]) if (!before.some(([n]) => n === name)) this.tables.get(name).rows.clear();
			for (const [name, rows, next] of before) Object.assign(this.tables.get(name), { rows, next });
			throw error;
		} finally {
			this.depth--;
		}
	}
}
