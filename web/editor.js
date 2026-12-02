import { baseStats, skillDesc, ENEMY_TYPES, ROLES, SCHOOLS, WEAPONS } from '../js/data.js';
import * as gameSprites from '../js/sprites.js';
import { newRule } from '../js/rule-schema.js';
import { createRuleBuilder } from './rule-builder.js';
import { createLoadoutEditor } from './loadout-editor.js';
import { defaultAppearance, manaFields, skillFields, skillNames, statsFields } from './fields.js';

const $ = (selector) => document.querySelector(selector);
const form = $('#editor');
const picker = $('#unit-picker');
const create = $('#create');
const reset = $('#revert');
const deleteUnit = $('#delete-unit');
const loadoutView = $('#loadout-view');
const loadoutEditor = createLoadoutEditor(loadoutView);
const input = (name) => form.elements.namedItem(name);
const types = input('skill-type');
const ruleBuilder = createRuleBuilder($('#rule-builder'), () => {
  setDirty(true);
  refreshDerivedValues();
});
const imageFields = ['portrait', 'sheet'];

const newUnit = {
  name: '', school: 'abydos', role: 'dealer', weapon: 'AR', cost: 1,
  ...defaultAppearance,
  skill: { name: '', type: 'burst', mana: manaFields.map((field) => field.initial) },
};
let catalog;
let selected;
let dirty = false;
let saving = false;
let manualKey = false;
let skillType;
let skillDrafts;
const previewURLs = new Map();

function options(select, entries) {
  select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
}

function fieldControl(name, field) {
  const label = document.createElement('label');
  label.textContent = field.label;
  const control = document.createElement(field.options ? 'select' : 'input');
  control.name = name;
  if (field.options) {
    options(control, Object.entries(field.options));
  } else {
    control.type = 'number';
    control.min = field.min;
    control.max = field.max;
    control.step = field.step;
  }
  label.append(control);
  return label;
}

function setStatus(message, error = false) {
  const node = $('#status');
  node.textContent = message;
  node.classList.toggle('error', error);
}

function setDirty(value) {
  dirty = value;
  $('#dirty').textContent = value ? '저장되지 않은 변경사항이 있습니다.' : '';
  reset.disabled = !value;
}

function renderPicker() {
  const entries = catalog.units.map((unit) => [unit.key, `${unit.name} (${unit.key})`]);
  if (!selected) entries.unshift(['', '새 유닛 작성 중']);
  options(picker, entries);
  picker.value = selected ?? '';
}

function drawSkillFields(type, values = {}) {
  skillType = type;
  const params = $('#skill-params');
  if (type === 'rules') {
    ruleBuilder.reset(values.rules ?? [newRule()]);
    const link = document.createElement('a');
    link.href = '#rule-builder';
    link.textContent = '발동 규칙과 이펙트 편집하기 ↓';
    params.replaceChildren(link);
    return;
  }
  ruleBuilder.reset();
  const labels = Object.entries(skillFields[type]).map(([key, field]) => {
    const label = fieldControl(`skill-${key}`, field);
    const control = label.lastElementChild;
    control.required = true;
    control.value = values[key] ?? field.initial;
    return label;
  });
  params.replaceChildren(...labels);
}

function skillValues() {
  if (skillType === 'rules') return { rules: ruleBuilder.value() };
  return Object.fromEntries(Object.entries(skillFields[skillType]).map(([key, field]) => {
    const control = input(`skill-${key}`);
    return [key, field.options ? control.value : control.valueAsNumber];
  }));
}

function readSkill() {
  return {
    ...skillValues(),
    name: input('skill-name').value.trim(),
    type: skillType,
    mana: manaFields.map((_, index) => input(`mana-${index}`).valueAsNumber),
  };
}

function identity() {
  return {
    name: input('name').value.trim(),
    school: input('school').value,
    role: input('role').value,
    weapon: input('weapon').value,
    cost: Number(input('cost').value),
  };
}

function refreshDerivedValues() {
  const skill = readSkill();
  const stats = baseStats({ ...identity(), skill }, 1);
  for (const key of Object.keys(statsFields)) input(`stat-${key}`).placeholder = stats[key];
  const description = skillDesc({ skill }).replace(/<\/?b>/g, '');
  $('#skill-preview').textContent = description.includes('NaN') ? '스킬 수치를 입력하면 설명을 볼 수 있습니다.' : description;
}

function showImages(unit) {
  for (const url of previewURLs.values()) URL.revokeObjectURL(url);
  previewURLs.clear();
  const portrait = $('#portrait-preview');
  const sheet = $('#sheet-preview');
  portrait.src = gameSprites.portraitURL(unit, 128);
  let source;
  if (typeof gameSprites.unitSheetURL === 'function') {
    source = gameSprites.unitSheetURL(unit)?.href;
  } else if (unit.sheet) {
    source = `../units/custom/${unit.sheet}`;
  } else if (unit.expansionArt) {
    source = `../units/bluearchive-expansion/sheets/${unit.expansionArt}.png`;
  } else if (unit.imageKey) {
    source = `../units/toon-pixel-test-20261117/${unit.imageKey}.png`;
  }
  if (source) sheet.src = source;
  else sheet.removeAttribute('src');
  sheet.hidden = !source;
  $('#sheet-empty').hidden = Boolean(source);
}

function suggestedKey(name) {
  const taken = new Set([...Object.keys(ENEMY_TYPES), ...catalog.units.map((unit) => unit.key)]);
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 26);
  const stem = /^[a-z]/.test(base) ? base : 'unit';
  if (stem !== 'unit' && !taken.has(stem)) return stem;
  let suffix = 1;
  while (taken.has(`${stem}-${suffix}`)) suffix++;
  return `${stem}-${suffix}`;
}

function showUnit(key) {
  selected = key;
  renderPicker();
  const unit = catalog.units.find((entry) => entry.key === key) ?? { ...newUnit, key: 'new-unit' };
  form.reset();
  manualKey = false;
  for (const field of ['name', 'school', 'role', 'weapon', 'cost']) input(field).value = unit[field];
  input('key').value = key ?? suggestedKey('');
  input('key').readOnly = Boolean(key);
  for (const field of Object.keys(statsFields)) input(`stat-${field}`).value = unit.stats?.[field] ?? '';
  input('skill-name').value = unit.skill.name;
  types.value = unit.skill.type;
  manaFields.forEach((_, i) => { input(`mana-${i}`).value = unit.skill.mana[i]; });
  skillDrafts = {};
  const values = { ...unit.skill };
  if (values.type === 'buff') values.atkp ??= 0;
  drawSkillFields(unit.skill.type, values);
  refreshDerivedValues();
  showImages(unit);
  deleteUnit.hidden = !key || !catalog.supportsDeletion;
  form.hidden = false;
  setDirty(false);
}

function canLeave() {
  return !dirty || window.confirm('저장하지 않은 변경사항을 버릴까요?');
}

for (const [name, entries] of [['school', SCHOOLS], ['role', ROLES], ['weapon', WEAPONS]]) {
  options(input(name), Object.entries(entries).map(([key, { name: label }]) => [key, label]));
}
options(input('cost'), [1, 2, 3, 4, 5].map((cost) => [cost, `${cost} 코스트`]));
options(types, Object.entries({ ...skillNames, rules: '규칙 조합형' }));
$('#stats').append(...Object.entries(statsFields).map(([key, field]) => fieldControl(`stat-${key}`, field)));
$('#mana').append(...manaFields.map((field, i) => fieldControl(`mana-${i}`, field)));
for (const i of manaFields.keys()) input(`mana-${i}`).required = true;

picker.addEventListener('change', () => {
  const key = picker.value;
  if (!canLeave()) {
    picker.value = selected ?? '';
    return;
  }
  showUnit(key);
  setStatus('');
});

create.addEventListener('click', () => {
  if (!canLeave()) return;
  showUnit(null);
  setStatus('');
  input('name').focus();
});

reset.addEventListener('click', () => {
  showUnit(selected);
  setStatus('마지막으로 저장한 값으로 되돌렸습니다.');
});

form.addEventListener('invalid', (event) => {
  for (let details = event.target.closest('details'); details; details = details.parentElement.closest('details')) {
    details.open = true;
  }
}, true);

form.addEventListener('input', (event) => {
  if (event.target.closest('#rule-builder')) return;
  setDirty(true);
  if (event.target === input('key')) manualKey = true;
  if (event.target === input('name') && !selected && !manualKey) input('key').value = suggestedKey(event.target.value);
  refreshDerivedValues();
});

types.addEventListener('change', () => {
  skillDrafts[skillType] = skillValues();
  drawSkillFields(types.value, skillDrafts[types.value]);
  setDirty(true);
  refreshDerivedValues();
});

for (const kind of imageFields) {
  const control = $(`#${kind}`);
  control.addEventListener('change', () => {
    const file = control.files[0];
    if (!file) return;
    const previous = previewURLs.get(kind);
    if (previous) URL.revokeObjectURL(previous);
    const url = URL.createObjectURL(file);
    previewURLs.set(kind, url);
    const image = $(`#${kind}-preview`);
    image.src = url;
    image.hidden = false;
    if (kind === 'sheet') $('#sheet-empty').hidden = true;
  });
}

async function encodeImage(kind) {
  const file = $(`#${kind}`).files[0];
  if (!file) return;
  const label = kind === 'sheet' ? '전장 이미지' : '초상화';
  if (file.type !== 'image/png' || file.size > 4 * 1024 * 1024) {
    throw new Error(`${label}는 4MB 이하 PNG 파일을 선택하세요.`);
  }
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error(`${label} PNG를 열 수 없습니다.`); });
  const { width, height } = bitmap;
  bitmap.close();
  if (kind === 'sheet' && (width !== 768 || height !== 512)) throw new Error('전장 이미지는 768×512px이어야 합니다.');
  if (kind === 'portrait' && (width > 1024 || height > 1024)) throw new Error('초상화는 가로·세로 1024px 이하여야 합니다.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error(`${label} 파일을 읽을 수 없습니다.`));
    reader.readAsDataURL(file);
  });
}

async function loadCatalog(options) {
  const response = await fetch('./api/units', options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? '유닛 목록을 처리하지 못했습니다.');
  return result;
}

async function changeCatalog(progress, success, action) {
  if (saving) return;
  saving = true;
  form.inert = true;
  picker.disabled = create.disabled = true;
  setStatus(progress);
  try {
    showUnit(await action());
    setStatus(success);
    return true;
  } catch (error) {
    setStatus(error.message, true);
    return false;
  } finally {
    saving = false;
    form.inert = false;
    picker.disabled = create.disabled = false;
    $('#status').scrollIntoView({ block: 'nearest' });
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void changeCatalog('저장 중입니다.', '저장했습니다. 게임을 새로고침한 뒤 새 경기를 시작하면 적용됩니다.', async () => {
    const key = input('key').value;
    const stats = Object.fromEntries(Object.keys(statsFields).flatMap((field) => {
      const control = input(`stat-${field}`);
      return control.value === '' ? [] : [[field, control.valueAsNumber]];
    }));
    const images = Object.fromEntries(await Promise.all(imageFields.map(async (kind) => [kind, await encodeImage(kind)])));
    catalog = await loadCatalog({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...identity(), key, stats, skill: readSkill(), images, create: !selected, revision: catalog.revision }),
    });
    return key;
  });
});

deleteUnit.addEventListener('click', () => {
  const unit = catalog.units.find((entry) => entry.key === selected);
  if (!unit || saving) return;
  const pending = dirty ? '\n저장하지 않은 수정사항도 사라집니다.' : '';
  if (!window.confirm(`‘${unit.name}’ 유닛을 삭제할까요?${pending}`)) return;
  void changeCatalog('삭제 중입니다.', `‘${unit.name}’ 유닛을 삭제했습니다. 새 경기부터 적용됩니다.`, async () => {
    catalog = await loadCatalog({
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: unit.key, revision: catalog.revision }),
    });
    return catalog.units[0]?.key ?? null;
  }).then((deleted) => { if (deleted) picker.focus(); });
});

window.addEventListener('beforeunload', (event) => {
  if (dirty) event.preventDefault();
});

let currentView = 'units';
$('#editor-views').addEventListener('click', (event) => {
  const control = event.target.closest('[data-view]');
  if (!control || saving) return;
  const next = control.dataset.view;
  if (next === currentView || (currentView !== 'units' && !loadoutEditor.canLeave())) return;
  currentView = next;
  const unitsVisible = next === 'units';
  $('#unit-view').hidden = !unitsVisible;
  loadoutView.hidden = unitsVisible;
  for (const page of $('#editor-views').querySelectorAll('button')) {
    page.setAttribute('aria-pressed', String(page === control));
  }
  if (unitsVisible) loadoutEditor.close();
  else void loadoutEditor.open(next);
});

try {
  catalog = await loadCatalog();
  showUnit(catalog.units[0]?.key ?? null);
  picker.disabled = create.disabled = false;
  setStatus(`유닛 ${catalog.units.length}종`);
} catch (error) {
  setStatus(error.message, true);
}
