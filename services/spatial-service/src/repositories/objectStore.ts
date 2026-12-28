import { Storage } from "@google-cloud/storage";

export interface ObjectStore {
  put(path: string, bytes: Buffer, contentType: string): Promise<void>;
  get(path: string): Promise<{ bytes: Buffer; contentType: string } | null>;
  delete(path: string): Promise<void>;
  ping(): Promise<void>;
}

export class MemoryObjectStore implements ObjectStore {
  private m = new Map<string, { bytes: Buffer; contentType: string }>();
  async put(path: string, bytes: Buffer, contentType: string) {
    this.m.set(path, { bytes: Buffer.from(bytes), contentType });
  }
  async get(path: string) {
    return this.m.get(path) ?? null;
  }
  async delete(path: string) {
    this.m.delete(path);
  }
  async ping() {}
}

export class GcsObjectStore implements ObjectStore {
  private storage: Storage;
  constructor(private bucketName: string, projectId?: string) {
    this.storage = new Storage({ projectId });
  }
  private file(path: string) {
    return this.storage.bucket(this.bucketName).file(path);
  }
  async put(path: string, bytes: Buffer, contentType: string) {
    await this.file(path).save(bytes, { contentType, resumable: false, metadata: { cacheControl: "private, max-age=0" } });
  }
  async get(path: string) {
    const f = this.file(path);
    const [exists] = await f.exists();
    if (!exists) return null;
    const [bytes] = await f.download();
    const [meta] = await f.getMetadata();
    return { bytes, contentType: String(meta.contentType || "application/octet-stream") };
  }
  async delete(path: string) {
    await this.file(path).delete({ ignoreNotFound: true });
  }
  async ping() {
    // Object-level read, so it works with roles/storage.objectAdmin (which has no bucket-metadata permission).
    await this.storage.bucket(this.bucketName).getFiles({ maxResults: 1, prefix: "hospitals/" });
  }
}
