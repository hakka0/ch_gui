import {
  CONDITIONS, EFFECTS, RULE_EVENTS, RULE_FIELDS, RULE_LIMITS, RULE_PRESETS, STEP_FIELDS, TARGET_FIELDS,
  VISUAL_FIELDS, VISUAL_PRESETS, newCondition, newEffect, newRule, newStep, newVisual,
  validateRuleVisual, validateSkillRule, validateSkillStep,
} from '../js/rule-schema.js';
import { drawRuleVisual, ruleVisualDuration } from '../js/rule-visuals.js';
import * as ruleArea from '../js/rule-area.js';
import { CH, CW } from '../js/data.js';

const node = (tag, cls, label) => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (label) element.textContent = label;
  return element;
};

function button(text, action, label = text) {
  const control = node('button', '', text);
  control.type = 'button';
  control.setAttribute('aria-label', label);
  control.addEventListener('click', action);
  return control;
}

function labeled(label, control) {
  const wrapper = node('label', '', label);
  if (control.tagName === 'SELECT') control.setAttribute('aria-label', label);
  wrapper.append(control);
  return wrapper;
}

function optionsFor(select, values) {
  select.replaceChildren(...Object.entries(values).map(([id, label]) => new Option(label, id)));
}

function fieldControl(field, value, onChange) {
  const control = node(field.options ? 'select' : 'input');
  control.required = true;
  if (field.options) optionsFor(control, field.options);
  else if (field.color) control.type = 'color';
  else {
    control.type = 'number';
    control.min = field.min;
    control.max = field.max;
    control.step = field.step === 1 ? '1' : 'any';
  }
  control.value = Number.isNaN(value) ? '' : value ?? (field.optional ? field.initial : '');
  control.addEventListener(field.options ? 'change' : 'input', () => {
    onChange(field.options || field.color ? control.value : control.valueAsNumber);
  });
  return labeled(field.label, control);
}

function fieldsFor(fields, data, onChange) {
  const grid = node('div', 'rule-fields');
  for (const [key, field] of Object.entries(fields)) {
    grid.append(fieldControl(field, data[key], (value) => {
      data[key] = value;
      onChange(key);
    }));
  }
  return grid;
}

function details(title, open = false) {
  const card = node('details', 'rule-card');
  card.open = open;
  card.append(node('summary', '', title));
  return card;
}

function previewStep(canvas, progressLabel, step) {
  const ctx = canvas.getContext('2d');
  const samples = [
    { x: -1.3 * CW, y: 0, team: 'ally' }, { x: 0, y: 0, team: 'enemy' },
    { x: 1.2 * CW, y: 0.9 * CH, team: 'enemy' }, { x: 2 * CW, y: -0.6 * CH, team: 'enemy' },
    { x: -1.7 * CW, y: -1.1 * CH, team: 'ally' },
  ];
  const friendly = ['lowestAlly', 'lowestOtherAlly', 'strongestAlly'].includes(step.target.anchor);
  const center = step.target.anchor === 'self' ? samples[0] : friendly ? samples[4] : samples[1];
  const area = { ...step.target, x: center.x, y: center.y, heading: 0, unit: center, sourceX: samples[0].x, sourceY: samples[0].y };
  const forward = area.shape === 'line' || area.shape === 'cone';
  const radius = area.shape === 'cluster' ? area.radius * 2.28 : area.radius;
  const span = Math.max(4, forward || area.shape === 'cross' ? area.length : radius);
  const scale = Math.min(0.6, (canvas.height / 2 - 11) / (span * Math.max(CW, CH)));
  const offsetX = forward ? (canvas.width / 2 - 30) : canvas.width / 2;
  const project = (x, y) => ({ x: offsetX + x * scale, y: canvas.height / 2 + y * scale });
  const end = step.delay + Math.max(0.4, ...step.impact.map((layer) => layer.duration));
  const startedAt = performance.now();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function draw(now) {
    if (!canvas.isConnected) return;
    const elapsed = (now - startedAt) / 1000;
    const warning = elapsed < step.delay;

    ctx.fillStyle = '#142544';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#334b72';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = offsetX % (CW * scale); x < canvas.width; x += CW * scale) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
    }
    for (let y = (canvas.height / 2) % (CH * scale); y < canvas.height; y += CH * scale) {
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
    }
    ctx.stroke();

    const layers = warning ? step.warning : step.impact;
    const since = warning ? elapsed : elapsed - step.delay;
    for (const layer of layers) {
      const duration = ruleVisualDuration(layer, warning ? step.delay : undefined);
      if (since <= duration) drawRuleVisual(ctx, project, area, layer, since / duration, { warning, staticMotion: reducedMotion });
    }
    const candidates = samples.filter((point) => {
      const { team } = step.target;
      return team === 'all' || team === point.team || (team === 'self' && point === samples[0])
        || (team === 'otherAlly' && point.team === 'ally' && point !== samples[0]);
    });
    const limit = step.target.limit || samples.length;
    const hits = area.shape === 'chain' && ruleArea.selectRuleChain
      ? ruleArea.selectRuleChain(center, candidates, area.radius, limit)
      : candidates.filter((point) => ruleArea.withinRuleArea(area, point))
        .sort((a, b) => Math.hypot((a.x - area.x) / CW, (a.y - area.y) / CH)
          - Math.hypot((b.x - area.x) / CW, (b.y - area.y) / CH)).slice(0, limit);
    const selected = new Set(hits);
    for (const point of samples) {
      const { x, y } = project(point.x, point.y);
      ctx.fillStyle = point.team === 'enemy' ? '#ff7887' : '#65d4ff';
      ctx.beginPath();
      ctx.arc(x, y, selected.has(point) ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
      if (selected.has(point)) {
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
    }
    if (elapsed < end) requestAnimationFrame(draw);
  }

  progressLabel.textContent = `파랑은 아군, 분홍은 적입니다. 테두리가 있는 점이 적용 대상입니다. 대기 ${step.delay}초.`;
  requestAnimationFrame(draw);
}

const libraryKey = 'bachess-editor-presets-v1';
const libraryTypes = {
  rule: { builtIn: RULE_PRESETS, validate: validateSkillRule, label: '규칙' },
  visual: { builtIn: VISUAL_PRESETS, validate: validateRuleVisual, label: '이펙트' },
};

function loadLibrary() {
  const library = { rule: [], visual: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(libraryKey) ?? '{}');
    for (const [type, { validate }] of Object.entries(libraryTypes)) {
      if (!Array.isArray(saved[type])) continue;
      for (const entry of saved[type]) {
        if (typeof entry?.name !== 'string' || !entry.name.trim() || entry.name.length > 40) continue;
        try { library[type].push({ name: entry.name, value: validate(entry.value) }); }
        catch { /* Skip an outdated or damaged preset. */ }
      }
    }
  } catch { /* Start with the built-in presets if storage is unavailable. */ }
  return library;
}

export function createRuleBuilder(root, changed) {
  let rules = [];
  let library = loadLibrary();
  const status = node('p', 'rule-notice');
  status.setAttribute('role', 'status');

  function entries(type) {
    return [...libraryTypes[type].builtIn, ...library[type]];
  }

  function fillPresets(select, type) {
    const previous = select.value;
    const builtInCount = libraryTypes[type].builtIn.length;
    const groups = ['기본 프리셋', '내 프리셋'].map((label) => {
      const group = node('optgroup');
      group.label = label;
      return group;
    });
    entries(type).forEach(({ name }, index) => groups[Number(index >= builtInCount)].append(new Option(name, index)));
    select.replaceChildren(...groups.filter((group) => group.children.length));
    if (previous !== '') select.value = previous;
  }

  function presetAdder(type, add, disabled, context) {
    const { label } = libraryTypes[type];
    const select = node('select');
    select.dataset.presetType = type;
    select.disabled = disabled;
    fillPresets(select, type);
    const control = button('불러오기', () => {
      const entry = entries(type)[Number(select.value)];
      if (entry) add(structuredClone(entry.value));
    }, `${context} 프리셋 불러오기`);
    control.disabled = disabled;
    const row = node('div', 'rule-toolbar');
    row.append(labeled(`${label} 프리셋`, select), control);
    return row;
  }

  function presetSaver(type, value) {
    const { label, validate } = libraryTypes[type];
    const name = node('input');
    name.type = 'text';
    name.maxLength = 40;
    name.placeholder = '프리셋 이름';
    const row = node('div', 'rule-toolbar');
    row.append(labeled(`내 ${label} 이름`, name), button('프리셋 저장', () => {
      try {
        const key = name.value.trim();
        if (!key) throw new Error('프리셋 이름을 입력하세요.');
        const updated = { ...library, [type]: [...library[type]] };
        const index = updated[type].findIndex((entry) => entry.name === key);
        const entry = { name: key, value: validate(value) };
        if (index >= 0) updated[type][index] = entry;
        else updated[type].push(entry);
        localStorage.setItem(libraryKey, JSON.stringify(updated));
        library = updated;
        for (const select of root.querySelectorAll(`select[data-preset-type="${type}"]`)) fillPresets(select, type);
        status.textContent = `‘${key}’ ${label} 프리셋을 저장했습니다.`;
        row.querySelector('output').textContent = '저장했습니다.';
      } catch (error) {
        status.textContent = error.message;
        row.querySelector('output').textContent = error.message;
      }
    }, `내 ${label} 프리셋 저장`), node('output', 'rule-inline-status'));
    return row;
  }

  function listEditor(title, items, { max, min = 0, renderItem, addControls }) {
    const section = node('section', 'rule-list');
    const list = node('div', 'rule-stack');
    const controls = node('div', 'rule-add');
    section.append(node('h3', '', title), controls, list);

    function focusAt(index) {
      const item = list.children[index];
      (item?.querySelector('summary, select, input, button:enabled') ?? controls.querySelector('select:enabled, button:enabled'))?.focus();
    }

    function render(openItem) {
      const expanded = new Set(Array.from(list.children)
        .filter((element) => element.tagName === 'DETAILS' && element.open).map((element) => element.model));
      list.replaceChildren(...items.map((item, index) => {
        const actions = node('div', 'rule-toolbar rule-item-actions');
        for (const [offset, text, label] of [[-1, '↑', '위로'], [1, '↓', '아래로']]) {
          const move = button(text, () => {
            const next = index + offset;
            [items[index], items[next]] = [items[next], items[index]];
            render(item);
            focusAt(next);
            changed();
          }, `${title} ${index + 1} ${label}`);
          move.disabled = index + offset < 0 || index + offset >= items.length;
          actions.append(move);
        }
        const remove = button('삭제', () => {
          items.splice(index, 1);
          render();
          focusAt(Math.min(index, items.length - 1));
          changed();
        }, `${title} ${index + 1} 삭제`);
        remove.disabled = items.length <= min;
        actions.append(remove);
        const card = renderItem(item, index, actions, item === openItem || expanded.has(item) || (list.children.length === 0 && index === 0));
        card.model = item;
        return card;
      }));
      controls.replaceChildren(...addControls((item) => {
        if (items.length >= max) return;
        items.push(item);
        render(item);
        focusAt(items.length - 1);
        changed();
      }, items.length >= max));
    }

    render();
    return section;
  }

  function kindList(title, items, types, create, max, min = 0) {
    const choices = Object.fromEntries(Object.entries(types).map(([id, config]) => [id, config.label]));
    return listEditor(title, items, {
      max, min,
      renderItem(item, index, actions) {
        const row = node('div', 'rule-row');
        row.append(node('strong', '', `${index + 1}. ${choices[item.kind]}`),
          fieldsFor(types[item.kind].fields, item, changed), actions);
        return row;
      },
      addControls(add, disabled) {
        const select = node('select');
        optionsFor(select, choices);
        select.disabled = disabled;
        const addButton = button('추가', () => add(create(select.value)), `${title} 추가`);
        addButton.disabled = disabled;
        const row = node('div', 'rule-toolbar');
        row.append(labeled(`추가할 ${title}`, select), addButton);
        return [row];
      },
    });
  }

  function visuals(title, layers) {
    return listEditor(title, layers, {
      max: RULE_LIMITS.visuals,
      renderItem(layer, index, actions, open) {
        const label = () => `${title} ${index + 1} · ${VISUAL_FIELDS.kind.options[layer.kind]}`;
        const card = details(label(), open);
        card.append(fieldsFor(VISUAL_FIELDS, layer, () => {
          card.firstElementChild.textContent = label();
          changed();
        }), actions, presetSaver('visual', layer));
        return card;
      },
      addControls(add, disabled) {
        const create = button(`+ ${title}`, () => add(newVisual()));
        create.disabled = disabled;
        return [presetAdder('visual', add, disabled, title), create];
      },
    });
  }

  function stepCard(step, index, actions, open) {
    const label = () => `단계 ${index + 1} · ${TARGET_FIELDS.shape.options[step.target.shape]} · ${step.delay || 0}초 대기`;
    const card = details(label(), open);
    const update = () => {
      card.firstElementChild.textContent = label();
      changed();
    };
    const targetPanel = node('div', 'rule-stack');
    const targetFields = fieldsFor(TARGET_FIELDS, step.target, () => {
      updateVisibility();
      update();
    });
    const visibility = {
      search: () => step.target.anchor !== 'self',
      radius: () => ['circle', 'cluster', 'chain'].includes(step.target.shape),
      length: () => ['line', 'cone', 'cross'].includes(step.target.shape),
      width: () => ['line', 'cross'].includes(step.target.shape),
      angle: () => step.target.shape === 'cone',
      limit: () => step.target.shape !== 'single',
      count: () => step.target.shape === 'cluster',
    };
    function updateVisibility() {
      for (const [index, key] of Object.keys(TARGET_FIELDS).entries()) {
        const wrapper = targetFields.children[index];
        wrapper.hidden = visibility[key] ? !visibility[key]() : false;
        const control = wrapper.lastElementChild;
        if (wrapper.hidden && !control.validity.valid) {
          step.target[key] = TARGET_FIELDS[key].initial;
          control.value = step.target[key];
        }
        control.disabled = wrapper.hidden;
      }
    }
    updateVisibility();
    targetPanel.append(node('h4', '', '대상과 범위'), targetFields);

    const canvas = node('canvas', 'rule-preview');
    canvas.width = 520;
    canvas.height = 250;
    canvas.hidden = true;
    canvas.setAttribute('aria-label', '스킬 범위와 이펙트 미리보기');
    const previewNote = node('p', 'hint');
    let currentCanvas = canvas;
    const test = button('단계 미리보기', () => {
      try {
        const valid = validateSkillStep(step);
        const next = canvas.cloneNode();
        next.hidden = false;
        currentCanvas.replaceWith(next);
        currentCanvas = next;
        previewStep(next, previewNote, valid);
        next.scrollIntoView({ block: 'nearest' });
      } catch (error) {
        previewNote.textContent = error.message;
      }
    });
    card.append(fieldsFor(STEP_FIELDS, step, update), targetPanel,
      kindList('전투 효과', step.effects, EFFECTS, newEffect, RULE_LIMITS.effects, 1),
      visuals('경고 이펙트', step.warning), visuals('적용 이펙트', step.impact),
      test, canvas, previewNote, actions);
    return card;
  }

  function ruleCard(rule, index, actions, open) {
    const label = () => `규칙 ${index + 1} · ${RULE_EVENTS[rule.trigger]}`;
    const card = details(label(), open);
    const fields = fieldsFor(RULE_FIELDS, rule, () => {
      card.firstElementChild.textContent = label();
      visibleFields();
      changed();
    });
    function visibleFields() {
      const toggles = [['interval', rule.trigger === 'interval'], ['manaCost', rule.trigger !== 'manaFull'],
        ['fullManaCost', rule.trigger === 'manaFull']];
      for (const [key, visible] of toggles) {
        if (!Object.hasOwn(RULE_FIELDS, key)) continue;
        const wrapper = fields.children[Object.keys(RULE_FIELDS).indexOf(key)];
        wrapper.hidden = !visible;
        const control = wrapper.lastElementChild;
        if (!visible && !control.validity.valid) {
          rule[key] = RULE_FIELDS[key].initial;
          control.value = rule[key];
        }
        control.disabled = !visible;
      }
    }
    visibleFields();
    const steps = listEditor('실행 단계', rule.steps, {
      max: RULE_LIMITS.steps, min: 1, renderItem: stepCard,
      addControls(add, disabled) {
        const control = button('+ 실행 단계', () => add(newStep()));
        control.disabled = disabled;
        return [control];
      },
    });
    card.append(fields, kindList('조건', rule.conditions, CONDITIONS, newCondition, RULE_LIMITS.conditions),
      steps, presetSaver('rule', rule), actions);
    return card;
  }

  function reset(saved) {
    root.hidden = !saved;
    root.replaceChildren();
    rules = saved ? structuredClone(saved) : [];
    if (!saved) return;
    status.textContent = '';
    const list = listEditor('발동 규칙', rules, {
      max: RULE_LIMITS.rules, min: 1, renderItem: ruleCard,
      addControls(add, disabled) {
        const control = button('+ 빈 규칙', () => add(newRule()));
        control.disabled = disabled;
        return [presetAdder('rule', add, disabled, '규칙'), control];
      },
    });
    root.append(node('h2', '', '스킬 규칙 편집'),
      node('p', 'hint', '조건을 만족하면 단계가 위에서부터 실행됩니다. 경고 이펙트는 대기 시간이 있는 단계에 표시됩니다.'),
      list, status);
  }

  return { reset, value: () => rules };
}
