#!/usr/bin/env node
// Entry point of the scs-assist CLI bundled with the scs-assessment skill.
// Runs from wherever the skill is installed: it needs Node.js 20 or newer and nothing else.

const [major] = process.versions.node.split('.').map(Number);
if (major < 20) {
  process.stderr.write(`scs-assist には Node.js 20 以上が必要です（現在: ${process.versions.node}）。\n`);
  process.exit(1);
}
const { main } = await import('./lib/cli.mjs');
process.exitCode = await main(process.argv.slice(2));
