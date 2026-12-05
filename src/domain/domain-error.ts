export type DomainErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "NOT_A_SLOT"
  | "PARTY_SIZE"
  | "IN_THE_PAST"
  | "TOO_FAR_AHEAD"
  | "DUPLICATE_BOOKING"
  | "SLOT_FULL"
  | "ALREADY_CANCELLED"
  | "EVENT_PASSED"
  | "EVENT_FULL"
  | "NOT_ATTENDING"
  | "GUEST_LIMIT"
  | "DUPLICATE_GUEST";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: DomainErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}
