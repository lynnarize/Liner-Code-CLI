// Signed tokens for the people who work in the shop. Each role may do what the roles before it may.
import { createHmac, timingSafeEqual } from "node:crypto";
import { ShopError } from "./errors.js";

export const ROLES = ["viewer", "clerk", "manager", "owner"];
const denied = (message) => new ShopError("denied", message, 401);

export class Auth {
	constructor({ secret, now }) {
		this.secret = secret;
		this.now = now;
	}
	#sign(text) {
		return createHmac("sha256", this.secret).update(text).digest("base64url");
	}
	issue({ user, role, minutes = 60 }) {
		if (!ROLES.includes(role)) throw denied(`There is no role ${role}`);
		const body = Buffer.from(JSON.stringify({ user, role, until: this.now() + minutes * 60000 })).toString("base64url");
		return `${body}.${this.#sign(body)}`;
	}
	/** Returns { user, role, until }, or throws when the token was changed or has ended. */
	check(token) {
		const [body = "", signature = ""] = String(token ?? "").split(".");
		const mine = Buffer.from(this.#sign(body)), theirs = Buffer.from(signature);
		if (mine.length !== theirs.length || !timingSafeEqual(mine, theirs)) throw denied("This token is not valid");
		const claims = JSON.parse(Buffer.from(body, "base64url").toString());
		if (this.now() >= claims.until) throw denied("This token has ended");
		return claims;
	}
	/** Throws unless the token's role is `role` or a higher one. */
	require(token, role) {
		const claims = this.check(token);
		if (ROLES.indexOf(claims.role) < ROLES.indexOf(role)) throw new ShopError("forbidden", `This needs the role ${role}`, 403);
		return claims;
	}
}
