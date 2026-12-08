// Copies the web build into the HarmonyOS project so DevEco Studio can package it.
import { cpSync, rmSync, mkdirSync } from 'node:fs';

const target = 'harmonyos/entry/src/main/resources/rawfile/www';
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync('dist', target, { recursive: true });
console.log('Codexus PDF web build copied to', target);
