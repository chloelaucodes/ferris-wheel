import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createParkEngine} from './park-engine.mjs';

export function createPark(databasePath) {
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;');
  db.exec(readFileSync(new URL('park-schema.sql',import.meta.url),'utf8'));
  return createParkEngine(db);
}
