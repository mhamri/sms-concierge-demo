import type { DatabaseSync } from "node:sqlite";
import { type Row, numberField, textField } from "../db/rows.ts";

export interface Member {
  id: number;
  name: string;
  phone: string;
}

export class MemberDirectory {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  findByPhone(phone: string): Member | undefined {
    const row = this.#db.prepare("SELECT id, name, phone FROM members WHERE phone = ?").get(phone);
    return row ? toMember(row) : undefined;
  }

  list(): Member[] {
    return this.#db.prepare("SELECT id, name, phone FROM members ORDER BY id").all().map(toMember);
  }
}

function toMember(row: Row): Member {
  return { id: numberField(row, "id"), name: textField(row, "name"), phone: textField(row, "phone") };
}
