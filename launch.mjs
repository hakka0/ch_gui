import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openGame } from './game-path.mjs';

const directory = new URL('./', import.meta.url);
const savedPath = new URL('.local-game-path.json', directory);

function installedDependenciesMatch() {
  try {
    const lock = JSON.parse(readFileSync(new URL('package-lock.json', directory), 'utf8'));
    const installed = JSON.parse(readFileSync(new URL('node_modules/.package-lock.json', directory), 'utf8'));
    return Object.entries(lock.packages).every(([path, dependency]) => {
      if (!path || dependency.optional) return true;
      const actual = installed.packages[path];
      return actual && actual.version === dependency.version && actual.integrity === dependency.integrity
        && existsSync(new URL(`${path}/package.json`, directory));
    });
  } catch {
    return false;
  }
}

function installDependencies() {
  if (installedDependenciesMatch()) return;
  console.log('편집기 패키지를 설치합니다.');
  const args = ['ci', '--no-audit', '--no-fund'];
  const options = { cwd: directory, stdio: 'inherit' };
  const install = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], options)
    : spawnSync('npm', args, options);
  if (install.status !== 0) {
    throw new Error('패키지 설치에 실패했습니다. Node.js와 npm이 설치되어 있는지, 인터넷에 연결되어 있는지 확인하세요.');
  }
}

function readSavedGamePath() {
  try {
    const path = JSON.parse(readFileSync(savedPath, 'utf8'));
    return typeof path === 'string' && path ? path : undefined;
  } catch {
    return undefined;
  }
}

async function chooseGame(explicitPath) {
  if (explicitPath !== undefined) return openGame(explicitPath);
  const saved = readSavedGamePath();
  if (saved) {
    try { return openGame(saved); }
    catch { console.log('이전에 선택한 게임 폴더를 열 수 없습니다.'); }
  }

  const adjacentZip = fileURLToPath(new URL('../test_ai-main/', directory));
  for (const path of [undefined, adjacentZip]) {
    try { return openGame(path); }
    catch { /* The user can select a different game folder below. */ }
  }
  if (!process.stdin.isTTY) {
    throw new Error('게임 폴더를 찾을 수 없습니다. node launch.mjs --game "게임 저장소 경로"로 실행하세요.');
  }

  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new AbortController();
  prompt.once('close', () => closed.abort());
  try {
    while (true) {
      const answer = (await prompt.question(
        '게임 폴더 경로를 입력하세요. (Windows에서는 폴더를 이 창에 끌어 놓을 수 있습니다. Enter만 누르면 종료)\n> ',
        { signal: closed.signal },
      )).trim();
      if (!answer) return;
      const path = answer.replace(/^(["'])(.*)\1$/, '$2');
      try {
        const game = openGame(path);
        try { writeFileSync(savedPath, JSON.stringify(game.gameRoot) + '\n'); }
        catch { console.log('게임 폴더를 기억하지 못했습니다. 이번 실행에는 선택한 폴더를 사용합니다.'); }
        return game;
      } catch (error) {
        console.error(error.message);
      }
    }
  } catch (error) {
    if (!closed.signal.aborted) throw error;
  } finally {
    prompt.close();
  }
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) {
    throw new Error('Node.js 22 이상을 설치한 뒤 다시 실행하세요. https://nodejs.org/');
  }
  const { values } = parseArgs({
    options: { game: { type: 'string' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log('node launch.mjs [--game "게임 저장소 경로"] [--no-open]');
    return;
  }
  const game = await chooseGame(values.game);
  if (!game) return;
  installDependencies();
  const args = [fileURLToPath(new URL('server.mjs', directory)), '--game', game.gameRoot];
  if (!values['no-open']) args.push('--open');
  const server = spawnSync(process.execPath, args, { cwd: directory, stdio: 'inherit' });
  if (server.error) throw new Error(`편집기를 시작할 수 없습니다. ${server.error.message}`);
  process.exitCode = server.status ?? (server.signal === 'SIGINT' ? 130 : 1);
}

try { await main(); }
catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
