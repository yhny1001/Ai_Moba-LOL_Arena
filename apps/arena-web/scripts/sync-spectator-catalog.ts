// Keep the browser offline and the simulator out of its dependency graph.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { readSpectatorCatalog } from '../../arena-server/src/spectator-catalog.js';

const { patch, champions, roster } = readSpectatorCatalog();
const rows = (entries: readonly unknown[]) => entries.map(row => '    ' + JSON.stringify(row)).join(',\n');
const json = '{\n  "patch": ' + JSON.stringify(patch) +
  ',\n  "champions": [\n' + rows(champions) + '\n  ],\n  "roster": [\n' + rows(roster) + '\n  ]\n}\n';
const output = new URL('../src/data/s16-catalog.json', import.meta.url);
if (!existsSync(output) || readFileSync(output, 'utf8') !== json) writeFileSync(output, json);
