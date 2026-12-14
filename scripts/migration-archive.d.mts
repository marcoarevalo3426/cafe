export function sha256(data: Buffer | string): string;
export function seal(data: Buffer, password: string): Buffer;
export function unseal(data: Buffer, password: string): Buffer;
export function safeRelative(path: string): string;
export function verifyManifest(root: string): Promise<any>;
