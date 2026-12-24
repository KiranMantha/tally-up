// The whole backend: a Vercel function. It exists because the Blob token must never reach the browser.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { BlobNotFoundError, BlobPreconditionFailedError, del, get, head, list, put } from '@vercel/blob';
import type { Expense, Group } from '../src/money';

export type Storage = {
  list(): Group[] | Promise<Group[]>;
  get(id: string): Found | null | Promise<Found | null>;
  /** Throws { conflict: true } if the group changed since that etag (null: it must not exist yet). */
  put(group: Group, etag: string | null): void | Promise<void>;
  /** Deleting a missing group succeeds, so a change can be sent again safely. */
  delete(id: string): void | Promise<void>;
};
type Found = { group: Group; etag: string };
type Request = IncomingMessage & { body?: unknown };
type Body = Record<string, unknown>;

const fail = (status: number, message: string): never => {
  throw Object.assign(new Error(message), { status });
};
const isConflict = (error: unknown) => (error as { conflict?: boolean }).conflict === true;

const text = (v: unknown) => (typeof v === 'string' && v.trim() && v.length <= 100 ? v.trim() : fail(400, 'Text must be 1-100 characters'));
// ids come from the client so that a change made offline can be sent again safely
const isId = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : fail(400, 'Bad id'));

function newGroup(body: Body): Group {
  const members = Array.isArray(body.members) ? body.members.map((m) => ({ id: isId(m?.id), name: text(m?.name) })) : [];
  const names = members.map((m) => m.name);
  if (names.length > 100) fail(400, 'Too many members');
  if (names.length < 2) fail(400, 'Add at least two members');
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) fail(400, 'Member names must be different');
  if (new Set(members.map((m) => m.id)).size !== members.length) fail(400, 'Bad id');
  return { id: isId(body.id), name: text(body.name), members, expenses: [] };
}

function newExpense(body: Body, group: Group): Expense {
  const ids = new Set(group.members.map((m) => m.id));
  const { amount, paidBy, splitWith, date } = body;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > 1e11) return fail(400, 'Amount must be a positive number of cents');
  if (typeof paidBy !== 'string' || !ids.has(paidBy)) return fail(400, 'Unknown payer');
  if (!Array.isArray(splitWith) || !splitWith.length || !splitWith.every((id) => ids.has(id)) || new Set(splitWith).size !== splitWith.length)
    return fail(400, 'Choose who to split with');
  if (typeof date !== 'string' || Number.isNaN(Date.parse(date))) return fail(400, 'Bad date');
  return { id: isId(body.id), description: text(body.description), amount, paidBy, splitWith, payment: body.payment === true, date, ...(typeof body.deleted === 'boolean' && { deleted: body.deleted }) };
}

const checkSize = (raw: string) => (raw.length > 1e5 ? fail(413, 'Too large') : raw);

async function readJson(req: Request): Promise<Body> {
  // requiring this type stops other websites from posting here with a plain form
  if (!req.headers['content-type']?.startsWith('application/json')) fail(415, 'Send JSON');
  // Vercel reads the body itself and offers it as req.body
  let parsed: unknown;
  try {
    parsed = req.body;
    if (parsed === undefined) {
      let raw = '';
      for await (const chunk of req) raw = checkSize(raw + chunk);
      parsed = JSON.parse(raw);
    } else checkSize(JSON.stringify(parsed));
  } catch (error) {
    if ((error as { status?: number }).status === 413) throw error;
    fail(400, 'Bad JSON');
  }
  return (parsed ?? {}) as Body;
}

export function api(storage: Storage) {
  // another request may save between our read and write, so then we read again
  async function update(groupId: string, change: (group: Group) => Group) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const found = (await storage.get(groupId)) ?? fail(404, 'Group not found');
      try {
        const group = change(found.group);
        await storage.put(group, found.etag);
        return group;
      } catch (error) {
        if (!isConflict(error)) throw error;
      }
    }
    return fail(503, 'Busy, try again');
  }

  return async (req: Request, res: ServerResponse, next?: () => void) => {
    const [root, resource, groupId, sub, expenseId] = req.url!.split('?')[0].split('/').slice(1);
    if (root !== 'api') return next?.();
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      const body = req.method === 'POST' || req.method === 'PUT' ? await readJson(req) : {};
      const route = `${req.method} ${[resource, groupId && ':g', sub, expenseId && ':e'].filter(Boolean).join('/')}`;
      if (groupId) isId(groupId); // it becomes part of the storage path

      if (route === 'GET groups') return send(200, await storage.list());
      if (route === 'GET groups/:g') return send(200, ((await storage.get(groupId)) ?? fail(404, 'Group not found')).group);
      if (route === 'PUT groups/:g') {
        const name = text(body.name);
        return send(200, await update(groupId, (group) => ({ ...group, name })));
      }
      if (route === 'DELETE groups/:g') {
        await storage.delete(groupId);
        return send(200, {});
      }
      if (route === 'POST groups') {
        const created = newGroup(body);
        try {
          await storage.put(created, null);
        } catch (error) {
          if (!isConflict(error)) throw error;
          return send(200, (await storage.get(created.id))!.group); // a retry
        }
        return send(201, created);
      }
      if (route === 'POST groups/:g/members') {
        const member = { id: isId(body.id), name: text(body.name) };
        return send(200, await update(groupId, (group) => {
          if (group.members.some((m) => m.id === member.id)) return group; // a retry
          if (group.members.length >= 100) fail(400, 'Too many members');
          if (group.members.some((m) => m.name.toLowerCase() === member.name.toLowerCase())) fail(400, 'Member names must be different');
          return { ...group, members: [...group.members, member] };
        }));
      }
      if (route === 'POST groups/:g/expenses')
        return send(200, await update(groupId, (group) => {
          const expense = newExpense(body, group);
          return group.expenses.some((e) => e.id === expense.id) ? group : { ...group, expenses: [...group.expenses, expense] };
        }));
      // deleting only marks an entry, so it can be restored
      if (route === 'PUT groups/:g/expenses/:e' || route === 'DELETE groups/:g/expenses/:e')
        return send(200, await update(groupId, (group) => {
          const old = group.expenses.find((e) => e.id === expenseId);
          if (!old && req.method === 'PUT') fail(404, 'Expense not found');
          // an edit that says nothing about "deleted" leaves it as it was
          const next = old && (req.method === 'PUT' ? { ...old, ...newExpense({ ...body, id: old.id }, group) } : { ...old, deleted: true });
          return { ...group, expenses: group.expenses.map((e) => (e.id === expenseId ? next! : e)) };
        }));
      fail(404, 'Not found');
    } catch (error) {
      const { status, message } = error as { status?: number; message: string };
      if (!status) console.error(error);
      send(status ?? 500, { error: status ? message : 'Server error' });
    }
  };
}

// production storage: one JSON blob per group, splitwise/<id>.json
const DIR = 'splitwise/';

async function read(pathname: string): Promise<Found | null> {
  // the etag must come from the metadata API: that is what put({ ifMatch }) compares against.
  // Read it before the content: if the group changes in between, the write then fails and retries.
  let etag: string;
  try {
    etag = (await head(pathname)).etag;
  } catch (error) {
    if (error instanceof BlobNotFoundError) return null;
    throw error;
  }
  const blob = await get(pathname, { access: 'public', useCache: false });
  if (!blob) return null;
  // failing loudly matters: an empty answer would wipe the copy on people's devices
  if (blob.statusCode !== 200) throw new Error(`Blob read failed: ${blob.statusCode}`);
  return { group: (await new Response(blob.stream).json()) as Group, etag };
}

const blobStore: Storage = {
  async list() {
    const groups: Group[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: DIR, cursor });
      const found = await Promise.all(page.blobs.map((b) => read(b.pathname)));
      groups.push(...found.flatMap((f) => (f ? [f.group] : [])));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return groups;
  },
  get: (id) => read(`${DIR}${id}.json`),
  delete: (id) => del(`${DIR}${id}.json`),
  async put(group, etag) {
    const pathname = `${DIR}${group.id}.json`;
    try {
      await put(pathname, JSON.stringify(group), {
        access: 'public',
        contentType: 'application/json',
        addRandomSuffix: false,
        ...(etag ? { ifMatch: etag, allowOverwrite: true } : { allowOverwrite: false }),
      });
    } catch (error) {
      const conflict = error instanceof BlobPreconditionFailedError || (!etag && (await read(pathname)));
      throw conflict ? Object.assign(error as Error, { conflict: true }) : error;
    }
  },
};

const handle = api(blobStore);

// vercel.json sends every /api/* request here, with the rest of the path in ?path=
export default function handler(req: Request, res: ServerResponse) {
  req.url = `/api/${new URL(req.url!, 'http://x').searchParams.get('path') ?? ''}`;
  return handle(req, res);
}
