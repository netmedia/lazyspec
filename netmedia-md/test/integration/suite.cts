// Mocha entry for the extension-host test run. Tests live in *.test.cjs next to this file.
import path from 'node:path';
import fs from 'node:fs';
import Mocha from 'mocha';

export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', timeout: 20000, color: true });
  for (const f of fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.cjs'))) mocha.addFile(path.join(__dirname, f));
  return new Promise((resolve, reject) => mocha.run((failures) => (failures ? reject(new Error(`${failures} failed`)) : resolve())));
}
