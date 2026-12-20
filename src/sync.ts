import type { Expense, Group, Member } from './money';

export type Op = { id: string; path: string } & ({ method: 'POST' | 'PUT'; body: Group | Expense | Member | Rename } | { method: 'DELETE' });
type Rename = Pick<Group, 'name'>;
export type State = { groups: Group[]; outbox: Op[] };

// works on plain http too, unlike crypto.randomUUID
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Applies one change to the groups. Applying it twice has no further effect. */
export function apply(groups: Group[], op: Op): Group[] {
  const [, groupId, kind, expenseId] = op.path.split('/');
  if (!groupId) {
    const group = (op as { body: Group }).body;
    return groups.some((g) => g.id === group.id) ? groups : [...groups, group];
  }
  if (op.method === 'DELETE' && !expenseId) return groups.filter((g) => g.id !== groupId);
  return groups.map((g) => {
    if (g.id !== groupId) return g;
    if (op.method === 'PUT' && !expenseId) return { ...g, name: (op.body as Rename).name };
    if (kind === 'members') {
      const member = (op as { body: Member }).body;
      return g.members.some((m) => m.id === member.id) ? g : { ...g, members: [...g.members, member] };
    }
    const change = (to: Partial<Expense>) => ({ ...g, expenses: g.expenses.map((e) => (e.id === expenseId ? { ...e, ...to } : e)) });
    if (op.method === 'DELETE') return change({ deleted: true });
    if (op.method === 'PUT') return change(op.body as Expense);
    const expense = op.body as Expense;
    return g.expenses.some((e) => e.id === expense.id) ? g : { ...g, expenses: [...g.expenses, expense] };
  });
}

/** Local-first store: changes are saved on this device at once and sent to the server when it answers. */
export function createStore(storage: Pick<Storage, 'getItem' | 'setItem'>, onChange: (state: State, online: boolean, error: string) => void) {
  // shortcut: everything in one localStorage entry (about 5 MB); move to IndexedDB if history grows that big.
  const read = (): State => JSON.parse(storage.getItem('splitwise') ?? '{"groups":[],"outbox":[]}');
  let online = true;
  let error = '';
  let running = false;

  const write = (state: State) => {
    storage.setItem('splitwise', JSON.stringify(state));
    onChange(state, online, error);
  };

  const call = (path: string, method = 'GET', body?: unknown) =>
    fetch(`/api/${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });

  async function sync() {
    if (running) return;
    running = true;
    try {
      for (let op; (op = read().outbox[0]); ) {
        const res = await call(op.path, op.method, op.method === 'DELETE' ? undefined : op.body);
        if (!res.ok) {
          // only a clear refusal drops a change; anything else is retried later
          if (![400, 404, 413].includes(res.status)) throw new Error('retry');
          error = `The server refused a change: ${(await res.json()).error}`;
        }
        const state = read();
        write({ ...state, outbox: state.outbox.filter((o) => o.id !== op.id) });
      }
      const res = await call('groups');
      if (!res.ok) throw new Error('retry');
      const server: Group[] = await res.json();
      const state = read();
      online = true;
      // anything changed while we were waiting is laid back on top
      write({ ...state, groups: state.outbox.reduce(apply, server) });
    } catch {
      online = false;
      onChange(read(), online, error);
    } finally {
      running = false;
    }
    if (online && read().outbox.length) await sync();
  }

  function change(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: Group | Expense | Member | Rename) {
    const state = read();
    const op = { id: newId(), path, method, body } as Op;
    write({ groups: apply(state.groups, op), outbox: [...state.outbox, op] });
    void sync();
  }

  return { read, sync, change };
}
