import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import express from 'express';
import { openGame } from './game-path.mjs';
import { defaultAppearance, manaFields, skillFields, statsFields } from './web/fields.js';

const hash = (data) => createHash('sha256').update(data).digest('hex');
const prefix = '// Saved by the local unit editor.\nexport default ';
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

const { DEFAULT_UNITS, pcUnitsWith, ENEMY_TYPES, ROLES, SCHOOLS, WEAPONS } = definitions;
const defaults = new Set(DEFAULT_UNITS.map((unit) => unit.key));
const supportsDeletion = definitions.PC_CATALOG_DELETION === true && Boolean(loadoutSettings);
const { editsFile, publicDir } = game;
const artPath = join(publicDir, 'units', 'custom');
const artDir = pathToFileURL(artPath + sep);

function readEdits(file = editsFile) {
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trimEnd();
  if (!source.startsWith(prefix) || !source.endsWith(';')) throw new Error('편집 설정 파일 형식을 읽을 수 없습니다.');
  return { edits: JSON.parse(source.slice(prefix.length, -1)), revision: hash(source) };
}

function catalog({ edits, revision }) {
  return { revision, units: pcUnitsWith(edits), supportsDeletion };
}

class InvalidInput extends Error {}

function requireValue(condition, message) {
  if (!condition) throw new InvalidInput(message);
}

function title(value, label) {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 40,
    `${label}을(를) 1~40자로 입력하세요.`);
  return value.trim();
}

function number(value, { label, min, max, step }) {
  requireValue(Number.isFinite(value) && value >= min && value <= max && (step !== 1 || Number.isInteger(value)),
    `${label} 값은 ${min}~${max}${step === 1 ? ' 사이의 정수여야' : ' 범위여야'} 합니다.`);
  return value;
}

function option(value, options, label) {
  requireValue(typeof value === 'string' && Object.hasOwn(options, value), `${label} 항목을 선택하세요.`);
  return value;
}

function validateUnit(body) {
  const key = body?.key;
  requireValue(typeof key === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(key), 'ID는 영문 소문자로 시작하고 영문 소문자, 숫자, 밑줄, 하이픈을 사용해 1~32자로 입력하세요.');
  requireValue(!Object.hasOwn(Object.prototype, key) && !Object.hasOwn(ENEMY_TYPES, key), '게임에서 예약된 유닛 ID입니다.');
  const unit = {
    name: title(body.name, '유닛 이름'),
    school: option(body.school, SCHOOLS, '소속'),
    role: option(body.role, ROLES, '역할'),
    weapon: option(body.weapon, WEAPONS, '무기'),
    cost: number(body.cost, { label: '코스트', min: 1, max: 5, step: 1 }),
    stats: {},
  };
  for (const [id, field] of Object.entries(statsFields)) {
    if (body.stats?.[id] !== undefined) unit.stats[id] = number(body.stats[id], field);
  }
  const skill = body.skill;
  const type = skill?.type === 'rules' ? 'rules' : option(skill?.type, skillFields, '스킬 유형');
  const mana = manaFields.map((field, i) => number(skill.mana?.[i], field));
  requireValue(mana[0] <= mana[1], '시작 마나는 최대 마나 이하여야 합니다.');
  unit.skill = { name: title(skill.name, '스킬 이름'), type, mana };
  if (type === 'rules') {
    try { unit.skill.rules = validateSkillRules(skill.rules, mana[1]); }
    catch (error) { throw new InvalidInput(error.message); }
  } else {
    for (const [id, field] of Object.entries(skillFields[type])) {
      unit.skill[id] = field.options ? option(skill[id], field.options, field.label) : number(skill[id], field);
    }
  }
  return { key, unit };
}

function readImage(value, kind) {
  if (value === undefined) return;
  const label = kind === 'sheet' ? '전장 이미지' : '초상화';
  requireValue(typeof value === 'string' && value.length <= 5_600_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(value),
    `${label} PNG 파일은 4MB 이하여야 합니다.`);
  const bytes = Buffer.from(value, 'base64');
  requireValue(bytes.length >= 45 && bytes.length <= 4 * 1024 * 1024
    && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR'
    && bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex')), `${label} PNG를 읽을 수 없습니다.`);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  requireValue(kind === 'sheet' ? width === 768 && height === 512 : width > 0 && height > 0 && width <= 1024 && height <= 1024,
    kind === 'sheet' ? '전장 이미지는 768×512px PNG여야 합니다.' : '초상화는 가로·세로 1024px 이하여야 합니다.');
  return { bytes, file: `${kind}-${hash(bytes)}.png` };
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
  writeAtomically(file, `${prefix}${JSON.stringify(edits, null, 2)};\n`);
}

function loadoutResponse(revision, loadout, units) {
  return {
    revision, supportsDeletion, items: loadout.items, synergies: loadout.synergies,
    schools: SCHOOLS, roles: ROLES, fields: loadoutSettings.fields, glyphs: loadoutSettings.glyphs,
    maxLevel: definitions.MAX_LEVEL,
    units: units.map(({ key, name, school, role }) => ({ key, name, school, role })),
  };
}

function saveableLoadout(collection, entry) {
  if (collection === 'items') {
    const { type, name, stats, parts, glyph, color } = entry;
    return { type, name, stats, ...(parts ? { parts } : { glyph, color }) };
  }
  const { name, color, desc, kind, group, members, teamWide, tiers, effects } = entry;
  return { name, color, desc, kind, group, members, teamWide,
    tiers: tiers.map((count, index) => ({ count, stats: effects[index].stats })) };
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

app.get('/editor/api/units', (_req, res) => res.json(catalog(readEdits())));
app.post('/editor/api/units', localJson, express.json({ limit: '11mb' }), (req, res) => {
  const current = readEdits();
  if (current.revision !== req.body?.revision) {
    return res.status(409).json({ error: '다른 창에서 유닛 목록이 변경됐습니다. 새로고침한 뒤 다시 편집하세요.' });
  }
  const { key, unit } = validateUnit(req.body);
  const exists = catalog(current).units.some((entry) => entry.key === key);
  requireValue(req.body.create === !exists, exists ? '이미 사용 중인 ID입니다.' : '편집할 유닛을 찾을 수 없습니다.');
  const patch = { ...(!defaults.has(key) && defaultAppearance), ...(exists && current.edits[key]), ...unit };
  const images = ['portrait', 'sheet'].map((kind) => [kind, readImage(req.body.images?.[kind], kind)]);
  if (images.some(([, image]) => image)) {
    const unitsDir = join(publicDir, 'units');
    if (realpathSync(unitsDir) !== unitsDir) throw new Error('이미지 폴더가 게임 저장소 밖을 가리킵니다.');
    mkdirSync(artDir, { recursive: true });
    if (realpathSync(artDir) !== artPath) throw new Error('이미지 저장 경로가 올바르지 않습니다.');
  }
  for (const [kind, image] of images) {
    if (!image) continue;
    const target = new URL(image.file, artDir);
    if (!existsSync(target)) writeAtomically(target, image.bytes);
    patch[kind] = image.file;
  }
  current.edits[key] = patch;
  if (current.edits.$deleted?.includes(key)) {
    current.edits.$deleted = current.edits.$deleted.filter((id) => id !== key);
    if (!current.edits.$deleted.length) delete current.edits.$deleted;
  }
  saveEdits(editsFile, current.edits);
  res.json(catalog(readEdits()));
});

app.delete('/editor/api/units', localJson, express.json({ limit: '4kb' }), (req, res) => {
  if (!supportsDeletion) return res.status(404).json({ error: '삭제 기능이 적용된 게임 폴더를 연결하세요.' });
  const current = readEdits();
  const { key, revision } = req.body ?? {};
  if (revision !== current.revision) {
    return res.status(409).json({ error: '다른 창에서 유닛 목록이 변경됐습니다. 새로고침한 뒤 다시 편집하세요.' });
  }
  const { units } = catalog(current);
  requireValue(units.some((unit) => unit.key === key), '삭제할 유닛을 찾을 수 없습니다.');
  const { synergies } = definitions.pcLoadoutWith(readEdits(loadoutSettings.file).edits, units);
  const references = Object.values(synergies).filter((entry) => entry.members?.includes(key));
  requireValue(!references.length,
    `${references.map((entry) => entry.name).join(', ')} 시너지에서 이 유닛을 먼저 제외하거나 해당 시너지를 삭제하세요.`);
  (current.edits.$deleted ??= []).push(key);
  saveEdits(editsFile, current.edits);
  return res.json(catalog(readEdits()));
});

app.get('/editor/api/loadout', (_req, res) => {
  if (!loadoutSettings) return res.status(404).json({ error: '장비·시너지 연동이 적용된 게임 폴더를 연결하세요.' });
  const current = readEdits(loadoutSettings.file);
  const units = catalog(readEdits()).units;
  res.json(loadoutResponse(current.revision, definitions.pcLoadoutWith(current.edits, units), units));
});
app.post('/editor/api/loadout', localJson, express.json({ limit: '64kb' }), (req, res) => {
  if (!loadoutSettings) return res.status(404).json({ error: '장비·시너지 연동이 적용된 게임 폴더를 연결하세요.' });
  const current = readEdits(loadoutSettings.file);
  const { collection, key, create, value, revision } = req.body ?? {};
  if (revision !== current.revision) {
    return res.status(409).json({ error: '다른 창에서 장비·시너지 설정이 바뀌었습니다. 새로고침한 뒤 다시 편집하세요.' });
  }
  requireValue(collection === 'items' || collection === 'synergies', '편집 항목을 선택하세요.');
  requireValue(typeof key === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(key)
    && !Object.hasOwn(Object.prototype, key), 'ID는 영문 소문자로 시작하는 1~32자여야 합니다.');
  const units = catalog(readEdits()).units;
  const before = definitions.pcLoadoutWith(current.edits, units);
  const exists = Object.hasOwn(before[collection], key);
  requireValue(create === !exists, exists ? '이미 사용 중인 ID입니다.' : '편집할 항목이 없습니다.');
  current.edits[collection][key] = value;
  let next;
  try { next = definitions.pcLoadoutWith(current.edits, units); }
  catch (error) { throw new InvalidInput(error.message); }
  current.edits[collection][key] = saveableLoadout(collection, next[collection][key]);
  saveEdits(loadoutSettings.file, current.edits);
  return res.json(loadoutResponse(readEdits(loadoutSettings.file).revision, next, units));
});

app.delete('/editor/api/loadout', localJson, express.json({ limit: '4kb' }), (req, res) => {
  if (!supportsDeletion) return res.status(404).json({ error: '삭제 기능이 적용된 게임 폴더를 연결하세요.' });
  const current = readEdits(loadoutSettings.file);
  const { collection, key, revision, cascade } = req.body ?? {};
  if (revision !== current.revision) {
    return res.status(409).json({ error: '다른 창에서 장비·시너지 설정이 바뀌었습니다. 새로고침한 뒤 다시 편집하세요.' });
  }
  requireValue(collection === 'items' || collection === 'synergies', '삭제할 항목을 선택하세요.');
  const units = catalog(readEdits()).units;
  const previous = definitions.pcLoadoutWith(current.edits, units);
  requireValue(typeof key === 'string' && Object.hasOwn(previous[collection], key), '삭제할 항목을 찾을 수 없습니다.');
  const dependents = collection === 'items'
    ? Object.values(previous.items).filter((entry) => entry.parts?.includes(key))
    : [];
  requireValue(!dependents.length || cascade === true, '이 장비가 필요한 조합 장비도 함께 삭제해야 합니다.');
  current.edits[collection][key] = null;
  for (const entry of dependents) current.edits.items[entry.key] = null;
  const next = definitions.pcLoadoutWith(current.edits, units);
  saveEdits(loadoutSettings.file, current.edits);
  return res.json(loadoutResponse(readEdits(loadoutSettings.file).revision, next, units));
});

app.use('/editor', express.static(fileURLToPath(new URL('./web/', import.meta.url))));
app.use(express.static(publicDir));
app.use((error, _req, res, _next) => {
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
