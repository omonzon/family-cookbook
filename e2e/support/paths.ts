import path from 'node:path';

export const GUARDS_BUNDLE_DIR = path.resolve('node_modules/.cache/layout-guards');
export const GUARDS_BUNDLE_FILE = 'layout-guards.iife.js';
export const GUARDS_BUNDLE_PATH = path.join(GUARDS_BUNDLE_DIR, GUARDS_BUNDLE_FILE);
