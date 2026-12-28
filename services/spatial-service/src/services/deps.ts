import type { Config } from "../config/env.js";
import type { ObjectStore } from "../repositories/objectStore.js";
import type { Store } from "../repositories/store.js";
import type { EventBus } from "./events.js";

export interface Deps {
  cfg: Config;
  store: Store;
  objects: ObjectStore;
  events: EventBus;
}
