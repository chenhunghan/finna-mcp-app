import { beforeEach, describe, expect, it } from "vitest";
import { encryptionKey, type Env } from "../src/env.js";
import { LIMITS, Vault, type Login, type SignInTransaction, type VaultStorage } from "../src/vault.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CHANGE = { kind: "renew", loans: [{ id: "aaaaaaaa", title: "T", due: "2026-12-28", card: "Aino" }] } as const;
const login = (savedAt = 1): Login => ({ library: "helmet", language: "fi", cookies: { loginToken: "secret-cookie" }, permanent: true, savedAt });
const tx = (more: Partial<SignInTransaction> = {}): SignInTransaction => ({ kind: "signin", browser: "b", stage: "card", library: "helmet", ...more });

let kept: Map<string, unknown>;
let now: number;
let vault: Vault;
const storage: VaultStorage = {
  get: async <T>(k: string) => structuredClone(kept.get(k)) as T | undefined,
  put: async (k, v) => void kept.set(k, structuredClone(v)),
  delete: async (k) => kept.delete(k),
  list: async <T>({ prefix }: { prefix: string }) => new Map([...kept].filter(([k]) => k.startsWith(prefix))) as Map<string, T>,
};
const open = (pin = "1234") => new Vault(storage, { pin, encryptionKey: "ab".repeat(32) }, () => now);
beforeEach(() => {
  kept = new Map();
  now = 1_000_000_000_000;
  vault = open();
});

describe("this server's PIN", () => {
  it("may be 4 characters, and has to be", async () => {
    expect(await vault.checkPin("1234")).toEqual({ ok: true });
    expect(await open("123").checkPin("123")).toEqual({ ok: false, reason: "unset" });
  });

  it("locks out the one who guesses, not the owner", async () => {
    for (let i = 0; i < 4; i++) expect(await vault.checkPin("0000", "thief")).toEqual({ ok: false, reason: "wrong" });
    expect(await vault.checkPin("0000", "thief")).toMatchObject({ reason: "locked" });
    expect(await vault.checkPin("1234", "thief")).toMatchObject({ reason: "locked" });
    expect(await vault.checkPin("1234", "owner")).toEqual({ ok: true });
    now += 15 * MINUTE;
    expect(await vault.checkPin("1234", "thief")).toEqual({ ok: true });
  });

  it("is refused to everyone after 50 wrong ones a day, until it's changed", async () => {
    await vault.checkPin("1234");
    for (let i = 0; i < LIMITS.maxFailuresPerDay; i++) await vault.checkPin("0000", `address ${i}`);
    expect(await vault.checkPin("1234", "owner")).toMatchObject({ reason: "locked-for-all" });
    const epoch = await vault.settingsEpoch();
    expect(await open("9999").checkPin("9999", "owner")).toEqual({ ok: true });
    expect(await vault.settingsEpoch()).toBe(epoch + 1);
  });

  it("counts guesses that are sent together", async () => {
    const answers = await Promise.all(Array.from({ length: 10 }, () => vault.checkPin("0000", "thief")));
    expect(answers.filter((a) => !a.ok && a.reason === "wrong")).toHaveLength(4);
  });
});

describe("the encryption key", () => {
  it("is asked for again after it couldn't be loaded, also by those who asked together", async () => {
    let loads = 0;
    const load = async () => {
      if (++loads === 1) throw new Error("no answer");
      return "ab".repeat(32);
    };
    vault = new Vault(storage, { pin: "1234", encryptionKey: load }, () => now);
    const both = await Promise.allSettled([vault.checkPin("1234"), vault.putSignIn("t", tx())]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await vault.checkPin("1234")).toEqual({ ok: true });
    await vault.putSignIn("t", tx());
    expect(await vault.getSignIn("t")).toEqual(tx());
    // Once it's there, it's kept
    expect(loads).toBe(2);
  });

  it("reaches the next request when the one that asked first is gone before it came", async () => {
    let loads = 0;
    // Cloudflare never settles what a request waited for once it has ended
    const keyring = { generatedKey: () => (++loads === 1 ? new Promise<string>(() => {}) : Promise.resolve("ab".repeat(32))) };
    const vaults = { jurisdiction: () => vaults, idFromName: (name: string) => name, get: () => keyring };
    const env = { VAULT: vaults } as unknown as Env;
    void encryptionKey(env);
    expect(await encryptionKey(env)).toBe("ab".repeat(32));
    // Once it's there, it's kept
    await encryptionKey(env);
    expect(loads).toBe(2);
  });
});

describe("sign-ins at the library", () => {
  it("are at most 5 an hour and 10 a day, counted before they're made", async () => {
    const turns = await Promise.all(Array.from({ length: 7 }, () => vault.reserveLogin()));
    expect(turns.filter((t) => t.ok)).toHaveLength(5);
    now += HOUR;
    for (let i = 0; i < 5; i++) expect(await vault.reserveLogin()).toEqual({ ok: true });
    now += HOUR;
    expect(await vault.reserveLogin()).toEqual({ ok: false, retryAfterMs: 22 * HOUR });
    now += 22 * HOUR;
    expect(await vault.reserveLogin()).toEqual({ ok: true });
  });

  it("are at most 5 in any hour and 10 in any day, however they're spread", async () => {
    const from = now;
    const made: number[] = [];
    // One early and the rest late: when the first hour or day is over, there isn't room for a whole new one
    const minutes = [0, ...Array.from({ length: 5 }, () => 59), ...Array.from({ length: 5 }, () => 60), 118, 119, 120, 180, 1439, 1440, 1441, 1500, 1501];
    for (const minute of minutes) {
      now = from + minute * MINUTE;
      const turn = await vault.reserveLogin();
      if (turn.ok) made.push(minute);
      else {
        // It says when there's room again
        now += turn.retryAfterMs - 1;
        expect(await vault.reserveLogin()).toEqual({ ok: false, retryAfterMs: 1 });
      }
    }
    const most = (window: number) => Math.max(...made.map((t) => made.filter((x) => x >= t && x < t + window).length));
    expect([most(60), most(24 * 60)]).toEqual([5, 10]);
  });

  it("that version 0.2.0 counted still count, as late as they can have been", async () => {
    const old = (count: number, began: number) => {
      kept.set("rate:login-hour", { count, exp: began + HOUR });
      kept.set("rate:login-day", { count, exp: began + 24 * HOUR });
    };
    // 4 of these 5 were a minute ago, for all we know
    old(5, now - 59 * MINUTE);
    expect(await vault.reserveLogin()).toEqual({ ok: false, retryAfterMs: MINUTE });
    now += MINUTE;
    // Another limit's turn tidies up, and must leave them
    await vault.rateLimit("links", 30, HOUR);
    expect(await vault.reserveLogin()).toEqual({ ok: true });
    expect(await vault.reserveLogin()).toEqual({ ok: false, retryAfterMs: HOUR });
    // Also when the first one after the update comes later
    vault = open();
    old(5, now - 100 * MINUTE);
    await vault.rateLimit("links", 30, HOUR);
    expect((await Promise.all([1, 2].map(() => vault.reserveLogin()))).map((r) => r.ok)).toEqual([true, false]);
    // And they end
    now += HOUR;
    for (let i = 0; i < 4; i++) expect(await vault.reserveLogin()).toEqual({ ok: true });
  });

  it("begin once for each form that was shown", async () => {
    await vault.putSignIn("t", tx());
    expect(await Promise.all([vault.beginTry("t", 0, "helmet"), vault.beginTry("t", 0, "helmet")])).toEqual(["helmet", null]);
    expect(await vault.beginTry("t", 1, "helmet")).toBe("helmet");
    await vault.putSignIn("t", tx({ stage: "library", library: undefined }));
    expect(await vault.beginTry("t", 0, "helmet")).toBeNull();
  });

  it("are kept sealed, and once", async () => {
    await vault.putSignIn("t", tx());
    expect(await Promise.all([vault.saveLoginFor("t", login()), vault.saveLoginFor("t", login())])).toEqual([true, false]);
    expect(JSON.stringify([...kept])).not.toContain("secret-cookie");
    expect(await vault.login()).toEqual(login());
    expect(await vault.loginInfo()).toEqual({ library: "helmet", language: "fi", permanent: true, savedAt: 1, ended: false });
  });

  it("aren't kept when they were deleted meanwhile, or their link was used by another", async () => {
    await vault.putSignIn("t", tx());
    await vault.forgetLogin();
    expect(await vault.saveLoginFor("t", login())).toBe(false);
    const { nonce } = (await vault.issueLinkNonce())!;
    await vault.putSignIn("a", tx({ linkNonce: nonce }));
    await vault.putSignIn("b", tx({ linkNonce: nonce }));
    expect(await vault.saveLoginFor("a", login())).toBe(true);
    expect(await vault.saveLoginFor("b", login(2))).toBe(false);
    expect(await vault.peekLinkNonce(nonce)).toBe(false);
  });

  it("from a link need this server's PIN once somebody is signed in", async () => {
    const link = async (more: Partial<SignInTransaction> = {}) => {
      await vault.putSignIn("t", tx({ linkNonce: (await vault.issueLinkNonce())!.nonce, ...more }));
      return "t";
    };
    expect(await vault.saveLoginFor(await link(), login(1))).toBe(true);
    expect(await vault.saveLoginFor(await link(), login(2))).toBe(false);
    expect((await vault.loginInfo())!.savedAt).toBe(1);
    expect(await vault.saveLoginFor(await link({ pinGiven: true }), login(3))).toBe(true);
    // From Settings: that's behind the PIN itself
    await vault.putSignIn("s", tx());
    expect(await vault.saveLoginFor("s", login(4))).toBe(true);
    // One that can't be opened any more counts as none, as on the link's first page
    kept.set("login", "sealed.otherwise");
    expect(await vault.saveLoginFor(await link(), login(5))).toBe(true);
  });

  it("take new cookies only for the sign-in they belong to", async () => {
    await vault.putSignIn("t", tx());
    await vault.saveLoginFor("t", login(1));
    await vault.keepCookies(2, { a: "other" });
    expect((await vault.login())!.cookies).toEqual(login().cookies);
    await vault.keepCookies(1, {});
    expect(await vault.loginInfo()).toMatchObject({ ended: true });
    await vault.forgetLogin();
    await vault.keepCookies(1, { a: "back" });
    expect(await vault.login()).toBeNull();
  });
});

describe("a change that waits for the person's yes", () => {
  it("is given out once, also to two who ask together", async () => {
    const code = await vault.keepChange(structuredClone(CHANGE) as never);
    expect(code).toMatch(/^[a-z0-9]{6,12}$/);
    const both = await Promise.all([vault.takeChange(code), vault.takeChange(code)]);
    expect(both).toEqual([CHANGE, null]);
  });

  it("is forgotten after 15 minutes, and with the sign-in", async () => {
    const [one, two] = [await vault.keepChange(CHANGE as never), await vault.keepChange(CHANGE as never)];
    await vault.forgetLogin();
    expect(await vault.takeChange(one)).toBeNull();
    const three = await vault.keepChange(CHANGE as never);
    now += 15 * MINUTE;
    expect(await vault.takeChange(three)).toBeNull();
    expect(await vault.takeChange(two)).toBeNull();
  });
});

describe("a refusal by the library's site", () => {
  it("stops everything for an hour", async () => {
    await vault.stop("helmet.finna.fi refused");
    now += HOUR - 1;
    expect(await vault.stopped()).toEqual({ why: "helmet.finna.fi refused", retryAfterMs: 1 });
    now += 1;
    expect(await vault.stopped()).toBeNull();
  });

  it("of a title stops only titles", async () => {
    await vault.stop("no titles", "titles");
    expect(await vault.stopped()).toBeNull();
    now += HOUR - 1;
    expect(await vault.stopped("titles")).toEqual({ why: "no titles", retryAfterMs: 1 });
    now += 1;
    expect(await vault.stopped("titles")).toBeNull();
  });

  it("of one card holds for a day, or until the next sign-in", async () => {
    await vault.refuseCard("502");
    expect(await vault.refusedCards()).toEqual(new Set(["502"]));
    await vault.putSignIn("t", tx());
    await vault.saveLoginFor("t", login());
    expect(await vault.refusedCards()).toEqual(new Set());
    await vault.refuseCard("502");
    now += 24 * HOUR;
    expect(await vault.refusedCards()).toEqual(new Set());
  });
});
