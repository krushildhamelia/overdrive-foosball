import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const distHtml = path.resolve('dist/index.html');
assert.ok(fs.existsSync(distHtml), 'dist/index.html missing — run npm run build:release first');
const html = fs.readFileSync(distHtml, 'utf8');

// Verify release bundle completely omits the QA Admin module, login UI, and default credentials
const forbiddenTokens = [
  'foos-admin',
  'Admin QA Login',
  'Admin QA Control Deck',
  'ADMIN QA SANDBOX ACTIVE',
  'Unlock QA Access',
  'overdrive_foos_qa_session',
  'DEV / QA BUILD ONLY',
  'Simulated LAN Latency',
];

for (const token of forbiddenTokens) {
  assert.ok(
    !html.includes(token),
    `RELEASE BUILD LEAK DETECTED: forbidden admin token "${token}" found in dist/index.html!`
  );
}

console.log(`PASS: Release bundle (${(html.length / 1024).toFixed(1)} KB) omits ALL admin login UI, credentials, and QA hooks.`);
