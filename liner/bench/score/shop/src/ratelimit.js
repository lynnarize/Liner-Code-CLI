// Lets each caller make `limit` requests at once, and refills `perMinute` requests a minute, little by little.
export class RateLimit {
	constructor({ now, limit = 60, perMinute = 60 }) {
		Object.assign(this, { now, limit, perMinute });
		this.buckets = new Map();
	}
	/** Returns { ok, left, retryAfter }. `left` is a whole number; `retryAfter` is the seconds to wait, rounded up, and 0 when ok. */
	take(caller) {
		const at = this.now(), bucket = this.buckets.get(caller) ?? { tokens: this.limit, at };
		const tokens = Math.min(this.limit, bucket.tokens + ((at - bucket.at) / 60000) * this.perMinute);
		const ok = tokens >= 1;
		this.buckets.set(caller, { tokens: ok ? tokens - 1 : tokens, at });
		return { ok, left: Math.floor(ok ? tokens - 1 : tokens), retryAfter: ok ? 0 : Math.ceil(((1 - tokens) / this.perMinute) * 60) };
	}
}
