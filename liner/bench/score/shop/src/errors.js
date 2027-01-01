// Every error the shop raises on purpose. `status` is what the HTTP layer answers with.
export class ShopError extends Error {
	constructor(code, message, status = 400) {
		super(message);
		this.name = "ShopError";
		this.code = code;
		this.status = status;
	}
}
export const notFound = (what, id) => new ShopError("not_found", `${what} ${id} was not found`, 404);
export const invalid = (message) => new ShopError("invalid", message, 400);
export const conflict = (message) => new ShopError("conflict", message, 409);
