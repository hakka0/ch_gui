import * as definitions from '../js/data.js';
import { validateSkillRules } from '../js/rule-schema.js';
import { createCatalog } from './catalog.js';
import { createGitHubEditor, gameURL } from './github-client.js';

const online = document.documentElement.dataset.editorMode === 'pages';
let github;
let deployment = 0;

export function artworkURL(url) {
  return github ? github.artworkURL(url) : url;
}

export function savedMessage(localMessage) {
  return online ? 'test_ai/main에 저장했습니다.' : localMessage;
}

export async function openEditor() {
  if (!online) return apiRequest('units');
  const session = document.querySelector('#github-session');
  const form = session.querySelector('form');
  const status = document.querySelector('#github-status');
  const controls = ['#editor-views', '#unit-view'].map((selector) => document.querySelector(selector));
  controls.forEach((control) => { control.hidden = true; });
  session.hidden = false;
  document.querySelector('#game-link').href = gameURL;
  document.querySelector('#disconnect').addEventListener('click', () => location.reload());

  const { BONUS_FIELDS, ITEM_GLYPHS } = await import('../js/loadout.js');
  const catalog = createCatalog(definitions, validateSkillRules, { fields: BONUS_FIELDS, glyphs: ITEM_GLYPHS });
  return new Promise((resolve) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const tokenField = form.elements.namedItem('token');
      const token = tokenField.value.trim();
      tokenField.value = '';
      status.classList.remove('error');
      if (!/^github_pat_[a-zA-Z0-9_]+$/.test(token)) {
        status.textContent = 'GitHub의 세분화된 개인 액세스 토큰을 입력하세요.';
        status.classList.add('error');
        return;
      }
      form.inert = true;
      status.textContent = 'test_ai/main에 연결하는 중입니다.';
      const client = createGitHubEditor(token, catalog);
      try {
        const units = await client.request('units');
        github = client;
        form.remove();
        document.querySelector('#github-session-note').hidden = true;
        status.textContent = 'test_ai/main에 연결됨';
        document.querySelector('#disconnect').hidden = false;
        controls.forEach((control) => { control.hidden = false; });
        resolve(units);
      } catch (error) {
        status.textContent = error.message;
        status.classList.add('error');
        form.inert = false;
        tokenField.focus();
      }
    });
  });
}

async function trackDeployment(commit) {
  const job = ++deployment;
  const panel = document.querySelector('#deployment');
  const state = document.querySelector('#deployment-status');
  const link = document.querySelector('#commit-link');
  panel.hidden = false;
  link.href = `https://github.com/hakka0/test_ai/commit/${commit}`;
  link.textContent = `커밋 ${commit.slice(0, 7)}`;
  state.textContent = '게임 Pages 배포를 기다리는 중입니다.';
  const deadline = Date.now() + 5 * 60_000;
  while (job === deployment && Date.now() < deadline) {
    try {
      const published = await github.isDeployed(commit);
      if (job !== deployment) return;
      if (published) {
        state.textContent = '게임 반영 완료. 게임을 열어 새 경기를 시작하세요.';
        const updatedGame = new URL(gameURL);
        updatedGame.searchParams.set('v', commit);
        document.querySelector('#game-link').href = updatedGame.href;
        return;
      }
    } catch {
      // A delayed or temporarily unavailable Pages response is retried.
    }
    await new Promise((resolve) => setTimeout(resolve, 8000));
  }
  if (job === deployment) state.textContent = '커밋을 저장했습니다. GitHub Actions에서 게임 배포 상태를 확인하세요.';
}

export async function apiRequest(kind, options) {
  if (online) {
    const method = options?.method ?? 'GET';
    const data = await github.request(kind, method, options?.body && JSON.parse(options.body));
    if (data.commit) void trackDeployment(data.commit);
    return data;
  }
  const response = await fetch(`./api/${kind}`, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '설정을 읽을 수 없습니다.');
  return data;
}
