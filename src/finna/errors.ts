export type Problem =
  /** No session, and no permanent login that Finna still takes */
  | "signed-out"
  /** The card number or PIN typed on the sign-in page was refused */
  | "wrong-login"
  /** The library refuses the PIN that Finna has saved for a card */
  | "card-refused"
  /** The library or Finna gave an error, in its own words, instead of what was asked for; nothing was sent */
  | "refused"
  /** What was asked for can't be done here; nothing was sent */
  | "not-possible"
  /** The site refuses, limits or asks for a captcha: we stop, and never look for a way around it */
  | "stopped"
  /** Finna itself refuses a title's page: we stop asking for those, and the account's own pages go on */
  | "title-refused"
  /** The page after a change says that the visit has only just begun: nothing more is asked in this one */
  | "too-soon"
  /** No answer, or a server error */
  | "offline"
  /** A page isn't as we know it */
  | "unexpected";

export class FinnaError extends Error {
  constructor(
    readonly problem: Problem,
    message: string,
  ) {
    super(message);
    this.name = "FinnaError";
  }
}

/** A change was sent and its result wasn't seen: it may have happened, so it must not be sent again. */
export class UnknownOutcomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnknownOutcomeError";
  }
}
