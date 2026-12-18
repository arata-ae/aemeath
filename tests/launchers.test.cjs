const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  llamaServerName,
  ttsLauncherNames,
  ttsLaunchSpec,
  ttsPickerExtensions,
  ollamaCandidates
} = require('../electron/launchers.cjs');

test('llama-server is an .exe only on Windows', () => {
  assert.equal(llamaServerName('win32'), 'llama-server.exe');
  assert.equal(llamaServerName('darwin'), 'llama-server');
  assert.equal(llamaServerName('linux'), 'llama-server');
});

test('TTS launch keeps the Windows shape and uses zsh, open and executable paths on macOS', () => {
  assert.deepEqual(ttsLaunchSpec('C:/engine/start.bat', 'win32'), {
    command: 'cmd.exe',
    args: ['/c', 'start', '""', 'C:/engine/start.bat']
  });
  assert.deepEqual(ttsLaunchSpec('C:/engine/start.exe', 'win32'),
    {command: 'C:/engine/start.exe', args: []});

  const command = '/Users/me/Irodori/start-irodori-api.command';
  assert.deepEqual(ttsLaunchSpec(command, 'darwin'), {command: '/bin/zsh', args: [command]});
  assert.deepEqual(ttsLaunchSpec('/Users/me/Irodori/start-tts.sh', 'darwin'),
    {command: '/bin/zsh', args: ['/Users/me/Irodori/start-tts.sh']});
  const app = '/Applications/My TTS.app';
  assert.deepEqual(ttsLaunchSpec(app, 'darwin'), {command: 'open', args: [app]});
  assert.deepEqual(ttsLaunchSpec('/opt/tts/bin/start', 'darwin'),
    {command: '/opt/tts/bin/start', args: []});
});

test('macOS looks for .command/.sh launchers and its own picker extensions', () => {
  const names = ttsLauncherNames('darwin');
  assert.ok(names.includes('start-irodori-api.command'));
  assert.ok(names.includes('start-tts.sh'));
  assert.ok(!names.some((name) => name.endsWith('.bat')));
  assert.deepEqual(ttsLauncherNames('win32'),
    ['start-irodori-api.bat', 'start-tts.bat']);
  assert.deepEqual(ttsPickerExtensions('darwin'), ['command', 'sh', 'app']);
  assert.ok(ttsPickerExtensions('win32').includes('exe'));
});

test('Ollama candidates know the macOS app and Homebrew paths', () => {
  const mac = ollamaCandidates('darwin', {});
  assert.ok(mac.includes('/Applications/Ollama.app/Contents/Resources/ollama'));
  assert.ok(mac.includes('/opt/homebrew/bin/ollama'));
  const win = ollamaCandidates('win32', {LOCALAPPDATA: 'C:/Users/me/AppData/Local'});
  assert.deepEqual(win, [path.join('C:/Users/me/AppData/Local', 'Programs', 'Ollama', 'ollama.exe')]);
  assert.deepEqual(ollamaCandidates('win32', {}), []);
});
