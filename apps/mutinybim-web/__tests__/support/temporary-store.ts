// SPDX-License-Identifier: Apache-2.0
import { ModelStore } from "../../src/models";

const stores: ModelStore[] = [];

/** A fresh process for a readback or fixture. Even read-only opens start the idle check. */
export function temporaryStore(dir: string): ModelStore {
  const store = new ModelStore(dir);
  stores.push(store);
  return store;
}

// Registered before each suite's directory cleanup. Stop every timer even if an assertion fails.
afterEach(async () => {
  await Promise.all(stores.splice(0).map((store) => store.flush()));
});
