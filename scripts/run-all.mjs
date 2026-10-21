#!/usr/bin/env node
import { execSync } from 'node:child_process';

execSync('npx tsc -b tsconfig.json', { stdio: 'inherit' });
console.log('All Conclave workspace packages built successfully.');
