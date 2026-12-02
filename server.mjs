import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import express from 'express';
import { openGame } from './game-path.mjs';
import { createCatalog, EditConflict, InvalidInput, parseEdits, prepareImages, serializeEdits } from './web/catalog.js';

const hash = (data) => createHash('sha256').update(data).digest('hex');
const port = Number(process.env.BACHESS_EDITOR_PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('BACHESS_EDITOR_PORT는 1~65535 사이의 정수여야 합니다.');
  process.exit(1);
}
const origin = `http://127.0.0.1:${port}`;

let game;
let definitions;
let validateSkillRules;
let launchBrowser;
let loadoutSettings;
try {
  const { values } = parseArgs({ options: { game: { type: 'string' }, open: { type: 'boolean' } } });
  game = openGame(values.game);
  launchBrowser = values.open;
  definitions = await import(pathToFileURL(game.data).href);
  if (!Array.isArray(definitions.DEFAULT_UNITS) || typeof definitions.pcUnitsWith !== 'function') {
    throw new Error('게임에 유닛 데이터 연동이 필요합니다.');
  }
  try {
    ({ validateSkillRules } = await import(pathToFileURL(join(game.publicDir, 'js', 'rule-schema.js')).href));
    if (typeof validateSkillRules !== 'function') throw new Error('스킬 규칙 형식을 확인할 수 없습니다.');
  } catch (error) {
    throw new Error('게임 저장소를 스킬 규칙 연동이 포함된 최신 버전으로 갱신하세요.', { cause: error });
  }
  readEdits(game.editsFile);
  if (typeof definitions.pcLoadoutWith === 'function') {
    const path = join(game.publicDir, 'js', 'loadout-edits.js');
    if (realpathSync(path) !== path) throw new Error('장비·시너지 설정 경로가 올바르지 않습니다.');
    const { BONUS_FIELDS, ITEM_GLYPHS } = await import(pathToFileURL(join(game.publicDir, 'js', 'loadout.js')).href);
    loadoutSettings = { file: pathToFileURL(path), fields: BONUS_FIELDS, glyphs: ITEM_GLYPHS };
    readEdits(loadoutSettings.file);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const { editsFile, publicDir } = game;
const artPath = join(publicDir, 'units', 'custom');
const artDir = pathToFileURL(artPath + sep);
const { units, loadout, changeUnit, changeLoadout, supportsDeletion } = createCatalog(
  definitions, validateSkillRules, loadoutSettings && { fields: loadoutSettings.fields, glyphs: loadoutSettings.glyphs },
);

function readEdits(file = editsFile) {
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trimEnd();
  return { edits: parseEdits(source), revision: hash(source) };
}

function writeAtomically(target, value) {
  const temporary = new URL(`.${randomUUID()}.tmp`, target);
  try {
    writeFileSync(temporary, value, { flag: 'wx' });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function saveEdits(file, edits) {
  writeAtomically(file, serializeEdits(edits));
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (req.get('host') !== `127.0.0.1:${port}`) return res.sendStatus(403);
  res.set('Cache-Control', 'no-store');
  next();
});

function localJson(req, res, next) {
  if (req.get('origin') !== origin || !req.is('application/json')) return res.sendStatus(403);
  next();
}

app.get('/editor/api/units', (_req, res) => res.json(units(readEdits())));
app.post('/editor/api/units', localJson, express.json({ limit: '11mb' }), async (req, res, next) => {
  try {
    const images = await prepareImages(req.body?.images);
    const current = readEdits();
    changeUnit(current, null, req.method, req.body, images);
    if (images.length) {
      const unitsDir = join(publicDir, 'units');
      if (realpathSync(unitsDir) !== unitsDir) throw new Error('이미지 폴더가 게임 저장소 밖을 가리킵니다.');
      mkdirSync(artDir, { recursive: true });
      if (realpathSync(artDir) !== artPath) throw new Error('이미지 저장 경로가 올바르지 않습니다.');
    }
    for (const { file, bytes } of images) {
      const target = new URL(file, artDir);
      if (!existsSync(target)) writeAtomically(target, bytes);
    }
    saveEdits(editsFile, current.edits);
    res.json(units(readEdits()));
  } catch (error) { next(error); }
});

app.delete('/editor/api/units', localJson, express.json({ limit: '4kb' }), (req, res) => {
  if (!supportsDeletion) return res.status(404).json({ error: '삭제 기능이 적용된 게임 폴더를 연결하세요.' });
  const current = readEdits();
  changeUnit(current, readEdits(loadoutSettings.file), req.method, req.body);
  saveEdits(editsFile, current.edits);
  return res.json(units(readEdits()));
});

app.get('/editor/api/loadout', (_req, res) => {
  if (!loadoutSettings) return res.status(404).json({ error: '장비·시너지 연동이 적용된 게임 폴더를 연결하세요.' });
  res.json(loadout(readEdits(loadoutSettings.file), units(readEdits()).units));
});

function saveLoadout(req, res) {
  if (!loadoutSettings || (req.method === 'DELETE' && !supportsDeletion)) {
    return res.status(404).json({ error: '장비·시너지 연동이 적용된 게임 폴더를 연결하세요.' });
  }
  const current = readEdits(loadoutSettings.file);
  const roster = units(readEdits()).units;
  changeLoadout(current, roster, req.method, req.body);
  saveEdits(loadoutSettings.file, current.edits);
  return res.json(loadout(readEdits(loadoutSettings.file), roster));
}

app.post('/editor/api/loadout', localJson, express.json({ limit: '64kb' }), saveLoadout);
app.delete('/editor/api/loadout', localJson, express.json({ limit: '4kb' }), saveLoadout);

app.use('/editor', express.static(fileURLToPath(new URL('./web/', import.meta.url))));
app.use(express.static(publicDir));
app.use((error, _req, res, _next) => {
  if (error instanceof EditConflict) return res.status(409).json({ error: error.message });
  if (error instanceof InvalidInput) return res.status(400).json({ error: error.message });
  if (error.status === 413) return res.status(413).json({ error: '이미지 업로드 용량이 너무 큽니다.' });
  if (error.status === 400) return res.status(400).json({ error: '저장 데이터를 읽을 수 없습니다.' });
  console.error(error);
  res.status(500).json({ error: '편집 설정 파일을 처리하지 못했습니다. 터미널 로그를 확인하세요.' });
});

function openEditor(url) {
  const windows = process.platform === 'win32';
  const command = windows ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = windows ? ['/d', '/c', `start "" ${url}`] : [url];
  const browser = spawn(command, args, { stdio: 'ignore', windowsVerbatimArguments: windows, windowsHide: true });
  const manual = () => console.log(`기본 브라우저를 열지 못했습니다. 주소를 직접 여세요. ${url}`);
  browser.on('error', manual);
  browser.on('exit', (code) => { if (code !== 0) manual(); });
  browser.unref();
}

const editorUrl = `${origin}/editor/`;
app.listen(port, '127.0.0.1', () => {
  console.log(`유닛 편집기 · ${editorUrl}`);
  console.log(`게임 저장소 · ${game.gameRoot}`);
  if (launchBrowser) openEditor(editorUrl);
}).on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`포트 ${port}가 이미 사용 중입니다. 이전 편집기 창을 닫고 다시 실행하세요.`);
  } else console.error(`편집기를 시작할 수 없습니다. ${error.message}`);
  process.exitCode = 1;
});
