import { signal } from 'finewire';
import { createStore, type State } from './sync';

const data = signal<State>({ groups: [], outbox: [] }, { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
export const online = signal(true);
export const syncError = signal('');

export const store = createStore(localStorage, (state, isOnline, error) => {
  data.set(state);
  online.set(isOnline);
  syncError.set(error);
});

export const groups = () => data().groups;
export const pending = () => data().outbox.length;

export function startSync() {
  data.set(store.read());
  addEventListener('online', () => void store.sync());
  addEventListener('storage', () => data.set(store.read())); // another tab changed it
  // each sync reads every group from storage, so hidden tabs don't poll
  const syncIfVisible = () => void (document.hidden || store.sync());
  addEventListener('visibilitychange', syncIfVisible);
  setInterval(syncIfVisible, 30000);
  void store.sync();
}
