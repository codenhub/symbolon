/** Why a store write was refused. Each is a rule the store enforces in the same transaction as the write. */
export type StoreErrorCode =
  | "already_enrolled"
  | "client_id_taken"
  | "email_taken"
  | "key_state_taken"
  | "last_owner"
  | "name_taken"
  | "not_found";

/** Every {@link StoreErrorCode}, for adapters that recognize them in a database error. */
export const STORE_ERROR_CODES: readonly StoreErrorCode[] = [
  "already_enrolled",
  "client_id_taken",
  "email_taken",
  "key_state_taken",
  "last_owner",
  "name_taken",
  "not_found",
];

/** A write the store refused because it would break a rule, rather than because the database failed. Nothing was written. */
export class StoreError extends Error {
  /** Which rule. */
  readonly code: StoreErrorCode;

  /**
   * @param code - Which rule the write would break.
   */
  constructor(code: StoreErrorCode) {
    super(`The store refused the write: ${code}.`);
    this.name = "StoreError";
    this.code = code;
  }
}
