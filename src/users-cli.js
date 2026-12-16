#!/usr/bin/env node
// Manage customer accounts from the server's terminal.
//   npm run users -- list [pending|approved|rejected|suspended]
//   npm run users -- approve <email> | reject <email> | suspend <email>
//   npm run users -- make-admin <email>
//   npm run users -- reset-password <email>        prints a new random password
import { randomBytes } from 'node:crypto';
import { getDb, flushDb } from './store.js';
import { setStatus, hashPassword, normEmail } from './auth.js';

const [cmd, arg] = process.argv.slice(2);
const { users, profiles } = getDb();
const byEmail = (e) => {
  const u = users.find((x) => x.email === normEmail(e));
  if (!u) throw new Error(`No account for ${e}`);
  return u;
};

try {
  if (!cmd || cmd === 'list') {
    const list = users.filter((u) => !arg || u.status === arg).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const u of list) {
      const n = profiles.filter((p) => p.userId === u.id).length;
      console.log(`${u.status.padEnd(9)} ${u.role.padEnd(8)} ${u.email.padEnd(36)} ${u.name.slice(0, 24).padEnd(24)} ${n} profiles  ${u.createdAt.slice(0, 10)}${u.note ? `  "${u.note.slice(0, 60)}"` : ''}`);
    }
    console.log(`\n${list.length} accounts`);
  } else if (['approve', 'reject', 'suspend'].includes(cmd)) {
    const status = { approve: 'approved', reject: 'rejected', suspend: 'suspended' }[cmd];
    const u = setStatus(byEmail(arg).id, status);
    console.log(`${u.email}: ${u.status}`);
  } else if (cmd === 'make-admin') {
    const u = users.update(byEmail(arg).id, { role: 'admin', status: 'approved', approvedAt: new Date().toISOString() });
    console.log(`${u.email} is now an admin`);
  } else if (cmd === 'reset-password') {
    const u = byEmail(arg);
    const pw = randomBytes(9).toString('base64url');
    users.update(u.id, { passwordHash: hashPassword(pw), sessionVersion: (u.sessionVersion || 0) + 1 });
    console.log(`New password for ${u.email}: ${pw}`);
  } else {
    console.log('Commands: list [status] | approve <email> | reject <email> | suspend <email> | make-admin <email> | reset-password <email>');
  }
  flushDb();
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
