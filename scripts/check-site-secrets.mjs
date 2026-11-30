import { readFile, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';

const binaryAssets = new Set(['.m4a', '.mp3', '.pdf', '.png', '.webp', '.woff2']);
const credentialPattern = /\b(?:sk-[a-z0-9_-]{35,}|ark-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-[a-f0-9]{4,}|sb_secret_[a-z0-9_-]{20,}|github_pat_[a-z0-9_]{30,}|gh[pousr]_[a-z0-9]{30,})\b/i;
const configuredKey = process.env.CET6_READING_API_KEY?.trim();

async function checkDirectory(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (/^\.env(?:\.|$)/i.test(entry.name) || entry.isSymbolicLink()) return false;
    if (entry.isDirectory()) {
      if (!await checkDirectory(path)) return false;
    } else if (!binaryAssets.has(extname(entry.name).toLowerCase())) {
      const text = await readFile(path, 'utf8');
      if (credentialPattern.test(text) || (configuredKey && text.includes(configuredKey))) return false;
    }
  }
  return true;
}

try {
  if (!await checkDirectory(process.argv[2] ?? 'site')) {
    console.error('Potential credential or unsafe file in public assets. Publishing stopped.');
    process.exitCode = 1;
  }
} catch {
  console.error('Could not check public assets for credentials. Publishing stopped.');
  process.exitCode = 1;
}
