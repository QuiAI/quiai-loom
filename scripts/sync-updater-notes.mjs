import { readFileSync, writeFileSync } from 'node:fs';

const [tag, releaseFile, manifestFile] = process.argv.slice(2);
const release = JSON.parse(readFileSync(releaseFile, 'utf8'));
const feed = JSON.parse(readFileSync(manifestFile, 'utf8'));
if (!/^v\d+\.\d+\.\d+$/.test(tag) || release.tagName !== tag || tag !== 'v' + feed.version
  || release.isDraft !== false || release.isPrerelease !== false) {
  throw new Error('Expected a published stable release matching the updater version');
}
const notes = release.body?.trim();
if (!notes) throw new Error('Refusing to publish empty release notes');
writeFileSync(manifestFile, JSON.stringify({ ...feed, notes }, null, 2) + '\n');
