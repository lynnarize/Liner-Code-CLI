// Customers. `group` picks their price list.
import { conflict, invalid } from "./errors.js";

export class Customers {
	constructor({ store }) {
		this.rows = store.table("customer");
	}
	add({ name, email, group = "everyone" }) {
		const mail = (email ?? "").trim().toLowerCase();
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw invalid("That is not an email address");
		if (this.rows.find((c) => c.email === mail).length) throw conflict(`${mail} is already a customer`);
		return this.rows.insert({ name, email: mail, group });
	}
	get(id) {
		return this.rows.get(id);
	}
}
