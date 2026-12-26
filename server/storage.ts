export interface Storage {
  readScope?<T>(fn: () => T): T;
  getAsset?(hash: string): Promise<Buffer | undefined>;
  putAsset?(hash: string, bytes: Buffer): Promise<void>;
  initialize(): Promise<void>;
  list<T>(kind: string): Promise<T[]>;
  get<T>(kind: string, id: string): Promise<T | undefined>;
  put<T extends { id: string }>(kind: string, value: T): Promise<T>;
  delete(kind: string, id: string): Promise<void>;
  atomic<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export interface Otp {
  id: string;
  hash: string;
  salt: string;
  expires: number;
  attempts: number;
  created: number;
}
export interface Session {
  guest?: boolean;
  id: string;
  userId: string;
  expires: number;
  testEmailSignIn?: boolean;
}
