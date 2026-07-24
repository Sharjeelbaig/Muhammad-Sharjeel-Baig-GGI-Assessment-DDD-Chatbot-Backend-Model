export type Role = 'user' | 'admin';
export interface Actor {
  readonly id: string; // internal user id
  readonly role: Role;
}
