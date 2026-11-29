'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('inline JavaScript in all dashboards parses successfully', () => {
  for (const file of ['index.html', 'radar.html', 'maxincome-ai.html']) {
    const html = fs.readFileSync(require.resolve('../public/' + file), 'utf8');
    const match = html.match(/<script>([\\s\\S]*?)<\\/script>/i);
    assert.ok(match, file + ' script block exists');
    assert.doesNotThrow(() => new vm.Script(match[1]), file + ' script parses');
  }
});
