import { defaultAppearance, manaFields, skillFields, statsFields } from './fields.js';

const prefix = '// Saved by the local unit editor.\nexport default ';

export class InvalidInput extends Error {}
export class EditConflict extends Error {}

function requireValue(condition, message) {
  if (!condition) throw new InvalidInput(message);
}

export function parseEdits(content) {
  const source = content.replace(/\r\n/g, '\n').trimEnd();
  if (!source.startsWith(prefix) || !source.endsWith(';')) throw new Error('편집 설정 파일 형식을 읽을 수 없습니다.');
  const edits = JSON.parse(source.slice(prefix.length, -1));
  if (!edits || typeof edits !== 'object' || Array.isArray(edits)) throw new Error('편집 설정 파일 형식을 읽을 수 없습니다.');
  return edits;
}

export function serializeEdits(edits) {
  return `${prefix}${JSON.stringify(edits, null, 2)};\n`;
}

function requireRevision(scope, current, requested) {
  if (current !== requested) throw new EditConflict(`다른 창에서 ${scope} 목록이 변경됐습니다. 새로고침한 뒤 다시 편집하세요.`);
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

export async function prepareImages(images) {
  return (await Promise.all(['portrait', 'sheet'].map(async (kind) => {
    const value = images?.[kind];
    if (value === undefined) return null;
    const label = kind === 'sheet' ? '전장 이미지' : '초상화';
    requireValue(typeof value === 'string' && value.length <= 5_600_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(value),
      `${label} PNG 파일은 4MB 이하여야 합니다.`);
    let bytes;
    try { bytes = Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0)); }
    catch { throw new InvalidInput(`${label} PNG를 읽을 수 없습니다.`); }
    const view = new DataView(bytes.buffer);
    const startsWith = (...signature) => signature.every((byte, index) => bytes[index] === byte);
    const endsWith = (...signature) => signature.every((byte, index) => bytes[bytes.length - signature.length + index] === byte);
    requireValue(bytes.length >= 45 && bytes.length <= 4 * 1024 * 1024
      && startsWith(137, 80, 78, 71, 13, 10, 26, 10)
      && view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452
      && endsWith(0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130), `${label} PNG를 읽을 수 없습니다.`);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    requireValue(kind === 'sheet' ? width === 768 && height === 512 : width > 0 && height > 0 && width <= 1024 && height <= 1024,
      kind === 'sheet' ? '전장 이미지는 768×512px PNG여야 합니다.' : '초상화는 가로·세로 1024px 이하여야 합니다.');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return { kind, bytes, base64: value, file: `${kind}-${hash}.png` };
  }))).filter(Boolean);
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


export function createCatalog(definitions, validateSkillRules, loadoutFields) {
  const { DEFAULT_UNITS, pcUnitsWith, ENEMY_TYPES, ROLES, SCHOOLS, WEAPONS, pcLoadoutWith, MAX_LEVEL } = definitions;
  const defaults = new Set(DEFAULT_UNITS.map((unit) => unit.key));
  const supportsDeletion = definitions.PC_CATALOG_DELETION === true && Boolean(loadoutFields);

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

  function units({ edits, revision }) {
    return { revision, units: pcUnitsWith(edits), supportsDeletion };
  }

  function loadout({ edits, revision }, roster) {
    const { items, synergies } = pcLoadoutWith(edits, roster);
    return {
      revision, supportsDeletion, items, synergies, schools: SCHOOLS, roles: ROLES, ...loadoutFields,
      maxLevel: MAX_LEVEL,
      units: roster.map(({ key, name, school, role }) => ({ key, name, school, role })),
    };
  }

  function changeUnit(current, currentLoadout, method, body, images = []) {
    requireRevision('유닛', current.revision, body?.revision);
    const { edits } = current;
    const roster = pcUnitsWith(edits);
    if (method === 'DELETE') {
      const { key } = body;
      requireValue(roster.some((entry) => entry.key === key), '삭제할 유닛을 찾을 수 없습니다.');
      const { synergies } = pcLoadoutWith(currentLoadout.edits, roster);
      const references = Object.values(synergies).filter((entry) => entry.members?.includes(key));
      requireValue(!references.length,
        `${references.map((entry) => entry.name).join(', ')} 시너지에서 이 유닛을 먼저 제외하거나 해당 시너지를 삭제하세요.`);
      (edits.$deleted ??= []).push(key);
      return key;
    }
    const { key, unit } = validateUnit(body);
    const exists = roster.some((entry) => entry.key === key);
    requireValue(body.create === !exists, exists ? '이미 사용 중인 ID입니다.' : '편집할 유닛을 찾을 수 없습니다.');
    edits[key] = { ...(!defaults.has(key) && defaultAppearance), ...(exists && edits[key]), ...unit };
    for (const { kind, file } of images) edits[key][kind] = file;
    if (edits.$deleted?.includes(key)) {
      edits.$deleted = edits.$deleted.filter((id) => id !== key);
      if (!edits.$deleted.length) delete edits.$deleted;
    }
    return key;
  }

  function changeLoadout(current, roster, method, body) {
    const { collection, key, revision, cascade, create, value } = body ?? {};
    requireRevision('장비·시너지', current.revision, revision);
    requireValue(collection === 'items' || collection === 'synergies', '편집 항목을 선택하세요.');
    requireValue(typeof key === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(key)
      && !Object.hasOwn(Object.prototype, key), 'ID는 영문 소문자로 시작하는 1~32자여야 합니다.');
    const { edits } = current;
    const before = pcLoadoutWith(edits, roster);
    const exists = Object.hasOwn(before[collection], key);
    if (method === 'DELETE') {
      requireValue(exists, '삭제할 항목을 찾을 수 없습니다.');
      const dependents = collection === 'items' ? Object.values(before.items).filter((entry) => entry.parts?.includes(key)) : [];
      requireValue(!dependents.length || cascade === true, '이 장비가 필요한 조합 장비도 함께 삭제해야 합니다.');
      edits[collection][key] = null;
      for (const entry of dependents) edits.items[entry.key] = null;
    } else {
      requireValue(create === !exists, exists ? '이미 사용 중인 ID입니다.' : '편집할 항목이 없습니다.');
      edits[collection][key] = value;
    }
    let next;
    try { next = pcLoadoutWith(edits, roster); }
    catch (error) { throw new InvalidInput(error.message); }
    if (method !== 'DELETE') edits[collection][key] = saveableLoadout(collection, next[collection][key]);
    return key;
  }

  return { units, loadout, changeUnit, changeLoadout, supportsDeletion };
}
