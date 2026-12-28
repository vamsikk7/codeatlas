import { Injectable } from '@nestjs/common';

@Injectable()
export class AccountsService {
  private readonly rows = new Map<string, { id: string; email: string }>();

  findOne(id: string) {
    return this.rows.get(id);
  }

  create(email: string) {
    const id = String(this.rows.size + 1);
    this.rows.set(id, { id, email });
    return { id };
  }
}
