import { EditConflict, parseEdits, prepareImages, serializeEdits } from './catalog.js';

export const gameURL = 'https://hakka0.github.io/test_ai/';
const repo = 'hakka0/test_ai';
const branch = 'main';
const publicPath = 'bachess/public';
const paths = {
  units: `${publicPath}/js/unit-edits.js`,
  loadout: `${publicPath}/js/loadout-edits.js`,
};
const oidPattern = /^[0-9a-f]{40}$/;

const readCatalog = `
  query EditorCatalog {
    repository(owner: "hakka0", name: "test_ai") {
      viewerPermission
      ref(qualifiedName: "refs/heads/main") {
        target {
          oid
          ... on Commit {
            units: file(path: "${paths.units}") { object { ... on Blob { oid text } } }
            loadout: file(path: "${paths.loadout}") { object { ... on Blob { oid text } } }
          }
        }
      }
    }
  }
`;
const writeCatalog = `
  mutation SaveEditorCatalog($input: CreateCommitOnBranchInput!, $path: String!) {
    createCommitOnBranch(input: $input) {
      commit { oid file(path: $path) { object { oid } } }
    }
  }
`;

function encodeText(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

function githubError(status, errors = []) {
  const reasons = errors.map(({ message, type }) => message ?? type).join(' ');
  if (status === 401) return new Error('토큰이 유효하지 않거나 만료됐습니다. GitHub에 다시 연결하세요.');
  if (status === 409 || /expected.*(?:head|oid)|head.*(?:changed|does not match)|STALE_DATA/i.test(reasons)) {
    return new EditConflict('저장 중에 test_ai/main이 변경됐습니다. 그대로 다시 저장하거나 최신 목록을 열어 확인하세요.');
  }
  if (status === 403 || status === 404 || /FORBIDDEN|protected branch|repository rule|required status/i.test(reasons)) {
    return new Error('GitHub가 요청을 거부했습니다. 토큰의 test_ai 접근 및 Contents 쓰기 권한과 main 브랜치 보호 설정을 확인하세요.');
  }
  return new Error(`GitHub 요청을 완료하지 못했습니다.${reasons ? ' ' + reasons : ''}`);
}

export function createGitHubEditor(token, model, send = fetch) {
  let head;

  async function api(path, options = {}) {
    const response = await send(`https://api.github.com${path}`, {
      ...options, redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...options.headers },
    });
    const data = await response.json();
    if (!response.ok || data.errors?.length) throw githubError(response.status, data.errors);
    return data;
  }

  async function graph(query, variables) {
    const { data } = await api('/graphql', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    return data;
  }

  async function snapshot() {
    const { repository } = await graph(readCatalog);
    if (!['WRITE', 'MAINTAIN', 'ADMIN'].includes(repository?.viewerPermission)) {
      throw new Error('test_ai에 쓰기 권한이 있는 GitHub 계정으로 만든 토큰을 입력하세요.');
    }
    const target = repository.ref?.target;
    const read = (kind) => {
      const blob = target?.[kind]?.object;
      if (!blob?.text || !oidPattern.test(blob.oid)) throw new Error('test_ai/main에서 편집 설정 파일을 찾을 수 없습니다.');
      return { revision: blob.oid, edits: parseEdits(blob.text) };
    };
    const current = { head: target?.oid, units: read('units'), loadout: read('loadout') };
    if (!oidPattern.test(current.head)) throw new Error('test_ai/main의 현재 커밋을 확인할 수 없습니다.');
    head = current.head;
    return current;
  }

  async function request(kind, method = 'GET', body) {
    const current = await snapshot();
    const roster = model.units(current.units).units;
    const response = () => kind === 'units' ? model.units(current.units) : model.loadout(current.loadout, roster);
    if (method === 'GET') return response();

    const images = kind === 'units' && method === 'POST' ? await prepareImages(body.images) : [];
    const key = kind === 'units'
      ? model.changeUnit(current.units, current.loadout, method, body, images)
      : model.changeLoadout(current.loadout, roster, method, body);
    const path = paths[kind];
    const additions = [
      { path, contents: encodeText(serializeEdits(current[kind].edits)) },
      ...images.map(({ file, base64 }) => ({ path: `${publicPath}/units/custom/${file}`, contents: base64 })),
    ];
    const category = kind === 'units' ? '유닛' : body.collection === 'items' ? '장비' : '시너지';
    const action = method === 'DELETE' ? '삭제' : body.create ? '추가' : '수정';
    const { createCommitOnBranch } = await graph(writeCatalog, {
      path,
      input: {
        branch: { repositoryNameWithOwner: repo, branchName: branch },
        expectedHeadOid: current.head,
        message: { headline: `편집기: ${category} ${key} ${action}` },
        fileChanges: { additions },
      },
    });
    const commit = createCommitOnBranch?.commit;
    if (!oidPattern.test(commit?.oid) || !oidPattern.test(commit?.file?.object?.oid)) {
      throw new Error('GitHub 저장 결과를 확인할 수 없습니다. 목록을 다시 열어 확인하세요.');
    }
    head = commit.oid;
    current[kind].revision = commit.file.object.oid;
    return { ...response(), commit: commit.oid };
  }

  function artworkURL(url) {
    if (!url || /^(?:data|blob):/.test(url)) return url;
    const original = new URL(url);
    const path = original.pathname.slice(original.pathname.lastIndexOf('/units/') + 1);
    if (path.startsWith('units/custom/') && head) {
      return `https://raw.githubusercontent.com/${repo}/${head}/${publicPath}/${path}`;
    }
    return new URL(path, gameURL).href;
  }

  async function isDeployed(commit) {
    const source = new URL('source-version.json', gameURL);
    source.searchParams.set('check', Date.now());
    const response = await send(source, { cache: 'no-store', credentials: 'omit' });
    if (!response.ok) return false;
    const { commit: deployed } = await response.json();
    if (!oidPattern.test(deployed)) return false;
    if (deployed === commit) return true;
    const { status } = await api(`/repos/${repo}/compare/${commit}...${deployed}?per_page=1`);
    return status === 'ahead' || status === 'identical';
  }

  return { request, artworkURL, isDeployed };
}
