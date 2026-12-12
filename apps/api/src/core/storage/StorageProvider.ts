export interface StoredFileEntry {
  storageKey: string;
  mtimeMs: number;
  sizeBytes: number;
}

export interface StorageProvider {
  putText(storageKey: string, content: string): Promise<{ sizeBytes: number }>;
  getText(storageKey: string): Promise<string>;
  getReadStream?(storageKey: string): Promise<NodeJS.ReadableStream>;
  exists(storageKey: string): Promise<boolean>;
  delete(storageKey: string): Promise<void>;
  listFiles?(prefix?: string): Promise<StoredFileEntry[]>;
  resolveLocalPath?(storageKey: string): string;
}
