#!/usr/bin/env node
import { runCli } from './cli.js';

try {
  process.exitCode = await runCli(process.argv.slice(2));
} catch {
  // Never expose exception messages that may include paths, config or tokens.
  process.stderr.write('Doctor could not complete the requested inspection.\n');
  process.exitCode = 2;
}
