// local development and tests only: every group in one JSON file
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Storage } from './api/index';
import type { Group } from './src/money';

export function fileStore(file: string): Storage {
  const load = (): { groups: Group[] } => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { groups: [] });
  const version = (group: Group) => JSON.stringify(group);
  const save = (db: { groups: Group[] }) => {
    writeFileSync(`${file}.tmp`, JSON.stringify(db, null, 2));
    renameSync(`${file}.tmp`, file); // atomic: a crash never leaves half a file
  };

  return {
    list: () => load().groups,
    get(id) {
      const group = load().groups.find((g) => g.id === id);
      return group ? { group, etag: version(group) } : null;
    },
    put(group, etag) {
      const db = load();
      const i = db.groups.findIndex((g) => g.id === group.id);
      if (etag === null ? i >= 0 : i < 0 || version(db.groups[i]) !== etag) throw Object.assign(new Error('Conflict'), { conflict: true });
      db.groups[i < 0 ? db.groups.length : i] = group;
      save(db);
    },
    delete: (id) => save({ groups: load().groups.filter((g) => g.id !== id) }),
  };
}
