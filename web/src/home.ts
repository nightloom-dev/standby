// Mom's home on this device (INV-8): one IndexedDB record that no port sends anywhere.
import { type Home, PortError, type Ports } from "./ports.ts";

const STORE = "home";
const KEY = "home";

function run<T>(mode: IDBTransactionMode, request: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const fail = (cause: DOMException | null) => reject(new PortError("FAILED", cause?.message ?? "The home store failed"));
    const open = indexedDB.open("standby", 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction(STORE, mode);
      const done = request(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        open.result.close();
        resolve(done.result);
      };
      transaction.onabort = () => {
        open.result.close();
        fail(transaction.error);
      };
    };
  });
}

export const homeStore: Ports["home"] = {
  load: async () => ((await run("readonly", (store) => store.get(KEY))) as Home | undefined) ?? null,
  save: async (home) => {
    await run("readwrite", (store) => store.put(home, KEY));
  },
};
