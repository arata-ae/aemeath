const path = require('node:path');

// Pure helpers for the local LLM/TTS launchers. Kept apart from main.cjs so the
// per-platform command shapes can be tested without starting Electron.

function llamaServerName(platform = process.platform) {
  return platform === 'win32' ? 'llama-server.exe' : 'llama-server';
}

function ttsLauncherNames(platform = process.platform) {
  return platform === 'win32'
    ? ['start-irodori-api.bat', 'start-tts.bat']
    : [
        'start-irodori-api.command',
        'start-irodori-api.sh',
        'start-tts.command',
        'start-tts.sh'
      ];
}

function ttsLaunchSpec(scriptPath, platform = process.platform) {
  const ext = path.extname(String(scriptPath)).toLowerCase();
  if (platform === 'win32') {
    return ext === '.exe'
      ? {command: scriptPath, args: []}
      : {command: 'cmd.exe', args: ['/c', 'start', '""', scriptPath]};
  }
  if (platform === 'darwin') {
    if (ext === '.app') return {command: 'open', args: [scriptPath]};
    if (ext === '.command' || ext === '.sh') return {command: '/bin/zsh', args: [scriptPath]};
  } else if (ext === '.sh') {
    return {command: '/bin/sh', args: [scriptPath]};
  }
  return {command: scriptPath, args: []};
}

function ttsPickerExtensions(platform = process.platform) {
  if (platform === 'win32') return ['bat', 'cmd', 'exe', 'ps1'];
  if (platform === 'darwin') return ['command', 'sh', 'app'];
  return ['sh', 'desktop'];
}

function ollamaCandidates(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || '';
    return localAppData ? [path.join(localAppData, 'Programs', 'Ollama', 'ollama.exe')] : [];
  }
  if (platform === 'darwin') {
    return [
      '/Applications/Ollama.app/Contents/Resources/ollama',
      '/usr/local/bin/ollama',
      '/opt/homebrew/bin/ollama'
    ];
  }
  return ['/usr/local/bin/ollama', '/usr/bin/ollama'];
}

module.exports = {
  llamaServerName,
  ttsLauncherNames,
  ttsLaunchSpec,
  ttsPickerExtensions,
  ollamaCandidates
};
