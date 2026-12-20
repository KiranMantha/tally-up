import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { api } from '../api/index.ts';
import { fileStore } from '../file-store.ts';
import { balances, format, parseAmount, settle } from '../src/money.ts';
import { apply, createStore } from '../src/sync.ts';

test('uneven split stays exact and settles to zero', () => {
  const members = ['a', 'b', 'c'].map((id) => ({ id, name: id }));
  const balance = balances({ members, expenses: [{ amount: 1000, paidBy: 'a', splitWith: ['a', 'b', 'c'] }] });
  assert.deepEqual([...balance.values()], [666, -333, -333]);
  for (const p of settle(balance)) {
    balance.set(p.from, balance.get(p.from) + p.amount);
    balance.set(p.to, balance.get(p.to) - p.amount);
  }
  assert.deepEqual([...balance.values()], [0, 0, 0]);
  assert.equal(parseAmount('19.99'), 1999);
  assert.equal(parseAmount('-1'), 0);
  assert.equal(format(123456789), '12,34,567.89');
  assert.equal(parseAmount(format(123456789)), 123456789);
  assert.equal(parseAmount('12,50'), 0);
});

test('api saves to the json file and rejects bad input', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'split-'));
  const file = join(dir, 'db.json');
  const handle = api(fileStore(file));
  const server = createServer((req, res) => handle(req, res, () => res.end())).listen(0);
  t.after(() => (server.close(), rmSync(dir, { recursive: true })));
  const call = async (path, method = 'GET', body, type = 'application/json') => {
    const res = await fetch(`http://localhost:${server.address().port}/api/${path}`, {
      method,
      headers: { 'content-type': type },
      body: body && JSON.stringify(body),
    });
    return [res.status, await res.json()];
  };

  assert.equal((await call('groups', 'POST', { name: 'Trip', members: ['A'] }))[0], 400);
  assert.equal((await call('groups', 'POST', {}, 'text/plain'))[0], 415);
  const members = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const [, group] = await call('groups', 'POST', { id: 'g1', name: 'Trip', members });
  await call('groups', 'POST', group); // a retry must not duplicate
  const [a, b] = ['a', 'b'];
  const expense = { id: 'e1', date: new Date().toISOString(), description: 'Taxi', amount: 500, paidBy: a, splitWith: [a, b] };
  assert.equal((await call(`groups/${group.id}/expenses`, 'POST', { ...expense, amount: 1.5 }))[0], 400);
  await call(`groups/${group.id}/expenses`, 'POST', expense);
  await call(`groups/${group.id}/expenses`, 'POST', expense);
  const [, all] = await call('groups');
  assert.equal(all.length, 1);
  assert.equal(all[0].expenses.length, 1);
  const one = `groups/${group.id}/expenses/e1`;
  const [, after] = await call(one, 'DELETE');
  assert.equal(after.expenses[0].deleted, true);
  assert.equal(balances(after).get('a'), 0);
  const [, edited] = await call(one, 'PUT', { ...expense, amount: 900 });
  assert.deepEqual([edited.expenses[0].amount, edited.expenses[0].deleted], [900, true]);
  const [, restored] = await call(one, 'PUT', { ...expense, deleted: false });
  assert.equal(balances(restored).get('a'), 250);
  assert.equal((await call(one, 'PUT', { ...expense, amount: -1 }))[0], 400);
  assert.equal((await call(`groups/${group.id}/expenses/nope`, 'PUT', expense))[0], 404);
  assert.equal((await call('groups/nope'))[0], 404);
  const addMember = (id, name) => call('groups/g1/members', 'POST', { id, name });
  assert.equal((await addMember('c', 'C'))[1].members.length, 3);
  assert.equal((await addMember('c', 'C'))[1].members.length, 3); // a retry
  assert.equal((await addMember('d', 'c'))[0], 400);
  assert.equal((await call('groups/g1', 'PUT', { name: ' Goa ' }))[1].name, 'Goa');
  assert.equal((await call('groups/g1', 'PUT', { name: ' ' }))[0], 400);
  assert.equal((await call('groups/g1', 'DELETE'))[0], 200);
  assert.equal((await call('groups/g1', 'DELETE'))[0], 200); // a retry
  assert.deepEqual((await call('groups'))[1], []);
});

test('changes made offline are kept and sent once the server is back', async (t) => {
  const saved = new Map();
  const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  const server = [];
  let up = false;
  t.mock.method(globalThis, 'fetch', async (_url, { method, body }) => {
    if (!up) throw new TypeError('offline');
    if (method === 'POST') server.push(JSON.parse(body));
    return Response.json(server);
  });
  let online;
  const store = createStore(storage, (_state, isOnline) => (online = isOnline));

  store.change('groups', 'POST', { id: 'g1', name: 'Trip', members: [], expenses: [] });
  await new Promise((r) => setImmediate(r));
  assert.equal(online, false);
  assert.equal(store.read().groups.length, 1);
  assert.equal(store.read().outbox.length, 1);

  up = true;
  await store.sync();
  assert.equal(online, true);
  assert.equal(store.read().outbox.length, 0);
  assert.equal(server.length, 1);
  assert.equal(store.read().groups.length, 1);
});

test('deleting a group removes it on this device', () => {
  const group = { id: 'g1', name: 'Trip', members: [], expenses: [] };
  assert.deepEqual(apply([group], { id: 'o', path: 'groups/g1', method: 'DELETE' }), []);
});

test('edit, delete and restore apply on this device', () => {
  const expense = { id: 'e1', amount: 1 };
  const path = 'groups/g1/expenses/e1';
  const run = (groups, method, body) => apply(groups, { id: 'o', path, method, body });
  let groups = [{ id: 'g1', expenses: [expense] }];
  assert.equal(apply(groups, { id: 'o', path: 'groups/g1', method: 'PUT', body: { name: 'Goa' } })[0].name, 'Goa');
  const joined = apply([{ id: 'g1', members: [], expenses: [] }], { id: 'o', path: 'groups/g1/members', method: 'POST', body: { id: 'c', name: 'C' } });
  assert.deepEqual([joined[0].members.length, joined[0].expenses.length], [1, 0]);
  groups = run(groups, 'DELETE');
  assert.equal(groups[0].expenses[0].deleted, true);
  groups = run(groups, 'PUT', { ...expense, amount: 2, deleted: false });
  assert.deepEqual(groups[0].expenses, [{ id: 'e1', amount: 2, deleted: false }]);
});

test('a save that collides with another is redone, not lost', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'split-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const storage = fileStore(join(dir, 'db.json'));
  const members = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  await storage.put({ id: 'g1', name: 'Trip', members, expenses: [] }, null);
  // hold the first two reads until both have the same version
  let release;
  const bothRead = new Promise((r) => (release = r));
  let reads = 0;
  const handle = api({
    ...storage,
    get: async (id) => {
      const found = storage.get(id);
      if (++reads === 2) release();
      await bothRead;
      return found;
    },
  });
  const add = (id) =>
    handle(
      { url: '/api/groups/g1/expenses', method: 'POST', headers: { 'content-type': 'application/json' },
        body: { id, date: new Date().toISOString(), description: 'x', amount: 1, paidBy: 'a', splitWith: ['a'] } },
      { writeHead() {}, end() {} },
    );
  await Promise.all([add('e1'), add('e2')]);
  assert.equal(storage.get('g1').group.expenses.length, 2);
});
