#!/usr/bin/env node
import pc from 'picocolors';
import { slugify } from '../src/slugify.js';

const text = process.argv.slice(2).join(' ');
console.log(pc.bold(slugify(text).toUpperCase()));
