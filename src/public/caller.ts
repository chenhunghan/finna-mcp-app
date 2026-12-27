/** Who's counted for the limits. The only place that decides it: a verified assistant and its user could be told apart here one day. */
import { network } from "../worker/address.ts";

/**
 * The internet address, or of an IPv6 one its first 48 bits: many connections have
 * all addresses that begin with the same 56, and some with 48. It's only ever kept
 * in memory.
 */
export const callerOf = (request: Request): string => networkOf(request).split(":").slice(0, 3).join(":");

/** Whose answers these are, when a project keeps them only for whoever asked: the address, or the first 64 bits of an IPv6 one, which is one home's or office's network. It's only ever kept in memory too. */
export const networkOf = (request: Request): string => network(request.headers.get("CF-Connecting-IP") ?? "");
