const itemKinds = { component: '기본 장비 (재료)', recipe: '조합 장비', reward: '완성 장비 (라운드 보상)' };
const synergyKinds = { school: '학교', role: '역할', students: '학생 직접 선택' };

function node(tag, text, css) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (css) element.className = css;
  return element;
}

function button(text, action, type = 'button') {
  const element = node('button', text);
  element.type = type;
  if (action) element.addEventListener('click', action);
  return element;
}

function field(title, control) {
  const label = node('label', title);
  label.append(control);
  return label;
}

function select(entries, value) {
  const input = node('select');
  input.append(...entries.map(([key, label]) => new Option(label, key)));
  if (value !== undefined) input.value = value;
  return input;
}

function input(type, value = '', attrs = {}) {
  const control = node('input');
  Object.assign(control, { type, value, ...attrs });
  return control;
}

function named(values) {
  return Object.entries(values).map(([key, value]) => [key, value.name]);
}

function editBonuses(catalog, initial, dirty) {
  const rows = [];
  const root = node('div', '', 'bonus-list');
  const add = button('+ 효과 추가', () => append());
  const summary = node('p', '', 'hint bonus-summary');

  function used() { return new Set(rows.map(({ stat }) => stat.value)); }

  function update() {
    const fields = catalog.fields;
    for (const { stat, amount } of rows) {
      const spec = fields[stat.value];
      const other = new Set(rows.filter((row) => row.stat !== stat).map((row) => row.stat.value));
      for (const option of stat.options) option.disabled = other.has(option.value);
      amount.max = spec.max * spec.scale;
      amount.title = spec.suffix || spec.label;
    }
    add.disabled = used().size === Object.keys(fields).length;
    summary.textContent = rows.map(({ stat, amount }) => {
      const spec = fields[stat.value];
      return `${spec.label} +${amount.value || '0'}${spec.suffix}`;
    }).join(' · ');
  }

  function append(key, value) {
    const occupied = used();
    key ??= Object.keys(catalog.fields).find((id) => !occupied.has(id));
    if (!key) return;
    const { scale } = catalog.fields[key];
    const caption = ([id, spec]) => [id, `${spec.label}${spec.suffix ? ' (' + spec.suffix + ')' : ''}`];
    const stat = select(Object.entries(catalog.fields).map(caption), key);
    const amount = input('number', value === undefined ? '' : Number((value * scale).toFixed(4)), { required: true, min: 0.01, step: 'any' });
    const row = node('div', '', 'bonus-row');
    const entry = { stat, amount };
    const remove = button('삭제', () => {
      rows.splice(rows.indexOf(entry), 1);
      row.remove();
      update();
      dirty();
    });
    rows.push(entry);
    stat.addEventListener('change', update);
    amount.addEventListener('input', update);
    row.append(field('효과', stat), field('수치', amount), remove);
    root.insertBefore(row, add);
    update();
    if (value === undefined) { dirty(); amount.focus(); }
  }

  root.append(add, summary);
  for (const [key, value] of Object.entries(initial)) append(key, value);
  return {
    root,
    read() {
      if (!rows.length) throw new Error('효과를 한 개 이상 추가하세요.');
      if (used().size !== rows.length) throw new Error('같은 효과는 한 번만 추가할 수 있습니다.');
      return Object.fromEntries(rows.map(({ stat, amount }) => [stat.value, amount.valueAsNumber / catalog.fields[stat.value].scale]));
    },
  };
}

function itemFields(catalog, entry, form, edited) {
  const type = select(Object.entries(itemKinds), entry?.type ?? 'component');
  type.disabled = Boolean(entry);
  const components = named(Object.fromEntries(Object.entries(catalog.items).filter(([, item]) => item.tier === 1)));
  const parts = [0, 1].map((index) => select(components, entry?.parts?.[index]));
  const glyph = select(Object.entries(catalog.glyphs), entry?.glyph);
  const color = input('color', entry?.color ?? '#4a78be');
  const recipe = node('div', '', 'fields subfields');
  recipe.append(field('첫 번째 재료', parts[0]), field('두 번째 재료', parts[1]));
  const art = node('div', '', 'fields subfields');
  art.append(field('아이콘', glyph), field('색상', color));
  function showType() {
    recipe.hidden = type.value !== 'recipe';
    art.hidden = !recipe.hidden;
  }
  type.addEventListener('change', showType);
  showType();
  form.querySelector('.loadout-fields').append(field('장비 유형', type), recipe, art);
  const effects = editBonuses(catalog, entry?.stats ?? {}, edited);
  form.append(node('h2', '장비 효과'), effects.root);
  return () => ({
    type: type.value,
    ...(type.value === 'recipe' ? { parts: parts.map((part) => part.value) } : { glyph: glyph.value, color: color.value }),
    stats: effects.read(),
  });
}

function selectStudents(catalog, keys, edited) {
  const selected = new Set(keys);
  const filter = input('search', '', { placeholder: '학생 이름 또는 ID' });
  const count = node('p', '', 'hint');
  const list = node('div', '', 'student-choices');
  const container = node('div', '', 'student-picker subfields');
  container.append(field('학생 검색', filter), count, list);
  function draw() {
    const query = filter.value.trim().toLowerCase();
    count.textContent = `학생 ${selected.size}명 선택`;
    const students = catalog.units.filter(({ key, name }) => !query || (name + ' ' + key).toLowerCase().includes(query));
    list.replaceChildren(...students.map(({ key, name }) => {
      const box = input('checkbox', key, { checked: selected.has(key) });
      box.addEventListener('change', () => {
        if (box.checked) selected.add(key);
        else selected.delete(key);
        count.textContent = `학생 ${selected.size}명 선택`;
        edited();
      });
      const label = node('label', '', 'student-choice');
      label.append(box, node('span', `${name} (${key})`));
      return label;
    }));
    if (!students.length) list.append(node('p', '검색 결과가 없습니다.', 'hint'));
  }
  filter.addEventListener('input', (event) => { event.stopPropagation(); draw(); });
  filter.addEventListener('change', (event) => event.stopPropagation());
  draw();
  return { container, selected };
}

function synergyFields(catalog, entry, form, edited) {
  const kind = select(Object.entries(synergyKinds), entry?.kind ?? 'school');
  const schools = select(named(catalog.schools), entry?.kind === 'school' ? entry.group : undefined);
  const roles = select(named(catalog.roles), entry?.kind === 'role' ? entry.group : undefined);
  const schoolField = field('학교 선택', schools);
  const roleField = field('역할 선택', roles);
  const students = selectStudents(catalog, entry?.members ?? [], edited);
  const applies = select([['members', '시너지 소속 유닛'], ['team', '아군 전체']], entry?.teamWide ? 'team' : 'members');
  const color = input('color', entry?.color ?? '#4a78be');
  const desc = input('text', entry?.desc ?? '', { maxLength: 120 });
  const pool = node('p', '', 'hint subfields');
  function showKind() {
    schoolField.hidden = kind.value !== 'school';
    roleField.hidden = kind.value !== 'role';
    students.container.hidden = kind.value !== 'students';
    pool.hidden = kind.value === 'students';
    if (!pool.hidden) {
      const group = kind.value === 'role' ? roles.value : schools.value;
      const n = catalog.units.filter((unit) => unit[kind.value] === group).length;
      pool.textContent = `등록된 학생 ${n}명`;
    }
  }
  for (const control of [kind, schools, roles]) control.addEventListener('change', showKind);
  showKind();
  const descField = field('설명', desc);
  descField.classList.add('subfields');
  form.querySelector('.loadout-fields').append(
    field('집계 대상', kind), schoolField, roleField, pool, students.container,
    field('효과 적용 대상', applies), field('색상', color), descField,
  );
  const tiers = [];
  const tierList = node('div', '', 'loadout-tiers');
  const add = button('+ 단계 추가', () => {
    append(Math.min(catalog.maxLevel, (tiers.at(-1)?.count.valueAsNumber || 0) + 1));
    edited();
  });
  function update() {
    tiers.forEach(({ heading, remove }, index) => {
      heading.textContent = `${index + 1}단계`;
      remove.disabled = tiers.length === 1;
    });
    add.disabled = tiers.length >= 4;
  }
  function append(count, stats = {}) {
    const row = node('section', '', 'loadout-tier');
    const heading = node('h3');
    const min = input('number', count, { min: 1, max: catalog.maxLevel, step: 1, required: true });
    const effects = editBonuses(catalog, stats, edited);
    const tier = { heading, count: min, effects };
    tier.remove = button('단계 삭제', () => {
      tiers.splice(tiers.indexOf(tier), 1);
      row.remove();
      update();
      edited();
    });
    const top = node('div', '', 'tier-heading');
    top.append(heading, field('발동 인원', min), tier.remove);
    row.append(top, effects.root);
    tiers.push(tier);
    tierList.append(row);
    update();
  }
  if (entry) entry.tiers.forEach((count, i) => append(count, entry.effects[i].stats));
  else append(1);
  form.append(node('h2', '발동 단계'), tierList, add);

  return () => ({
    kind: kind.value, color: color.value, desc: desc.value, teamWide: applies.value === 'team',
    ...(kind.value === 'students' ? { members: [...students.selected] } : { group: kind.value === 'school' ? schools.value : roles.value }),
    tiers: tiers.map(({ count, effects }) => ({ count: count.valueAsNumber, stats: effects.read() })),
  });
}

async function request(options) {
  const response = await fetch('./api/loadout', options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '설정을 읽을 수 없습니다.');
  return data;
}

export function createLoadoutEditor(root) {
  let catalog;
  let collection;
  let selected;
  let dirty = false;
  let saving = false;
  let generation = 0;
  const label = () => collection === 'items' ? '장비' : '시너지';
  const status = node('p', '', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('error', error);
  }

  function canLeave() {
    return !saving && (!dirty || window.confirm('저장하지 않은 변경사항을 버릴까요?'));
  }

  function render() {
    const entries = catalog[collection];
    const entry = entries[selected];
    const picker = select([['', '새 항목 작성 중'], ...named(entries)], selected);
    const toolbar = node('div', '', 'toolbar');
    const create = button(`+ 새 ${label()}`, () => switchEntry(''));
    toolbar.append(field(`${label()} 선택`, picker), create);
    picker.addEventListener('change', () => {
      if (!switchEntry(picker.value)) picker.value = selected;
    });

    const form = node('form', '', 'panel loadout-form');
    const fields = node('div', '', 'fields loadout-fields');
    const name = input('text', entry?.name ?? '', { required: true, maxLength: 40 });
    const key = input('text', entry?.key ?? '', { required: true, readOnly: Boolean(entry), maxLength: 32,
      pattern: '[a-z][a-z0-9_\\-]{0,31}', spellcheck: false });
    let manualKey = Boolean(entry);
    key.addEventListener('input', () => { manualKey = true; });
    name.addEventListener('input', () => {
      if (manualKey) return;
      const stem = name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 26);
      const base = /^[a-z]/.test(stem) ? stem : collection === 'items' ? 'gear' : 'synergy';
      let id = base;
      for (let i = 2; Object.hasOwn(entries, id); i++) id = base + '-' + i;
      key.value = id;
    });
    fields.append(field(`${label()} 이름`, name), field('ID', key));
    form.append(node('h2', `${label()} 정보`), fields);
    const actions = node('footer', '', 'actions');
    const dirtyLabel = node('span', '', 'loadout-dirty');
    const reset = button('되돌리기', () => { message('마지막 저장값으로 되돌렸습니다.'); render(); });
    const submit = button(`${label()} 저장`, null, 'submit');
    submit.classList.add('primary');
    if (entry && catalog.supportsDeletion) {
      const remove = button(`${label()} 삭제`, deleteEntry);
      remove.classList.add('danger');
      actions.append(remove);
    }
    actions.append(dirtyLabel, reset, submit);

    function edited() {
      dirty = true;
      dirtyLabel.textContent = '저장되지 않은 변경사항';
      reset.disabled = false;
    }

    const read = collection === 'items' ? itemFields(catalog, entry, form, edited) : synergyFields(catalog, entry, form, edited);
    form.append(actions);
    form.addEventListener('input', edited);
    form.addEventListener('change', edited);

    async function changeCatalog(method, payload, progress, success) {
      if (saving) return;
      saving = true;
      form.inert = true;
      picker.disabled = create.disabled = true;
      message(progress);
      try {
        catalog = await request({
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ collection, revision: catalog.revision, ...payload }),
        });
        selected = method === 'DELETE' ? Object.keys(catalog[collection])[0] ?? '' : payload.key;
        message(success);
        render();
        if (method === 'DELETE') root.querySelector('.toolbar select').focus();
      } catch (error) {
        message(error.message, true);
      } finally {
        saving = false;
        form.inert = false;
        picker.disabled = create.disabled = false;
      }
    }

    function deleteEntry() {
      if (saving) return;
      const dependents = collection === 'items'
        ? Object.values(entries).filter((item) => item.parts?.includes(entry.key))
        : [];
      const related = dependents.length ? `\n이 재료를 사용하는 조합 장비도 삭제됩니다.\n${dependents.map((item) => item.name).join(', ')}` : '';
      const pending = dirty ? '\n저장하지 않은 수정사항도 사라집니다.' : '';
      if (!window.confirm(`‘${entry.name}’ ${label()}를 삭제할까요?${related}${pending}`)) return;
      void changeCatalog('DELETE', { key: entry.key, cascade: dependents.length > 0 },
        '삭제 중입니다.', `‘${entry.name}’ ${label()}를 삭제했습니다. 새 경기부터 적용됩니다.`);
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (saving) return;
      try {
        const value = { name: name.value, ...read() };
        void changeCatalog('POST', { create: !entry, key: key.value, value },
          '저장 중입니다.', '저장했습니다. 게임을 새로고침하고 새 경기를 시작하면 적용됩니다.');
      } catch (error) {
        message(error.message, true);
      }
    });
    dirty = false;
    reset.disabled = true;
    root.replaceChildren(toolbar, status, form);
  }

  function switchEntry(key) {
    if (!canLeave()) return false;
    selected = key;
    message('');
    render();
    if (!key) root.querySelector('input[type="text"]').focus();
    return true;
  }

  async function open(next) {
    const id = ++generation;
    collection = next;
    dirty = false;
    message('설정을 불러오는 중입니다.');
    root.replaceChildren(status);
    try {
      const data = await request();
      if (id !== generation) return;
      catalog = data;
      selected = Object.keys(catalog[collection])[0] ?? '';
      message('');
      render();
    } catch (error) {
      if (id === generation) message(error.message, true);
    }
  }

  function close() {
    generation++;
    dirty = false;
    root.replaceChildren();
  }

  window.addEventListener('beforeunload', (event) => { if (dirty) event.preventDefault(); });
  return { canLeave, open, close };
}
