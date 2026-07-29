#!/usr/bin/env node
import readline from 'node:readline';
import bcrypt from 'bcryptjs';

async function readPassword() {
  const arg = process.argv[2];
  if (arg) return arg;

  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8').trim();
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question('Password to hash: ', (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

const password = await readPassword();
if (!password) {
  console.error('No password provided.');
  process.exit(1);
}

const hash = bcrypt.hashSync(password, 12);
console.log('\nAdd this to your .env:\n');
console.log(`ADMIN_PASSWORD_HASH=${hash}`);
console.log();
